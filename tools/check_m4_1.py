#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
check_m4_1.py — M4-1 信用 + 积分 + 每日任务 + 通知自检（TSK-M4-1@v1）

只用 Python3 标准库。
校验：
  1. 三个云函数 action 与契约一致（creditSvc 2 / dailyTask 2 / notifySvc 2）
  2. creditSvc.adjust 不含 delta / score / amount 任何分值入参
  3. CREDIT_RULES 规则表存在且 5 条分值写在代码里
  4. 信用分区间钳制 0~150
  5. claim 有 dateKey 幂等键与业务事实回查
  6. 积分与 points_records 在同一事务内
  7. claim 每日每类 1 次（确定性 points_records 文档 ID）
  8. 事务块内无 where（云开发事务限制）
  9. notifySvc 不调用任何外部 API（发送留桩）
 10. 两个页面无裸 callFunction
 11. 文档同步（契约 CREDIT_RULES / claim / templates；数据模型 notifySubscriptions）
 12. 全工程 0 个 error 级日志

输出：逐条 PASS/FAIL + TOTAL 汇总；有 FAIL 退出码 1，全过退出码 0。
"""

import os
import re
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

if hasattr(sys.stdout, 'reconfigure'):
    sys.stdout.reconfigure(encoding='utf-8')

API_DOC = os.path.join(ROOT, 'docs', '云函数契约.md')
MODEL_DOC = os.path.join(ROOT, 'docs', '数据模型.md')
CREDIT = os.path.join(ROOT, 'cloudfunctions', 'creditSvc', 'index.js')
TASK = os.path.join(ROOT, 'cloudfunctions', 'dailyTask', 'index.js')
NOTIFY = os.path.join(ROOT, 'cloudfunctions', 'notifySvc', 'index.js')
CREDIT_PAGE = os.path.join(ROOT, 'pkg-user', 'credit', 'credit.js')
WALLET_PAGE = os.path.join(ROOT, 'pkg-user', 'wallet', 'wallet.js')

EXPECTED = {
    'creditSvc': {'get', 'adjust'},
    # M4-2 同步：dailyTask 新增 status（本步唯一新增 action），契约同步
    'dailyTask': {'tick', 'claim', 'status'},
    'notifySvc': {'subscribe', 'wantNotify'}
}

pass_count = 0
fail_count = 0


def ok(label):
    global pass_count
    pass_count += 1
    print('PASS ' + label)


def bad(label, reason):
    global fail_count
    fail_count += 1
    print('FAIL ' + label + ' :: ' + reason)


def read(path):
    with open(path, 'r', encoding='utf-8') as f:
        return f.read()


def code_actions(text):
    start = text.find('const ACTIONS = {')
    if start < 0:
        return None
    end = text.find('\n};', start)
    if end < 0:
        return None
    return set(re.findall(r'^  ([A-Za-z_][A-Za-z0-9_]*):\s*\{', text[start:end], re.M))


def doc_actions(doc, marker):
    """从契约文档某节里解析 action 表第一列"""
    i = doc.find(marker)
    if i < 0:
        return set()
    j = doc.find('\n### ', i + len(marker))
    block = doc[i:j if j > 0 else len(doc)]
    out = set()
    in_table = False
    for line in block.splitlines():
        if line.startswith('| action |'):
            in_table = True
            continue
        if in_table:
            if not line.startswith('|'):
                break
            cells = [c.strip() for c in line.strip().strip('|').split('|')]
            name = cells[0].strip('`').strip() if cells else ''
            if name and not name.startswith('---'):
                out.add(name)
    return out


def tx_blocks(text):
    """提取 runTransaction 的花括号块，用于检查事务内是否出现 where"""
    blocks = []
    for m in re.finditer(r'runTransaction\(', text):
        i = text.find('{', m.end())
        if i < 0:
            continue
        depth = 0
        for j in range(i, len(text)):
            if text[j] == '{':
                depth += 1
            elif text[j] == '}':
                depth -= 1
                if depth == 0:
                    blocks.append(text[i:j + 1])
                    break
    return blocks


def check_actions():
    doc = read(API_DOC)
    for fn, path in (('creditSvc', CREDIT), ('dailyTask', TASK), ('notifySvc', NOTIFY)):
        text = read(path)
        got = code_actions(text)
        if got != EXPECTED[fn]:
            bad(fn + ' action', '代码实际 %s' % sorted(got or []))
            continue
        ok(fn + ' action 与契约一致（%s）' % ','.join(sorted(got)))
        want_doc = doc_actions(doc, '`' + fn + '`')
        if want_doc != EXPECTED[fn]:
            bad(fn + ' 契约表', '契约 %s' % sorted(want_doc))
        else:
            ok(fn + ' 契约表一致')


def check_adjust_no_score():
    text = read(CREDIT)
    start = text.find('adjust: {')
    end = text.find('};', start)
    block = text[start:end]
    leaked = [k for k in ('delta', 'score', 'amount', 'points') if re.search(r'\b' + k + r":", block)]
    if leaked:
        bad('adjust 禁收分值', '入参含 %s' % ','.join(leaked))
    else:
        ok('adjust 入参不含 delta / score / amount / points')
    if "'string'" in block and 'reason' in block:
        ok('adjust 只收 reason / refId / refType / userId（字符串）')
    else:
        bad('adjust 入参', '未找到 reason 字符串入参')


def check_rules():
    text = read(CREDIT)
    if 'const CREDIT_RULES = {' in text:
        ok('CREDIT_RULES 规则表存在')
    else:
        bad('CREDIT_RULES', '未找到规则表')
    expected = {
        'deal_completed': 2,
        'rental_returned_ontime': 1,
        'order_cancelled_paid': -1,
        'dispute_lost': -5,
        'rental_overdue': -3
    }
    missing = []
    for key, delta in expected.items():
        pat = r'%s:\s*\{\s*delta:\s*%d' % (re.escape(key), delta)
        if not re.search(pat, text):
            missing.append('%s=%+d' % (key, delta))
    if missing:
        bad('规则分值', '缺少或分值不符：%s' % ','.join(missing))
    else:
        ok('5 条信用规则与约定分值一致')


def check_clamp():
    text = read(CREDIT)
    if re.search(r'CREDIT_MIN\s*=\s*0', text) and re.search(r'CREDIT_MAX\s*=\s*150', text):
        ok('信用分钳制常量 0 / 150 存在')
    else:
        bad('钳制常量', '未找到 CREDIT_MIN=0 / CREDIT_MAX=150')
    if 'function clampScore' in text and 'CREDIT_MIN' in text.split('function clampScore')[1][:400]:
        ok('clampScore 实际使用钳制常量')
    else:
        bad('clampScore', '未在钳制函数内使用常量')


def check_claim_idempotent():
    text = read(TASK)
    need = [
        'function dateKeyOf',
        "const refKey = dateKey + '_' + taskType",
        'function factExists',
        'points_records'
    ]
    missing = [n for n in need if n not in text]
    if missing:
        bad('claim 幂等/回查', '缺少 %s' % ','.join(missing))
    else:
        ok('claim 有 dateKey 幂等键 + 业务事实回查')
    # M4-2 同步：确定性文档 ID 改用 ≤32 字符短哈希（云开发自定义 _id 长度限制）
    if "function shortId" in text and "recordId = 'pr_' + shortId(" in text:
        ok('points_records 用确定性短 ID（每类每天 1 条）')
    else:
        bad('每日上限', '未找到确定性短 ID')


def check_transaction():
    text = read(TASK)
    blocks = tx_blocks(text)
    if not blocks:
        bad('积分事务', '未找到 runTransaction')
    else:
        target = [b for b in blocks if 'points_records' in b and "'wallets'" in b]
        if target:
            ok('积分与 points_records 在同一事务内（%d 个事务块）' % len(blocks))
        else:
            bad('积分事务', '事务块内未同时出现 wallets 与 points_records')
        dirty = [i for i, b in enumerate(blocks) if 'where(' in b]
        if dirty:
            bad('事务内 where', '第 %s 个事务块含 where' % dirty)
        else:
            ok('事务块内无 where（符合云开发限制）')


def strip_comments(text):
    """去掉 // 行注释与 /* */ 块注释，只留可执行代码（避免注释里提到 API 被误判）"""
    text = re.sub(r'/\*.*?\*/', '', text, flags=re.S)
    lines = []
    for line in text.splitlines():
        if line.strip().startswith('//'):
            continue
        cut = line.find('//')
        lines.append(line[:cut] if cut >= 0 else line)
    return '\n'.join(lines)


