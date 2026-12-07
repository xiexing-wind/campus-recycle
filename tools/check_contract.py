#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
check_contract.py — M0 云函数契约一致性自检（TSK-M0-03@v1 第 4 条）

只用 Python3 标准库，零第三方依赖。
校验三处一致性：
  1. docs/云函数契约.md 每个函数的 action 清单
     == cloudfunctions/<fn>/index.js 的 ACTIONS 键集合（多一个少一个都 FAIL）
  2. docs/云函数契约.md 错误码表 == utils/request.js 的 ERR_MSG 键集合
  3. docs/页面-云函数-集合矩阵.md 27 行里引用的 <fn>.<action> 全部存在

输出：逐条 PASS/FAIL + TOTAL 汇总；有 FAIL 退出码 1，全过退出码 0。
"""

import json
import os
import re
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
API_DOC = os.path.join(ROOT, 'docs', '云函数契约.md')
MATRIX_DOC = os.path.join(ROOT, 'docs', '页面-云函数-集合矩阵.md')
CF_DIR = os.path.join(ROOT, 'cloudfunctions')
REQ_JS = os.path.join(ROOT, 'utils', 'request.js')

if hasattr(sys.stdout, 'reconfigure'):
    sys.stdout.reconfigure(encoding='utf-8')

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


def read_text(path):
    with open(path, 'r', encoding='utf-8') as f:
        return f.read()


def clean(cell):
    return cell.strip().strip('`').strip()


def parse_actions(text):
    """{fn: [action, ...]} 与函数出现的顺序"""
    head_re = re.compile(r'^### 3\.\d+\s+`([A-Za-z_]+)`', re.M)
    marks = list(head_re.finditer(text))
    result = {}
    for i, m in enumerate(marks):
        fn = m.group(1)
        start = m.end()
        end = marks[i + 1].start() if i + 1 < len(marks) else len(text)
        block = text[start:end].splitlines()
        actions = []
        in_table = False
        for line in block:
            if line.startswith('| action |'):
                in_table = True
                continue
            if in_table:
                if not line.startswith('|'):
                    break
                cells = [c.strip() for c in line.strip().strip('|').split('|')]
                first = clean(cells[0]) if cells else ''
                if not first or first.startswith('---'):
                    continue
                actions.append(first)
        result[fn] = actions
    return result


def parse_error_codes(text):
    start = text.find('## 2. 错误码表')
    if start < 0:
        return []
    end = text.find('## 3.', start)
    block = text[start:end if end > 0 else len(text)]
    codes = []
    for line in block.splitlines():
        if not line.startswith('|'):
            continue
        cells = [c.strip() for c in line.strip().strip('|').split('|')]
        if cells and re.match(r'^\d+$', cells[0]):
            codes.append(int(cells[0]))
    return codes


def parse_js_actions(path):
    text = read_text(path)
    start = text.find('const ACTIONS = {')
    if start < 0:
        return None
    end = text.find('\n};', start)
    if end < 0:
        return None
    block = text[start:end]
    return re.findall(r'^  ([A-Za-z_][A-Za-z0-9_]*):\s*\{', block, re.M)


def parse_err_msg(path):
    text = read_text(path)
    start = text.find('const ERR_MSG = {')
    if start < 0:
        return None
    end = text.find('\n};', start)
    if end < 0:
        return None
    block = text[start:end]
    return [int(x) for x in re.findall(r'^\s*(\d+):', block, re.M)]


def main():
    doc_actions = parse_actions(read_text(API_DOC))
    if not doc_actions:
        bad('docs/云函数契约.md', '未解析到任何函数 action，不能静默通过')

    # 1. 契约 vs 云函数 index.js
    for fn in sorted(doc_actions):
        js_path = os.path.join(CF_DIR, fn, 'index.js')
        if not os.path.exists(js_path):
            bad('cloudfunctions/' + fn, '目录或 index.js 缺失')
            continue
        js_actions = parse_js_actions(js_path)
        if js_actions is None:
            bad(fn, 'index.js 中未找到 ACTIONS 表')
            continue
        want = set(doc_actions[fn])
        got = set(js_actions)
        if want == got:
            ok(fn + ' action 一致（%d 个：%s）' % (len(want), ','.join(sorted(want))))
        else:
            missing = sorted(want - got)
            extra = sorted(got - want)
            bad(fn, 'action 不一致；契约有代码无=%s；代码有契约无=%s' % (missing or '无', extra or '无'))

    # 云函数目录不应多于契约中的函数
    if os.path.isdir(CF_DIR):
        dirs = [d for d in os.listdir(CF_DIR) if os.path.isdir(os.path.join(CF_DIR, d))]
        for d in dirs:
            if d not in doc_actions:
                bad('cloudfunctions/' + d, '契约文档中没有该函数')
        ok('云函数目录数 %d' % len(dirs))

    # 2. 错误码：契约 vs request.js
    doc_codes = parse_error_codes(read_text(API_DOC))
    js_codes = parse_err_msg(REQ_JS)
    if not doc_codes:
        bad('错误码', '契约文档未解析到错误码表')
    elif js_codes is None:
        bad('错误码', 'utils/request.js 未找到 ERR_MSG')
    else:
        if set(doc_codes) == set(js_codes):
            ok('错误码一致（%d 条，其中 0 为成功、%d 个错误码）' % (len(doc_codes), len([c for c in doc_codes if c != 0])))
        else:
            bad('错误码', '契约与 request.js 不一致；契约独有=%s；request.js 独有=%s' % (
                sorted(set(doc_codes) - set(js_codes)), sorted(set(js_codes) - set(doc_codes))))

    # 3. 矩阵引用
    matrix_text = read_text(MATRIX_DOC)
    rows = [l for l in matrix_text.splitlines() if re.match(r'^\| \d+ \| P-', l)]
    if len(rows) != 27:
        bad('矩阵行数', '解析到 %d 行，期望 27' % len(rows))
    else:
        ok('矩阵行数 27')
    refs = set()
    for line in rows:
        cells = [c.strip() for c in line.strip().strip('|').split('|')]
        if len(cells) < 5:
            bad('矩阵行格式', line[:40])
            continue
        calls = cells[4]
        for fn, action in re.findall(r'([A-Za-z][A-Za-z0-9]*)\.([A-Za-z][A-Za-z0-9]*)', calls):
            refs.add((fn, action))
    for fn, action in sorted(refs):
        if fn not in doc_actions:
            bad('矩阵引用 ' + fn + '.' + action, '契约中没有该函数')
        elif action not in doc_actions[fn]:
            bad('矩阵引用 ' + fn + '.' + action, '契约中该函数没有此 action')
        else:
            ok('矩阵引用 ' + fn + '.' + action + ' 存在')

    total = pass_count + fail_count
    print('')
    print('TOTAL %d PASS %d FAIL' % (total, fail_count))
    if fail_count > 0:
        print('RESULT FAIL')
        sys.exit(1)
    print('RESULT PASS')
    sys.exit(0)


if __name__ == '__main__':
    main()
