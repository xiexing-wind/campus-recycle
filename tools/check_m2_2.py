#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
check_m2_2.py — M2-2 原子性 + 验货拍照 + 我的租用 + 钱包自检（TSK-M2-02@v1）

只用 Python3 标准库，零第三方依赖。
校验：
  1. rentalSvc 9 个 action 与契约一致
  2. walletSvc 6 个 action 与契约一致
  3. db.runTransaction 实际调用 >= 3（rentalSvc 3 + orderSvc 1 + walletSvc 1）
  4. 事务块内无 where 查询（云开发事务只支持 doc 级操作）
  5. handover 有 returned 状态约束 + openid 路径校验
  6. photos 1~3 张校验
  7. recharge 上限 100000 且 requestId 幂等
  8. transactions 返回白名单无 _openid/userId
  9. 相关页面无裸 wx.cloud.callFunction
 10. utils/upload.js 存在且被 publish / settle 引用
 11. 全工程 0 个 error 级日志

输出：逐条 PASS/FAIL + TOTAL 汇总；有 FAIL 退出码 1，全过退出码 0。
"""

import os
import re
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

if hasattr(sys.stdout, 'reconfigure'):
    sys.stdout.reconfigure(encoding='utf-8')

DOC_API = os.path.join(ROOT, 'docs', '云函数契约.md')
RENTAL = os.path.join(ROOT, 'cloudfunctions', 'rentalSvc', 'index.js')
WALLET = os.path.join(ROOT, 'cloudfunctions', 'walletSvc', 'index.js')
ORDER = os.path.join(ROOT, 'cloudfunctions', 'orderSvc', 'index.js')
UPLOAD = os.path.join(ROOT, 'utils', 'upload.js')
PAGES = [
    os.path.join(ROOT, 'pkg-user', 'wallet', 'wallet.js'),
    os.path.join(ROOT, 'pkg-user', 'my-items', 'my-items.js'),
    os.path.join(ROOT, 'pkg-trade', 'settle', 'settle.js'),
    os.path.join(ROOT, 'pkg-trade', 'usage', 'usage.js'),
    os.path.join(ROOT, 'pkg-item', 'publish', 'publish.js')
]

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
    cases = [
        ('rentalSvc', RENTAL, {'detail', 'create', 'start', 'end', 'settle', 'cancel', 'dispute', 'handover', 'list'}),
        ('walletSvc', WALLET, {'get', 'transactions', 'recharge', 'credit', 'debit', 'couponList'})
    ]
    for fn, path, expected in cases:
        got = code_actions(read(path))
        want = doc_actions(fn)
        if got == expected and want == expected:
            ok('%s %d 个 action 与契约一致（%s）' % (fn, len(expected), ','.join(sorted(expected))))
        else:
            bad(fn + ' action', '代码=%s；契约=%s' % (sorted(got or []), sorted(want or [])))


def tx_blocks(text):
    """返回每个 db.runTransaction 调用块的文本（按花括号配对截取）"""
    blocks = []
    idx = 0
    while True:
        start = text.find('db.runTransaction', idx)
        if start < 0:
            break
        brace = text.find('{', start)
        if brace < 0:
            break
        depth = 0
        end = brace
        for i in range(brace, len(text)):
            ch = text[i]
            if ch == '{':
                depth += 1
            elif ch == '}':
                depth -= 1
                if depth == 0:
                    end = i
                    break
        blocks.append(text[brace:end + 1])
        idx = end + 1
    return blocks


def check_transactions():
    total_calls = 0
    all_blocks = []
    for path in (RENTAL, ORDER, WALLET):
        text = read(path)
        total_calls += len(re.findall(r'db\.runTransaction\s*\(', text))
        all_blocks.extend(tx_blocks(text))
    if total_calls >= 3:
        ok('db.runTransaction 实际调用 %d 处（≥3）' % total_calls)
    else:
        bad('事务调用', '仅 %d 处，少于 3' % total_calls)

    dirty = []
    for i, block in enumerate(all_blocks):
        if '.where(' in block:
            dirty.append(str(i + 1))
    if dirty:
        bad('事务内 where', '事务块内出现 where 查询：第 ' + ','.join(dirty) + ' 块')
    else:
        ok('事务块内无 where（仅 doc 级操作）')


def check_handover():
    text = read(RENTAL)
    if "rental.status !== 'returned'" in text and '只有出租方可以验货拍照' in text:
        ok('handover 有 returned 状态约束 + owner 校验')
    else:
        bad('handover 约束', '缺少 returned 状态或 owner 校验')
    if "p.indexOf('/' + openid + '/') < 0" in text:
        ok('handover 校验照片路径含本人 openid')
    else:
        bad('handover 路径校验', '未找到 openid 路径校验')
    if 'photos.length < 1' in text and 'photos.length > 3' in text:
        ok('handover 照片 1~3 张校验')
    else:
        bad('handover 张数', '未找到 1~3 张校验')


def check_recharge():
    text = read(WALLET)
    if 'const RECHARGE_MAX = 100000;' in text and 'amount > RECHARGE_MAX' in text:
        ok('recharge 单次上限 100000 分')
    else:
        bad('recharge 上限', '未找到 100000 上限')
    if 'requestId' in text and '该笔充值已处理' in text:
        ok('recharge requestId 幂等（2004）')
    else:
        bad('recharge 幂等', '未找到 requestId 查重')


def check_wallet_whitelist():
    text = read(WALLET)
    m = re.search(r'const TXN_FIELDS\s*=\s*\[(.*?)\];', text, re.S)
    if not m:
        bad('流水白名单', '未找到 TXN_FIELDS')
        return
    fields = re.findall(r"'([^']+)'", m.group(1))
    leaked = [f for f in fields if f in ('_openid', 'openid', 'userId', 'phone', 'mobile')]
    if leaked:
        bad('流水白名单', '含敏感字段：' + ','.join(leaked))
    else:
        ok('transactions 白名单不含 _openid/userId（%d 字段）' % len(fields))


def check_pages():
    hits = []
    for p in PAGES:
        if 'wx.cloud.callFunction' in read(p):
            hits.append(os.path.basename(p))
    if hits:
        bad('页面裸调云函数', ','.join(hits))
    else:
        ok('钱包 / 我的上架 / 结算 / 使用 / 发布 页面无裸 callFunction')


def check_upload_module():
    if not os.path.exists(UPLOAD):
        bad('upload.js', '文件不存在')
        return
    ok('utils/upload.js 存在')
    refs = []
    for rel in ('pkg-item/publish/publish.js', 'pkg-trade/settle/settle.js'):
        if 'utils/upload' in read(os.path.join(ROOT, rel)):
            refs.append(rel)
    if len(refs) == 2:
        ok('publish 与 settle 均引用 utils/upload')
    else:
        bad('upload 复用', '仅 %s 引用' % (','.join(refs) or '无'))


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
    check_transactions()
    check_handover()
    check_recharge()
    check_wallet_whitelist()
    check_pages()
    check_upload_module()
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