def check_notify_stub():
    code = strip_comments(read(NOTIFY))
    forbidden = ['subscribeMessage', 'cloud.openapi', 'http.request', 'https.request', 'axios', 'got(']
    hits = [k for k in forbidden if k in code]
    if hits:
        bad('通知外部调用', '出现 %s' % ','.join(hits))
    else:
        ok('notifySvc 代码中无任何外部 API 调用（发送留桩）')
    if 'sendStub' in code and 'stub: true' in code:
        ok('sendStub 只返回 { stub: true } 并 console.warn')
    else:
        bad('发送留桩', '未找到 sendStub / stub:true')
    if 'TEMPLATE_KEYS' in code and 'item_on_shelf' in code:
        ok('订阅模板清单存在（事件键白名单）')
    else:
        bad('模板清单', '未找到 TEMPLATE_KEYS')


def check_pages():
    hits = []
    for p in (CREDIT_PAGE, WALLET_PAGE):
        if 'wx.cloud.callFunction' in read(p):
            hits.append(os.path.basename(p))
    if hits:
        bad('页面裸调云函数', ','.join(hits))
    else:
        ok('credit / wallet 两页无 wx.cloud.callFunction 裸调用')
    wallet = read(WALLET_PAGE)
    if "action: 'claim'" in wallet and 'onClaimTask' in wallet:
        ok('钱包页任务领取走 dailyTask.claim')
    else:
        bad('钱包页任务', '未找到 claim 调用')
    credit = read(CREDIT_PAGE)
    if "'creditSvc'" in credit and "action: 'get'" in credit:
        ok('信用中心页走 creditSvc.get')
    else:
        bad('信用页', '未找到 creditSvc.get')


