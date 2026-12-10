#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
check_m1_4.py — M1-4 下单闭环自检（TSK-M1-04@v1 第五节）

只用 Python3 标准库，零第三方依赖。
校验：
  1. orderSvc 5 个 action 与契约一致
  2. 状态机白名单与代码一致（合法 4 条；非法一律 2003）
  3. 金额全为整数分（无 /100、无 toFixed），且不取前端 event.amount
  4. updateStatus 只允许白名单 to 值（不存在 status: event.to 直写）
  5. 订单 list/detail 字段白名单不含 openid/phone/mobile
  6. 三个 pkg-trade 页面 + 详情页无裸 wx.cloud.callFunction
  7. 每次状态变更写 audit_logs
  8. 幂等分支存在（2004 + txn 查重）
  9. 全工程（.js/.html）0 个 error 级日志

输出：逐条 PASS/FAIL + TOTAL 汇总；有 FAIL 退出码 1，全过退出码 0。
"""

import json
import os
import re
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

if hasattr(sys.stdout, 'reconfigure'):
    sys.stdout.reconfigure(encoding='utf-8')

DOC_API = os.path.join(ROOT, 'docs', '云函数契约.md')
ORDER_SVC = os.path.join(ROOT, 'cloudfunctions', 'orderSvc', 'index.js')
WALLET_SVC = os.path.join(ROOT, 'cloudfunctions', 'walletSvc', 'index.js')
PAGES = [
    os.path.join(ROOT, 'pkg-trade', 'order-confirm', 'order-confirm.js'),
    os.path.join(ROOT, 'pkg-trade', 'pay-result', 'pay-result.js'),
    os.path.join(ROOT, 'pkg-trade', 'order-list', 'order-list.js'),
    os.path.join(ROOT, 'pkg-item', 'detail', 'detail.js')
]

SENSITIVE = ['_openid', 'openid', 'phone', 'mobile']
EXPECTED_TRANSITIONS = {
    ('pending_pay', 'pending_meet'),
    ('pending_meet', 'completed'),
    ('pending_pay', 'cancelled'),
    ('pending_meet', 'cancelled'),
    # M2-3 新增：退款两态（check_m2_3 覆盖细节）
    ('pending_meet', 'refunding'),
    ('completed', 'refunding'),
    ('refunding', 'refunded')
}
EXPECTED_ACTIONS = {'create', 'list', 'detail', 'cancel', 'updateStatus'}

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


def doc_actions(fn):
    text = read(DOC_API)
    m = re.search(r'^### 3\.\d+\s+`' + fn + r'`', text, re.M)
    if not m:
        return None
    rest = text[m.end():]
    nxt = re.search(r'^### 3\.\d+', rest, re.M)
    block = rest[:nxt.start()] if nxt else rest
    actions = set()
    in_table = False
    for line in block.splitlines():
        if line.startswith('| action |'):
            in_table = True
            continue
        if in_table:
            if not line.startswith('|'):
                break
            cells = [c.strip() for c in line.strip().strip('|').split('|')]
            first = cells[0].strip('`').strip() if cells else ''
            if first and not first.startswith('---'):
                actions.add(first)
    return actions


def check_actions():
    got = code_actions(read(ORDER_SVC))
    want = doc_actions('orderSvc')
    if got is None or want is None:
        bad('orderSvc action', '代码或契约解析失败')
        return
    if got == EXPECTED_ACTIONS and want == EXPECTED_ACTIONS:
        ok('orderSvc 5 个 action 与契约一致（%s）' % ','.join(sorted(want)))
    else:
        bad('orderSvc action', '代码=%s；契约=%s' % (sorted(got), sorted(want)))


def check_state_machine():
    text = read(ORDER_SVC)
    pairs = set(re.findall(r"from: '([a-z_]+)', to: '([a-z_]+)'", text))
    if pairs == EXPECTED_TRANSITIONS:
        ok('状态机白名单与代码一致（合法 4 条）')
    else:
        bad('状态机白名单', '差异：缺少=%s；多出=%s' % (
            sorted(EXPECTED_TRANSITIONS - pairs) or '无', sorted(pairs - EXPECTED_TRANSITIONS) or '无'))
    if 'fail(2003' in text and '当前状态不允许该操作' in text:
        ok('非法流转返回 2003')
    else:
        bad('非法流转', '未找到 2003 分支')
    if 'status: event.to' in text:
        bad('状态直写', '出现 status: event.to 直写（绕过白名单）')
    else:
        ok('状态写回只经 transitionOrder（白名单校验后写 to）')


def check_money():
    text = read(ORDER_SVC)
    problems = []
    if '/100' in text:
        problems.append('/100')
    if 'toFixed(' in text:
        problems.append('toFixed')
    if 'event.amount' in text:
        problems.append('event.amount（前端传金额）')
    if 'Number(item.buyPrice)' not in text:
        problems.append('未从 item.buyPrice 取金额')
    if problems:
        bad('金额整数分', '；'.join(problems))
    else:
        ok('金额只来自 item.buyPrice，无 /100、无 toFixed、不读 event.amount')


def check_whitelist():
    text = read(ORDER_SVC)
    m = re.search(r'const ORDER_FIELDS\s*=\s*\[(.*?)\];', text, re.S)
    if not m:
        bad('订单字段白名单', '未找到 ORDER_FIELDS')
        return
    fields = re.findall(r"'([^']+)'", m.group(1))
    leaked = [f for f in fields if f in SENSITIVE]
    if leaked:
        bad('订单字段白名单', '含敏感字段：' + ','.join(leaked))
    else:
        ok('订单 list/detail 白名单不含 openid/phone/mobile（%d 个字段）' % len(fields))


def check_pages():
    hits = []
    for p in PAGES:
        text = read(p)
        if 'wx.cloud.callFunction' in text:
            hits.append(os.path.basename(p))
    if hits:
        bad('页面裸调云函数', ','.join(hits))
    else:
        ok('订单三页 + 详情页无 wx.cloud.callFunction 裸调用')
    detail_wxml = read(os.path.join(ROOT, 'pkg-item', 'detail', 'detail.wxml'))
    if 'order-confirm' in read(os.path.join(ROOT, 'pkg-item', 'detail', 'detail.js')):
        ok('详情页「立即购买」跳转确认订单页')
    else:
        bad('详情页购买入口', '未找到 order-confirm 跳转')
    if 'onBuy' in detail_wxml:
        ok('详情页按钮已绑定 onBuy')
    else:
        bad('详情页按钮', 'wxml 未绑定 onBuy')


def check_audit():
    text = read(ORDER_SVC)
    if "action: 'order_status'" in text and 'audit_logs' in text:
        ok('状态变更写 audit_logs（action=order_status）')
    else:
        bad('审计日志', '未找到 audit_logs / order_status 写入')


def check_idempotent():
    text = read(ORDER_SVC)
    if "fail(2004" in text and '订单已是该状态' in text:
        ok('目标状态已达返回 2004（幂等）')
    else:
        bad('幂等分支', '未找到状态幂等 2004')
    if 'refId: orderId, type: type' in text:
        ok('流水写入前按 refId+type 查重')
    else:
        bad('流水幂等', '未找到 refId+type 查重')


def check_no_error_log():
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
    check_state_machine()
    check_money()
    check_whitelist()
    check_pages()
    check_audit()
    check_idempotent()
    check_no_error_log()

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
