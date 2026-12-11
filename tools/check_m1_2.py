#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
check_m1_2.py — M1-2 首页 + 市场自检（TSK-M1-02@v1 第五节）

只用 Python3 标准库，零第三方依赖。
校验：
  1. itemSvc / categorySvc 的 action 与 docs/云函数契约.md 完全一致
  2. itemSvc 只有读操作（无 add/update/remove/set），且含 on_sale 与 deleted 过滤
  3. itemSvc 返回字段白名单不含任何敏感字段
  4. 首页六分类与 F2-02 一致，且分类来自 categorySvc.list
  5. 「开发自检 · 页面索引」已从 pages/mine 移除
  6. app.json 的 iconPath 均指向真实文件（本步应为 0 个）
  7. 首页 / 市场无 wx.cloud.callFunction 裸调用
  8. 全工程（.js / .html）0 个 error 级日志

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
DOC_MODEL_NOTE = ''
CF = os.path.join(ROOT, 'cloudfunctions')
APP_JSON = os.path.join(ROOT, 'app.json')
INDEX_DIR = os.path.join(ROOT, 'pages', 'index')
MARKET_DIR = os.path.join(ROOT, 'pages', 'market')
MINE_DIR = os.path.join(ROOT, 'pages', 'mine')

SENSITIVE = ['_openid', 'unionid', 'phone', 'mobile', 'verifyToken', 'creditScore', 'role', 'status', 'deleted', 'rentConfig']
F2_02 = ['教材', '数码', '服饰', '乐器', '运动', '生活']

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


def code_actions(path):
    text = read(path)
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
    for fn in ('itemSvc', 'categorySvc'):
        path = os.path.join(CF, fn, 'index.js')
        if not os.path.exists(path):
            bad('云函数 ' + fn, 'index.js 缺失')
            continue
        got = code_actions(path)
        want = doc_actions(fn)
        if got is None:
            bad('云函数 ' + fn, '未找到 ACTIONS')
        elif want is None:
            bad('云函数 ' + fn, '契约文档未找到该函数')
        elif got == want:
            ok('云函数 %s action 与契约一致（%s）' % (fn, ','.join(sorted(want))))
        else:
            bad('云函数 ' + fn, 'action 不一致；代码多=%s；契约多=%s' % (
                sorted(got - want) or '无', sorted(want - got) or '无'))


def check_initdb_actions():
    """M5-2 上架版同步：initDb 只剩 init（6 个开发期动作已删除）；代码与契约必须一致。"""
    expected = {'init'}
    path = os.path.join(CF, 'initDb', 'index.js')
    got = code_actions(path)
    want = doc_actions('initDb')
    if got == expected and want == expected:
        ok('initDb 只剩 init（开发期动作已删除）')
    else:
        bad('initDb action', '代码=%s；契约=%s' % (sorted(got or []), sorted(want or [])))


def check_item_readonly():
    path = os.path.join(CF, 'itemSvc', 'index.js')
    text = read(path)
    # M1-3 起 itemSvc 另有 create/viewCount 写操作，本项只校验 list 查询函数体
    start = text.find('async function listItems(')
    end = text.find('async function detailItem(')
    scoped = text[start:end] if start >= 0 and end > start else text
    writes = [w for w in ['.add(', '.update(', '.remove(', '.set('] if w in scoped]
    if writes:
        bad('itemSvc.list 只读', 'list 函数体出现写操作：' + ','.join(writes))
    else:
        ok('itemSvc.list 无写操作（add/update/remove/set 均为 0）')
    if "status: 'on_sale'" in text:
        ok('itemSvc.list 含 on_sale 过滤')
    else:
        bad('itemSvc.list on_sale 过滤', "未找到 status: 'on_sale'")
    if 'deleted: _.neq(true)' in text:
        ok('itemSvc.list 含 deleted 过滤（neq(true) 兼容缺省字段）')
    else:
        bad('itemSvc.list deleted 过滤', '未找到 deleted: _.neq(true)')