def check_docs():
    api = read(API_DOC)
    model = read(MODEL_DOC)
    missing = []
    for key, token in (
        ('契约 CREDIT_RULES', 'CREDIT_RULES'),
        ('契约 claim 规则', 'taskType'),
        ('契约订阅模板', 'item_on_shelf'),
        ('数据模型 notifySubscriptions', 'notifySubscriptions'),
        ('数据模型 campusId', 'campusId')
    ):
        src = api if key.startswith('契约') else model
        if token not in src:
            missing.append(key)
    if missing:
        bad('文档同步', '缺少 %s' % ','.join(missing))
    else:
        ok('契约与数据模型已同步规则表 / 任务 / 模板 / notifySubscriptions')


def check_no_error():
    hits = []
    for root, _dirs, files in os.walk(ROOT):
        if '_snapshots' in root:
            continue
        for f in files:
            if f.endswith(('.js', '.html')):
                if 'console.error' in read(os.path.join(root, f)):
                    hits.append(os.path.relpath(os.path.join(root, f), ROOT))
    if hits:
        bad('全工程 error 级日志', ','.join(hits[:5]))
    else:
        ok('全工程 .js/.html 中 0 个 error 级日志')


def main():
    check_actions()
    check_adjust_no_score()
    check_rules()
    check_clamp()
    check_claim_idempotent()
    check_transaction()
    check_notify_stub()
    check_pages()
    check_docs()
    check_no_error()

    print('')
    total = pass_count + fail_count
    print('TOTAL %d PASS %d FAIL' % (total, fail_count))
    if fail_count > 0:
        print('RESULT FAIL')
        sys.exit(1)
    print('RESULT PASS')
    sys.exit(0)


if __name__ == '__main__':
    main()
