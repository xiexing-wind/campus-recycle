#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
check_m5_3.py — M5-3 上架文案适配自检（类目=工具/信息查询）

只用 Python3 标准库。
校验：
  1. 全部页面（pages/ 与 pkg-*/）的 wxml / js 不出现：立即购买 / 提交订单 / 待支付 / 已支付 / 微信支付 / requestPayment / 商城
  2. utils/constant.js 的 6 个订单枚举 key 未变，且 pending_pay 显示文案为「待确认」
  3. 预约/线下相关新文案出现在对应页面
  4. 两份文档含「类目与文案一致性核对表」与「已知限制」条目
  5. 全工程 0 个 error 级日志

输出：逐条 PASS/FAIL + TOTAL 汇总；有 FAIL 退出码 1，全过退出码 0。
"""

import os
import re
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

if hasattr(sys.stdout, 'reconfigure'):
    sys.stdout.reconfigure(encoding='utf-8')

CONST_JS = os.path.join(ROOT, 'utils', 'constant.js')
DOC_LISTING = os.path.join(ROOT, 'docs', '上架操作单.md')
DOC_REPORT = os.path.join(ROOT, 'docs', '验收报告.md')

FORBIDDEN = ['立即购买', '提交订单', '待支付', '已支付', '微信支付', 'requestPayment', '商城']

ORDER_KEYS = ['pending_pay', 'pending_meet', 'completed', 'cancelled', 'refunding', 'refunded']

# 新文案 → 必须出现的页面（相对路径）
NEW_TEXTS = {
    '预约联系': ['pkg-item/detail/detail.wxml'],
    '预约租用': ['pkg-item/detail/detail.wxml'],
    '确认预约': ['pkg-trade/order-confirm/order-confirm.json'],
    '提交预约': ['pkg-trade/order-confirm/order-confirm.wxml'],
    '确认线下成交': ['pkg-trade/pay-result/pay-result.wxml', 'pkg-trade/order-list/order-list.wxml'],
    '待确认': ['utils/constant.js', 'pkg-trade/order-list/order-list.js'],
    '预约金额': ['pkg-trade/order-confirm/order-confirm.wxml']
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


def page_files():
    out = []
    for base in ('pages', 'pkg-item', 'pkg-trade', 'pkg-note', 'pkg-user'):
        root = os.path.join(ROOT, base)
        if not os.path.isdir(root):
            continue
        for cur, _dirs, files in os.walk(root):
            for f in files:
                if f.endswith(('.wxml', '.js')):
                    out.append(os.path.join(cur, f))
    return out


def check_forbidden():
    hits = []
    for path in page_files():
        text = read(path)
        for word in FORBIDDEN:
            if word in text:
                hits.append('%s -> %s' % (os.path.relpath(path, ROOT).replace('\\', '/'), word))
    if hits:
        bad('禁用表述', '; '.join(hits[:6]))
    else:
        ok('全部页面无「立即购买/提交订单/待支付/已支付/微信支付/requestPayment/商城」')


def check_constant():
    text = read(CONST_JS)
    block = text[text.find('const ORDER_STATUS_LABEL = {'):]
    block = block[:block.find('};')]
    keys = re.findall(r'^\s*([a-z_]+):', block, re.M)
    if sorted(keys) == sorted(ORDER_KEYS):
        ok('constant.js 6 个订单枚举 key 未变（%s）' % ','.join(keys))
    else:
        bad('订单枚举', '实际 %s' % keys)
    m = re.search(r"pending_pay:\s*'([^']+)'", block)
    if m and m.group(1) == '待确认':
        ok('pending_pay 显示文案为「待确认」')
    else:
        bad('pending_pay 文案', '实际 %s' % (m.group(1) if m else '(缺失)'))

    trade = text[text.find('const TRADE_MODE_LABEL = {'):]
    trade = trade[:trade.find('};')]
    if re.search(r"buy:\s*'交易'", trade) and re.search(r"barter:\s*'换物'", trade):
        ok('交易方式文案已改为「交易 / 换物」（key 未变）')
    else:
        bad('交易方式文案', '未找到 buy: 交易 / barter: 换物')
    if 'pending_pay' in text and 'pending_meet' in text:
        ok('状态机英文 key 仍保留 pending_pay / pending_meet')
    else:
        bad('状态 key', '原 key 缺失')


def check_new_texts():
    for word, paths in NEW_TEXTS.items():
        missing = [p for p in paths if not os.path.exists(os.path.join(ROOT, p)) or word not in read(os.path.join(ROOT, p))]
        if missing:
            bad('新文案「%s」' % word, '缺在 %s' % ','.join(missing))
        else:
            ok('新文案「%s」已落在 %d 个文件' % (word, len(paths)))


def check_docs():
    listing = read(DOC_LISTING)
    need = ['类目与文案一致性核对表', '工具', '信息查询', '预约联系', '确认线下成交', '底层']
    lack = [k for k in need if k not in listing]
    if lack:
        bad('上架操作单', '缺 %s' % ','.join(lack))
    else:
        ok('上架操作单含「类目与文案一致性核对表」及类目说明')

    report = read(DOC_REPORT)
    if re.search(r'工具-信息查询', report) and '预约' in report:
        ok('验收报告已知限制已注明类目与文案降级')
    else:
        bad('验收报告', '已知限制缺少类目/文案条目')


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
    check_forbidden()
    check_constant()
    check_new_texts()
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
