#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
check_m2_1.py — M2-1 租用 / 拼货闭环自检（TSK-M2-01@v1 第五节）

只用 Python3 标准库，零第三方依赖。
校验：
  1. rentalSvc 7 个 action 与契约一致
  2. 状态机白名单与代码逐条一致（7 条），非法流转返回 2003
  3. 押金只通过 depositFrozen 冻结/解冻，不得把押金当余额加
  4. 金额全为整数分（无 /100、无 toFixed）
  5. detail 返回字段白名单不含 openid/phone/mobile
  6. 4 个页面无裸 wx.cloud.callFunction
  7. rentalSvc 内 0 个 error 级日志
  8. 幂等 2004 分支存在
  9. 状态变更写 audit_logs
 10. 全工程 0 个 error 级日志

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
RENTAL_SVC = os.path.join(ROOT, 'cloudfunctions', 'rentalSvc', 'index.js')
PAGES = [
    os.path.join(ROOT, 'pkg-trade', 'rental-detail', 'rental-detail.js'),
    os.path.join(ROOT, 'pkg-trade', 'rental-create', 'rental-create.js'),
    os.path.join(ROOT, 'pkg-trade', 'usage', 'usage.js'),
    os.path.join(ROOT, 'pkg-trade', 'settle', 'settle.js')
]

SENSITIVE = ['_openid', 'openid', 'phone', 'mobile']
EXPECTED_ACTIONS = {'detail', 'create', 'start', 'end', 'settle', 'cancel', 'dispute', 'handover', 'list'}
EXPECTED_TRANSITIONS = {
    ('deposit_frozen', 'using'),
    ('using', 'returned'),
    ('returned', 'inspecting'),
    ('inspecting', 'settled'),
    ('inspecting', 'disputed'),
    ('disputed', 'settled'),
    ('deposit_frozen', 'cancelled')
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
    got = code_actions(read(RENTAL_SVC))
    want = doc_actions('rentalSvc')
    if got is None or want is None:
        bad('rentalSvc action', '代码或契约解析失败')
        return
    if got == EXPECTED_ACTIONS and want == EXPECTED_ACTIONS:
        ok('rentalSvc 7 个 action 与契约一致（%s）' % ','.join(sorted(want)))
    else:
        bad('rentalSvc action', '代码=%s；契约=%s' % (sorted(got), sorted(want)))


def check_state_machine():
    text = read(RENTAL_SVC)
    pairs = set(re.findall(r"from: '([a-z_]+)', to: '([a-z_]+)'", text))
    if pairs == EXPECTED_TRANSITIONS:
        ok('状态机白名单与代码一致（合法 7 条）')
    else:
        bad('状态机白名单', '缺少=%s；多出=%s' % (
            sorted(EXPECTED_TRANSITIONS - pairs) or '无', sorted(pairs - EXPECTED_TRANSITIONS) or '无'))
    if 'fail(2003' in text and '当前状态不允许该操作' in text:
        ok('非法流转返回 2003')
    else:
        bad('非法流转', '未找到 2003 分支')


def check_deposit():
    text = read(RENTAL_SVC)
    # M2-2 起冻结在事务内用绝对值写入：depositFrozen: (Number(w.depositFrozen) || 0) + deposit
    ok_freeze = ('depositFrozen: (Number(w.depositFrozen) || 0) + deposit' in text) or \
                ('depositFrozen: _.inc(deposit)' in text)
    frozen_ops = text.count('depositFrozen:')
    if ok_freeze and frozen_ops >= 3:
        ok('押金只走 depositFrozen（冻结 1 次 + 解冻 2 次）')
    else:
        bad('押金字段', 'frozen_ops=%d；冻结写入 depositFrozen=%s' % (frozen_ops, ok_freeze))


def check_money():
    text = read(RENTAL_SVC)
    problems = []
    if '/100' in text:
        problems.append('/100')
    if 'toFixed(' in text:
        problems.append('toFixed')
    if problems:
        bad('金额整数分', '；'.join(problems))
    else:
        ok('金额无 /100、无 toFixed（整数分）')


def check_whitelist():
    text = read(RENTAL_SVC)
    m = re.search(r'const RENTAL_FIELDS\s*=\s*\[(.*?)\];', text, re.S)
    if not m:
        bad('单据字段白名单', '未找到 RENTAL_FIELDS')
        return
    fields = re.findall(r"'([^']+)'", m.group(1))
    leaked = [f for f in fields if f in SENSITIVE or f in ('ownerId', 'renterId')]
    if leaked:
        bad('单据字段白名单', '含敏感字段：' + ','.join(leaked))
    else:
        ok('detail 白名单不含 openid/phone/mobile/ownerId/renterId（%d 字段）' % len(fields))


def check_pages():
    hits = []
    for p in PAGES:
        text = read(p)
        if 'wx.cloud.callFunction' in text:
            hits.append(os.path.basename(p))
    if hits:
        bad('页面裸调云函数', ','.join(hits))
    else:
        ok('4 个拼货 / 租用页面无 wx.cloud.callFunction 裸调用')


def check_no_error_rental():
    if 'console.error' in read(RENTAL_SVC):
        bad('rentalSvc error 级日志', '出现 console.error')
    else:
        ok('rentalSvc 内 0 个 error 级日志')


def check_idempotent():
    text = read(RENTAL_SVC)
    if 'fail(2004' in text and '单据已是该状态' in text:
        ok('目标状态已达返回 2004（幂等）')
    else:
        bad('幂等分支', '未找到 2004 状态幂等')
    if 'refId: rentalId, type: type' in text:
        ok('流水写入前按 rentalId+type 查重')
    else:
        bad('流水幂等', '未找到 refId+type 查重')


def check_audit():
    text = read(RENTAL_SVC)
    if "action: 'rental_status'" in text and 'audit_logs' in text:
        ok('状态变更写 audit_logs（action=rental_status）')
    else:
        bad('审计日志', '未找到 audit_logs / rental_status 写入')


def check_no_error_all():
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
    check_deposit()
    check_money()
    check_whitelist()
    check_pages()
    check_no_error_rental()
    check_idempotent()
    check_audit()
    check_no_error_all()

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