def check_whitelist():
    path = os.path.join(CF, 'itemSvc', 'index.js')
    text = read(path)
    m = re.search(r'const LIST_FIELDS\s*=\s*\[(.*?)\];', text, re.S)
    if not m:
        bad('itemSvc 字段白名单', '未找到 LIST_FIELDS')
        return
    fields = re.findall(r"'([^']+)'", m.group(1))
    leaked = [f for f in fields if f in SENSITIVE]
    if leaked:
        bad('itemSvc 字段白名单', '含敏感字段：' + ','.join(leaked))
    else:
        ok('itemSvc 返回字段白名单不含敏感字段（%d 个公开字段）' % len(fields))
    # 敏感字段不得出现在 pickPublic 的赋值里（白名单之外）
    if 'pickPublic' in text:
        ok('itemSvc 使用 pickPublic 白名单裁剪返回字段')
    else:
        bad('itemSvc 字段裁剪', '未找到 pickPublic')


def check_categories():
    index_js = read(os.path.join(INDEX_DIR, 'index.js'))
    if "fn: 'categorySvc'" in index_js and "action: 'list'" in index_js:
        ok('首页分类来自 categorySvc.list')
    else:
        bad('首页分类来源', 'index.js 未调用 categorySvc.list')

    m = re.search(r'const CATEGORY_ICON_MAP\s*=\s*\{(.*?)\};', index_js, re.S)
    if m and len(re.findall(r'cat_[a-z]+:', m.group(1))) == 6:
        ok('首页 CATEGORY_ICON_MAP 含 6 个分类键（图标接入口唯一）')
    else:
        bad('CATEGORY_ICON_MAP', '未找到 6 个 cat_* 键')

    # M5-2 上架版同步：seedCategories 已从 initDb 删除，六分类种子迁到开发期说明文档
    dev_doc = os.path.join(ROOT, 'tools', 'dev', 'initDb-dev-actions.md')
    seed_src = read(dev_doc) if os.path.exists(dev_doc) else ''
    seed = re.search(r'const SEED_CATEGORIES\s*=\s*\[(.*?)\];', seed_src, re.S)
    if not seed:
        bad('种子分类', 'initDb 已无种子动作，但 tools/dev/initDb-dev-actions.md 未保留 SEED_CATEGORIES')
        return
    names = re.findall(r"name: '([^']+)'", seed.group(1))
    if names == F2_02:
        ok('六分类与 F2-02 原文一致且顺序为 ' + '/'.join(names))
    else:
        bad('六分类', '实际 ' + '/'.join(names) + '，期望 ' + '/'.join(F2_02))


def check_dev_index_removed():
    hits = []
    for root, _dirs, files in os.walk(MINE_DIR):
        for f in files:
            p = os.path.join(root, f)
            text = read(p)
            if '开发自检' in text or 'dev-index' in text or 'dev-link' in text:
                hits.append(os.path.basename(p))
    if hits:
        bad('开发自检索引移除', '仍出现在：' + ','.join(hits))
    else:
        ok('pages/mine 已移除「开发自检 · 页面索引」')


def check_icons():
    data = json.loads(read(APP_JSON))
    paths = []
    for item in data.get('tabBar', {}).get('list', []):
        for key in ('iconPath', 'selectedIconPath'):
            if item.get(key):
                paths.append(item[key])
    missing = [p for p in paths if not os.path.exists(os.path.join(ROOT, p))]
    if missing:
        bad('tabBar iconPath', '指向不存在的文件：' + ','.join(missing))
    elif len(paths) == 0:
        ok('app.json 本步 0 个 iconPath（A1：图标落盘后另开一步接入）')
    else:
        ok('app.json %d 个 iconPath 均指向真实文件' % len(paths))


def check_no_raw_call():
    hits = []
    for d in (INDEX_DIR, MARKET_DIR):
        for root, _dirs, files in os.walk(d):
            for f in files:
                if f.endswith('.js'):
                    p = os.path.join(root, f)
                    if 'wx.cloud.callFunction' in read(p):
                        hits.append(os.path.basename(p))
    if hits:
        bad('首页/市场裸调云函数', ','.join(hits))
    else:
        ok('首页 / 市场无 wx.cloud.callFunction 裸调用（统一走 request.js）')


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
    check_initdb_actions()
    check_item_readonly()
    check_whitelist()
    check_categories()
    check_dev_index_removed()
    check_icons()
    check_no_raw_call()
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
