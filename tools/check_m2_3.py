#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
check_m2_3.py — M2-3 换物闭环 + 订单退款自检（TSK-M2-03@v1）

只用 Python3 标准库。
校验：
  1. orderSvc 仍 5 个 action（不新增）
  2. TRANSITIONS 恰好 7 条，且与契约表逐条一致
  3. barter 双确认逻辑存在（confirmBuyer/confirmSeller + 双方都 true 才完成）
  4. 退款 7 天窗口判断存在
  5. 退款用 db.runTransaction 且事务内无 where
  6. order_refund / order_refund_reverse 两种流水都存在
  7. 退款幂等 2004 存在
  8. 金额整数分（无 /100、无 toFixed）
  9. 钱包中文映射含「订单退款」「退款回扣」
 10. 订单页面无裸 callFunction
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
ORDER_SVC = os.path.join(ROOT, 'cloudfunctions', 'orderSvc', 'index.js')
ORDER_LIST = os.path.join(ROOT, 'pkg-trade', 'order-list', 'order-list.js')
WALLET_JS = os.path.join(ROOT, 'pkg-user', 'wallet', 'wallet.js')

EXPECTED_ACTIONS = {'create', 'list', 'detail', 'cancel', 'updateStatus'}
EXPECTED_TRANSITIONS = {
    ('pending_pay', 'pending_meet'),
    ('pending_meet', 'completed'),
    ('pending_pay', 'cancelled'),
    ('pending_meet', 'cancelled'),
    ('pending_meet', 'refunding'),
    ('completed', 'refunding'),
    ('refunding', 'refunded')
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


def check_actions():
    got = code_actions(read(ORDER_SVC))
    text = read(DOC_API)
    m = re.search(r'^### 3\.9\s+`orderSvc`', text, re.M)
    if not m or got is None:
        bad('orderSvc action', '代码或契约解析失败')
        return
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
    if got == EXPECTED_ACTIONS and actions == EXPECTED_ACTIONS:
        ok('orderSvc 仍 5 个 action（未新增）')
    else:
        bad('orderSvc action', '代码=%s；契约=%s' % (sorted(got), sorted(actions)))


def check_transitions():
    text = read(ORDER_SVC)
    pairs = set(re.findall(r"from: '([a-z_]+)', to: '([a-z_]+)'", text))
    if pairs == EXPECTED_TRANSITIONS:
        ok('TRANSITIONS 恰好 7 条且与预期一致')
    else:
        bad('TRANSITIONS', '缺少=%s；多出=%s' % (
            sorted(EXPECTED_TRANSITIONS - pairs) or '无', sorted(pairs - EXPECTED_TRANSITIONS) or '无'))

    doc = read(DOC_API)
    m = re.search(r'^### 3\.9\s+`orderSvc`', doc, re.M)
    rest = doc[m.end():]
    nxt = re.search(r'^### 3\.\d+', rest, re.M)
    block = rest[:nxt.start()] if nxt else rest
    rows = re.findall(r'\| `([a-z_]+)` → `([a-z_]+)` \|', block)
    doc_pairs = set(rows)
    if doc_pairs == EXPECTED_TRANSITIONS:
        ok('契约状态机表 7 条与代码一致')
    else:
        bad('契约状态机', '缺少=%s；多出=%s' % (
            sorted(EXPECTED_TRANSITIONS - doc_pairs) or '无', sorted(doc_pairs - EXPECTED_TRANSITIONS) or '无'))


def check_barter():
    text = read(ORDER_SVC)
    if 'confirmBuyer: true' in text and 'confirmSeller: true' in text and 'confirmBuyer && confirmSeller' in text:
        ok('barter 双确认：两处写确认位 + 双方都 true 才完成')
    else:
        bad('barter 双确认', '缺少确认位写入或双方判断')
    if 'waitingForOther' in text:
        ok('单方确认返回 waitingForOther（状态不变）')
    else:
        bad('单方确认', '未找到 waitingForOther 返回')


def check_refund_window():
    text = read(ORDER_SVC)
    if 'const REFUND_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;' in text and 'withinRefundWindow' in text:
        ok('退款 7 天窗口判断存在')
    else:
        bad('退款窗口', '未找到 7 天窗口判断')
    if 'balance: sellerBalance - amount' in text:
        ok('completed 退款从卖家余额扣回（方向正确）')
    else:
        bad('退款扣回方向', '未找到卖家余额扣减')


def tx_blocks(text):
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


def check_refund_tx():
    text = read(ORDER_SVC)
    if 'db.runTransaction' in text:
        ok('退款走 db.runTransaction')
    else:
        bad('退款事务', '未找到事务调用')
    dirty = [str(i + 1) for i, b in enumerate(tx_blocks(text)) if '.where(' in b]
    if dirty:
        bad('事务内 where', '第 ' + ','.join(dirty) + ' 个事务块出现 where')
    else:
        ok('事务块内无 where')


def check_types_and_idempotent():
    text = read(ORDER_SVC)
    if "type: 'order_refund'" in text and "type: 'order_refund_reverse'" in text:
        ok('order_refund 与 order_refund_reverse 流水都存在')
    else:
        bad('退款流水类型', '缺少 order_refund / order_refund_reverse')
    if "hasTxn(order._id, 'order_refund')" in text and '该订单已退款' in text:
        ok('退款幂等：已有流水返回 2004')
    else:
        bad('退款幂等', '未找到流水查重')


def check_money():
    text = read(ORDER_SVC)
    problems = []
    if '/100' in text:
        problems.append('/100')
    if 'toFixed(' in text:
        problems.append('toFixed')
    if problems:
        bad('金额整数分', '；'.join(problems))
    else:
        ok('金额无 /100、无 toFixed（整数分）')


def check_wallet_labels():
    text = read(WALLET_JS)
    if "order_refund: '订单退款'" in text and "order_refund_reverse: '退款回扣'" in text:
        ok('钱包映射含「订单退款」「退款回扣」')
    else:
        bad('钱包映射', '缺少两个新类型中文映射')


def check_page():
    text = read(ORDER_LIST)
    if 'wx.cloud.callFunction' in text:
        bad('订单页裸调云函数', '出现 wx.cloud.callFunction')
    else:
        ok('订单页无 wx.cloud.callFunction 裸调用')
    if 'onRefund' in text and 'onBarterConfirm' in text:
        ok('订单详情模式含「申请退款」「确认换物」入口')
    else:
        bad('订单页按钮', '缺少退款/换物入口')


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
    check_transitions()
    check_barter()
    check_refund_window()
    check_refund_tx()
    check_types_and_idempotent()
    check_money()
    check_wallet_labels()
    check_page()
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
