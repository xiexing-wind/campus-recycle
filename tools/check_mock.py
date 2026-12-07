#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
check_mock.py — M0 mock 数据与契约一致性自检（TSK-M0-03@v1 第 3 条）

只用 Python3 标准库，零第三方依赖。
数据源：
  docs/数据模型.md      → 解析 18 个集合的字段表，得到契约
  mock/<集合>.json      → 逐字段校验
  mock/orders-states.json → 订单六状态回放校验

校验项：
  1. 字段名 ⊆ 契约字段 ∪ 通用字段（_id/createdAt/updatedAt/deleted）
  2. 必填字段必须存在
  3. 类型匹配（string/number/integer/boolean/enum/timestamp/object/object[]/array<T>）
  4. 枚举值合法
  5. 金额类字段必须是整数（分），禁止浮点
  6. 时间字段必须是 ISO8601 字符串
  7. orders-states.json 覆盖六状态各 ≥1 条

输出：逐条 PASS/FAIL + TOTAL 汇总；有 FAIL 退出码 1，全过退出码 0。
"""

import json
import os
import re
import sys
from datetime import datetime

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DOC = os.path.join(ROOT, 'docs', '数据模型.md')
MOCK_DIR = os.path.join(ROOT, 'mock')

# 统一 UTF-8 输出，避免 Windows 控制台编码导致的乱码
if hasattr(sys.stdout, 'reconfigure'):
    sys.stdout.reconfigure(encoding='utf-8')

COMMON_FIELDS = ['_id', 'createdAt', 'updatedAt', 'deleted']
# 条数例外：categories 必须 6 条（F2-02 原文 6 个分类），其余集合 3~5 条
EXACT_COUNT = {'categories': 6}
AMOUNT_FIELDS = {
    'amount', 'balance', 'depositFrozen', 'rentIncome', 'points', 'growth',
    'buyPrice', 'pricePerUse', 'pricePerDay', 'threshold', 'fee', 'refundAmount'
}
STATES = ['pending_pay', 'pending_meet', 'completed', 'cancelled', 'refunding', 'refunded']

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


def clean_cell(cell):
    return cell.strip().strip('`').strip()


def parse_contract():
    """从 docs/数据模型.md 解析 {collection: [{name,type,required,enum_note}]}"""
    text = read_text(DOC)
    head_re = re.compile(r'^## 2\.\d+\s+([A-Za-z_]+)（', re.M)
    marks = list(head_re.finditer(text))
    collections = {}
    for i, m in enumerate(marks):
        name = m.group(1)
        start = m.end()
        end = marks[i + 1].start() if i + 1 < len(marks) else len(text)
        block = text[start:end]
        lines = block.splitlines()
        header_idx = -1
        for idx, line in enumerate(lines):
            if line.startswith('| 字段 |'):
                header_idx = idx
                break
        if header_idx < 0:
            continue
        fields = []
        for line in lines[header_idx + 2:]:
            if not line.startswith('|'):
                break
            cells = [c.strip() for c in line.strip().strip('|').split('|')]
            if len(cells) < 6:
                continue
            fields.append({
                'name': clean_cell(cells[0]),
                'type': clean_cell(cells[1]),
                'required': cells[2].strip() == '是',
                'enum_note': cells[4].strip()
            })
        if fields:
            collections[name] = fields
    return collections


def iso8601(value):
    if not isinstance(value, str) or len(value) < 10 or 'T' not in value:
        return False
    try:
        datetime.fromisoformat(value.replace('Z', '+00:00'))
        return True
    except ValueError:
        return False


def enum_values(note):
    s = re.sub(r'\[[^\]]*\]', '', note)
    s = re.sub(r'（[^）]*）', '', s)
    s = re.sub(r'\([^)]*\)', '', s)
    parts = [p.strip().strip('。；;，,') for p in s.split('/')]
    return [p for p in parts if p]


def type_ok(value, typ):
    """返回 (是否通过, 说明)。未知类型直接不通过，避免静默放行。"""
    t = typ.strip()
    if t == 'string':
        return isinstance(value, str), '应为 string'
    if t == 'number':
        return isinstance(value, (int, float)) and not isinstance(value, bool), '应为 number'
    if t == 'integer':
        return isinstance(value, int) and not isinstance(value, bool), '应为 integer'
    if t == 'boolean':
        return isinstance(value, bool), '应为 boolean'
    if t == 'timestamp':
        return iso8601(value), '应为 ISO8601 时间字符串'
    if t == 'enum':
        return isinstance(value, str), '应为 enum 字符串'
    if t == 'object':
        return isinstance(value, dict), '应为 object'
    if t == 'object[]':
        return (isinstance(value, list) and all(isinstance(x, dict) for x in value)), '应为 object 数组'
    m = re.match(r'^array<([^>]+)>$', t)
    if m:
        if not isinstance(value, list):
            return False, '应为数组'
        inner = m.group(1)
        if inner in ('string', 'enum'):
            return all(isinstance(x, str) for x in value), '数组元素应为 ' + inner
        return all(isinstance(x, (int, float)) and not isinstance(x, bool) for x in value), '数组元素类型不符'
    return False, '契约中出现未知类型 ' + t


def check_row(coll, fields, row, label_prefix):
    spec = {f['name']: f for f in fields}
    for key in row.keys():
        if key not in spec and key not in COMMON_FIELDS:
            bad(label_prefix + '.' + key, '契约外字段')
    for f in fields:
        name = f['name']
        label = label_prefix + '.' + name
        if name not in row:
            if f['required']:
                bad(label, '必填字段缺失')
            continue
        value = row[name]
        if value is None or value == '':
            if f['required']:
                bad(label, '必填字段为空')
            continue
        passed, reason = type_ok(value, f['type'])
        if not passed:
            bad(label, reason + '，实际值 ' + repr(value))
            continue
        if f['type'] == 'enum':
            allowed = enum_values(f['enum_note'])
            if not allowed:
                bad(label, '无法从契约解析枚举值')
                continue
            if value not in allowed:
                bad(label, '枚举非法：' + str(value) + '，允许 ' + '/'.join(allowed))
                continue
        if f['name'] in AMOUNT_FIELDS or f['name'].endswith('Amount'):
            if not (isinstance(value, int) and not isinstance(value, bool)):
                bad(label, '金额必须为整数分，实际 ' + repr(value))
                continue
        ok(label)


def main():
    if not os.path.exists(DOC):
        bad('docs/数据模型.md', '文件不存在，契约无法解析')
        summary()
        return

    contract = parse_contract()
    if len(contract) != 18:
        bad('契约集合数', '解析到 %d 个集合，期望 18（解析失败不允许静默通过）' % len(contract))

    for coll in sorted(contract):
        path = os.path.join(MOCK_DIR, coll + '.json')
        if not os.path.exists(path):
            bad(coll, 'mock 文件缺失')
            continue
        try:
            rows = json.loads(read_text(path))
        except ValueError as e:
            bad(coll, 'JSON 解析失败：' + str(e))
            continue
        if not isinstance(rows, list):
            bad(coll, 'mock 应为数组')
            continue
        expect = EXACT_COUNT.get(coll, None)
        if expect is not None:
            if len(rows) != expect:
                bad(coll, 'mock 应为 %d 条（F2-02 固定分类），实际 %d' % (expect, len(rows)))
                continue
        elif not (3 <= len(rows) <= 5):
            bad(coll, 'mock 应为 3~5 条数组，实际 %d' % len(rows))
            continue
        ok(coll + ' 文件与条数（%d 条）' % len(rows))
        for row in rows:
            label = coll + '[' + str(row.get('_id', '?')) + ']'
            check_row(coll, contract[coll], row, label)

    # 订单六状态回放
    states_path = os.path.join(MOCK_DIR, 'orders-states.json')
    if not os.path.exists(states_path):
        bad('orders-states.json', '文件缺失')
    else:
        try:
            states = json.loads(read_text(states_path))
        except ValueError as e:
            states = None
            bad('orders-states.json', 'JSON 解析失败：' + str(e))
        if states is not None:
            if 'orders' not in contract:
                bad('orders-states.json', '契约中无 orders 集合')
            else:
                for row in states:
                    check_row('orders', contract['orders'], row, 'orders-states[' + str(row.get('_id', '?')) + ']')
            got = [row.get('status') for row in states]
            for st in STATES:
                if got.count(st) >= 1:
                    ok('orders-states.status.' + st)
                else:
                    bad('orders-states.status.' + st, '缺该状态')
            extra = [s for s in got if s not in STATES]
            if extra:
                bad('orders-states.status', '出现契约外状态 ' + '/'.join(str(x) for x in extra))

    summary()


def summary():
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
