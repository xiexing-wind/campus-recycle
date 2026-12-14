#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
check_m4_2.py — M4-2 成交自动加分 + 任务入口 + routeDone 修复自检（TSK-M4-2@v1）

只用 Python3 标准库。
校验：
  1. creditSvc.adjust 入参不含 userId / refType / amount / score / delta
  2. adjust 按 refId 回查 orders / rentals 并判断 status（当事人服务端推导）
  3. orderSvc、rentalSvc 各有 creditSvc 与 dailyTask 触发，且同一函数块内两处都有 try/catch + console.warn
  4. dailyTask.claim 支持 refId；新增 status action
  5. order-list 不存在指向自身路由的 navigateTo/redirectTo（页内模式切换）
  6. 全局无 redirectTo 指向 tabBar 页
  7. pages/mine 有「每日任务」入口且指向钱包页
  8. 钱包页支持 tab=tasks 并调用 dailyTask.status
  9. 全工程 0 个 error 级日志

输出：逐条 PASS/FAIL + TOTAL 汇总；有 FAIL 退出码 1，全过退出码 0。
"""

import json
import os
import re
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

if hasattr(sys.stdout, 'reconfigure'):
    sys.stdout.reconfigure(encoding='utf-8')

CREDIT = os.path.join(ROOT, 'cloudfunctions', 'creditSvc', 'index.js')
TASK = os.path.join(ROOT, 'cloudfunctions', 'dailyTask', 'index.js')
ORDER = os.path.join(ROOT, 'cloudfunctions', 'orderSvc', 'index.js')
RENTAL = os.path.join(ROOT, 'cloudfunctions', 'rentalSvc', 'index.js')
ORDER_LIST = os.path.join(ROOT, 'pkg-trade', 'order-list', 'order-list.js')
MINE_JS = os.path.join(ROOT, 'pages', 'mine', 'mine.js')
WALLET_JS = os.path.join(ROOT, 'pkg-user', 'wallet', 'wallet.js')
APP_JSON = os.path.join(ROOT, 'app.json')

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


def block_of(text, header_regex):
    """按花括号配对取出函数体（含签名行）"""
    m = re.search(header_regex, text)
    if not m:
        return None
    i = text.find('{', m.end() - 1)
    if i < 0:
        return None
    depth = 0
    for j in range(i, len(text)):
        if text[j] == '{':
            depth += 1
        elif text[j] == '}':
            depth -= 1
            if depth == 0:
                return text[m.start():j + 1]
    return None


def strip_comments(text):
    text = re.sub(r'/\*.*?\*/', '', text, flags=re.S)
    lines = []
    for line in text.splitlines():
        if line.strip().startswith('//'):
            continue
        cut = line.find('//')
        lines.append(line[:cut] if cut >= 0 else line)
    return '\n'.join(lines)


def check_adjust_params():
    text = read(CREDIT)
    start = text.find('adjust: {')
    end = text.find('};', start)
    block = text[start:end]
    leaked = [k for k in ('userId', 'refType', 'amount', 'score', 'delta', 'points')
              if re.search(r'\b' + k + r"\s*:", block)]
    if leaked:
        bad('adjust 入参收紧', '入参含 %s' % ','.join(leaked))
    else:
        ok('adjust 入参不含 userId / refType / amount / score / delta')
    if re.search(r"reason:\s*'string!'", block) and re.search(r"refId:\s*'string'", block):
        ok('adjust 只收 reason + refId')
    else:
        bad('adjust 入参', '未找到 reason 必填 / refId 可选')


def check_ref_lookup():
    text = read(CREDIT)
    if 'REF_TRIGGERS' in text and "collection: 'orders'" in text and "collection: 'rentals'" in text:
        ok('adjust 有 orders / rentals 的 REF_TRIGGERS 映射')
    else:
        bad('REF_TRIGGERS', '未找到单据映射')
    if "needStatus: 'completed'" in text and "needStatus: 'settled'" in text:
        ok('按单据 status 校验（completed / settled）')
    else:
        bad('单据状态校验', '未找到 needStatus 判断')
    if '业务单据状态不符' in text and 'fail(5001' in text:
        ok('状态不符返回 5001 且不发分')
    else:
        bad('状态不符', '未找到 5001 分支')
    block = block_of(text, r'async function adjustCredit\(')
    if block and re.search(r'db\.collection\(trigger\.collection\)\.where\(\{ _id: refId \}\)', block):
        ok('adjust 用 refId 回查业务单据')
    else:
        bad('refId 回查', '未找到按 _id 查询单据')


def check_trigger(svc_name, path, kind_token):
    """[M5-4 期望同步] 原断言「各有 creditSvc + dailyTask 两个嵌套调用」已废止：
    成交/结算加分改为本地内联 credit_reward.js 的 grantRewards（消除 3s 嵌套超时），
    现在要求：index.js 代码内无 callFunction、fire*Rewards 内有 grantRewards 且包在 try/catch。"""
    text = read(path)
    code = strip_comments(text)
    if 'callFunction' in code:
        bad(svc_name + ' 嵌套调用', '代码内仍有 callFunction（成交/结算必须本地内联）')
    else:
        ok(svc_name + ' 无嵌套云调用（callFunction 已清除）')
    block = block_of(text, r'async function fire[A-Za-z]*Rewards\(')
    if not block:
        bad(svc_name + ' 触发函数', '未找到 fire*Rewards 函数')
        return
    block_code = strip_comments(block)
    if 'grantRewards(' in block_code:
        ok(svc_name + ' 本地调用 grantRewards')
    else:
        bad(svc_name + ' 触发', 'fire*Rewards 内未调用 grantRewards')
    if kind_token in block_code:
        ok(svc_name + ' 触发类型正确（%s）' % kind_token)
    else:
        bad(svc_name + ' 触发类型', '未找到 %s' % kind_token)
    if 'parties:' in block_code and 'refId' in block_code:
        ok(svc_name + ' 传 parties 与 refId')
    else:
        bad(svc_name + ' 触发参数', '缺少 parties / refId')
    if 'try {' in block_code and 'catch (err)' in block_code and 'console.warn' in block_code:
        ok(svc_name + ' 触发包在 try/catch 内且只 warn（不阻断主流程）')
    else:
        bad(svc_name + ' 容错', '缺少 try/catch + console.warn')


def check_daily_task():
    text = read(TASK)
    if re.search(r'claim:\s*\{[^}]*refId', text, re.S):
        ok('dailyTask.claim 支持可选 refId')
    else:
        bad('claim refId', 'ACTIONS.claim 参数里没有 refId')
    if "if (refId) {" in text and 'claimByRef' in text:
        ok('claim 带 refId 时走 claimByRef（服务端回查当事人）')
    else:
        bad('claim 分支', '未找到 refId 分支')
    if re.search(r'status:\s*\{', text) and 'statusTasks' in text:
        ok('dailyTask 新增 status action')
    else:
        bad('status action', '未找到 status')
    if "name: 'status'" not in text and "action === 'status'" not in text:
        bad('status 分派', '主入口没有 status 分支')
    else:
        ok('status 已在主入口分派')


def check_order_list():
    text = strip_comments(read(ORDER_LIST))
    self_ref = '/pkg-trade/order-list/order-list' in text
    jumps = [k for k in ('wx.navigateTo', 'wx.redirectTo') if k in text]
    if self_ref and jumps:
        bad('order-list 自跳', '仍存在指向自身路由的 %s' % ','.join(jumps))
    elif self_ref:
        bad('order-list 自跳', '仍出现自身路由字符串')
    else:
        ok('order-list 无指向自身路由的 navigateTo / redirectTo')
    if "mode: 'detail'" in text and 'loadDetail()' in text and "mode: 'list'" in text:
        ok('order-list 改为页内模式切换（detail/list）')
    else:
        bad('order-list 模式切换', '未找到模式切换实现')


def check_redirect_targets():
    app = json.loads(read(APP_JSON))
    tabs = [i['pagePath'] for i in app.get('tabBar', {}).get('list', [])]
    hits = []
    for root, _dirs, files in os.walk(ROOT):
        if '_snapshots' in root:
            continue
        for f in files:
            if not f.endswith('.js'):
                continue
            p = os.path.join(root, f)
            code = strip_comments(read(p))
            for m in re.finditer(r"wx\.redirectTo\(\{\s*url:\s*'([^']+)'", code):
                url = m.group(1).lstrip('/').split('?')[0]
                if url in tabs:
                    hits.append(os.path.basename(p) + ' -> ' + url)
    if hits:
        bad('redirectTo 指向 tabBar', ','.join(hits))
    else:
        ok('全局无 redirectTo 指向 tabBar 页（tabBar 用 switchTab）')


def check_mine_entry():
    text = read(MINE_JS)
    if '每日任务' in text and '/pkg-user/wallet/wallet?tab=tasks' in text:
        ok('pages/mine 有「每日任务」入口且指向钱包页 tab=tasks')
    else:
        bad('mine 入口', '未找到每日任务入口')


def check_wallet_tab():
    text = read(WALLET_JS)
    if "options.tab === 'tasks'" in text and 'focusTasks' in text:
        ok('钱包页支持 tab=tasks 定位')
    else:
        bad('wallet tab', '未找到 tab 参数处理')
    if "action: 'status'" in text:
        ok('钱包页调用 dailyTask.status 显示今日已领')
    else:
        bad('wallet status', '未调用 status')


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
    check_adjust_params()
    check_ref_lookup()
    check_trigger('orderSvc', ORDER, "kind: 'deal'")
    check_trigger('rentalSvc', RENTAL, "kind: 'rental'")
    check_daily_task()
    check_order_list()
    check_redirect_targets()
    check_mine_entry()
    check_wallet_tab()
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
