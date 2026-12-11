#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
check_m5_1.py — M5-1 收尾与交付包自检（TSK-M5-1@v1）

只用 Python3 标准库。
校验：
  1. 5 个原「toast 后延迟跳转」页面已无 setTimeout 跳转；全工程无「setTimeout 后紧跟跳转」
  2. docs/验收报告.md 的 27 页状态表完整（27 行且与 app.json 路由一一对应）
  3. docs/项目说明.md 的开发期动作清单存在且含 5 个动作
  4. docs/演示脚本.md 存在且含关键步骤
  5. pages/mine 入口已不含 settings / wants
  6. 全工程无指向 4 个保留骨架页的跳转
  7. pkg-item/category 已非骨架（>60 行且调用 itemSvc.list）
  8. 全工程 0 个 error 级日志

输出：逐条 PASS/FAIL + TOTAL 汇总；有 FAIL 退出码 1，全过退出码 0。
"""

import json
import os
import re
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

if hasattr(sys.stdout, 'reconfigure'):
    sys.stdout.reconfigure(encoding='utf-8')

APP_JSON = os.path.join(ROOT, 'app.json')
REPORT = os.path.join(ROOT, 'docs', '验收报告.md')
PROJECT = os.path.join(ROOT, 'docs', '项目说明.md')
DEMO = os.path.join(ROOT, 'docs', '演示脚本.md')
MINE_JS = os.path.join(ROOT, 'pages', 'mine', 'mine.js')
CATEGORY_JS = os.path.join(ROOT, 'pkg-item', 'category', 'category.js')

FIXED_PAGES = [
    os.path.join(ROOT, 'pkg-item', 'publish', 'publish.js'),
    os.path.join(ROOT, 'pkg-trade', 'order-confirm', 'order-confirm.js'),
    os.path.join(ROOT, 'pkg-trade', 'rental-create', 'rental-create.js'),
    os.path.join(ROOT, 'pkg-note', 'note-edit', 'note-edit.js'),
    os.path.join(ROOT, 'pkg-note', 'relay', 'relay.js')
]

SKELETONS = [
    'pkg-item/edit/edit',
    'pkg-item/search/search',
    'pkg-user/settings/settings',
    'pkg-user/wants/wants'
]

JUMP_RE = re.compile(r'wx\.(navigateTo|redirectTo|switchTab|navigateBack)\s*\(')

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


def all_pages():
    app = json.loads(read(APP_JSON))
    pages = list(app.get('pages', []))
    for sp in app.get('subpackages', []) + app.get('subPackages', []):
        root = sp.get('root', '')
        for p in sp.get('pages', []):
            pages.append((root + '/' + p) if root else p)
    return pages


def strip_comments(text):
    """去掉 // 行注释与 /* */ 块注释，避免注释里提到 setTimeout 被误判"""
    text = re.sub(r'/\*.*?\*/', '', text, flags=re.S)
    lines = []
    for line in text.splitlines():
        if line.strip().startswith('//'):
            continue
        cut = line.find('//')
        lines.append(line[:cut] if cut >= 0 else line)
    return '\n'.join(lines)


def check_settimeout():
    hits = []
    for p in FIXED_PAGES:
        if 'setTimeout(' in strip_comments(read(p)):
            hits.append(os.path.basename(p))
    if hits:
        bad('5 处延迟跳转', '仍含 setTimeout：' + ','.join(hits))
    else:
        ok('5 个页面已无 setTimeout（直接跳转）')

    global_hits = []
    for root, _dirs, files in os.walk(ROOT):
        if '_snapshots' in root:
            continue
        for f in files:
            if not f.endswith('.js'):
                continue
            text = strip_comments(read(os.path.join(root, f)))
            for m in re.finditer(r'setTimeout\s*\(', text):
                window = text[m.start():m.start() + 500]
                if JUMP_RE.search(window):
                    global_hits.append(os.path.relpath(os.path.join(root, f), ROOT))
                    break
    if global_hits:
        bad('setTimeout 后跳转', ','.join(global_hits[:5]))
    else:
        ok('全工程 setTimeout 后无紧跟的页面跳转')


def check_report_pages():
    if not os.path.exists(REPORT):
        bad('验收报告', '文件不存在')
        return
    text = read(REPORT)
    rows = re.findall(r'^\|\s*(\d+)\s*\|\s*([^|]+?)\s*\|\s*`([^`]+)`\s*\|\s*([^|]+?)\s*\|', text, re.M)
    routes = [r[2] for r in rows]
    expected = all_pages()
    if len(rows) != 27:
        bad('27 页状态表', '解析到 %d 行' % len(rows))
    elif sorted(routes) != sorted(expected):
        missing = [p for p in expected if p not in routes]
        extra = [p for p in routes if p not in expected]
        bad('27 页状态表', '与 app.json 不一致；缺=%s 多=%s' % (missing or '无', extra or '无'))
    else:
        ok('27 页状态表完整且与 app.json 路由一一对应')
    states = [r[3].strip() for r in rows]
    allowed = ('已实装', '说明型空态', '骨架')
    weird = [s for s in states if s not in allowed]
    if weird:
        bad('状态取值', '出现非法状态：%s' % ','.join(weird[:3]))
    else:
        ok('状态取值只有 已实装 / 说明型空态 / 骨架')


def check_dev_actions():
    if not os.path.exists(PROJECT):
        bad('项目说明', '文件不存在')
        return
    text = read(PROJECT)
    need = ['seedCategories', 'seedDemo', 'seedWallet', 'fixDemoOwnership', 'closeActiveRentals']
    missing = [n for n in need if n not in text]
    if missing:
        bad('开发期动作清单', '缺少 %s' % ','.join(missing))
    else:
        ok('项目说明含 5 个开发期专用动作清单')


def check_demo_doc():
    if not os.path.exists(DEMO):
        bad('演示脚本', '文件不存在')
        return
    text = read(DEMO)
    need = ['登录', '发布', '模拟支付', '租用', '笔记', '积分', '演示前准备']
    missing = [n for n in need if n not in text]
    if missing:
        bad('演示脚本', '缺少关键步骤 %s' % ','.join(missing))
    else:
        ok('演示脚本存在且覆盖关键步骤与演示前准备')


def check_mine_entries():
    text = read(MINE_JS)
    hits = [k for k in ('/pkg-user/settings/settings', '/pkg-user/wants/wants') if k in text]
    if hits:
        bad('mine 入口', '仍暴露骨架页入口 %s' % ','.join(hits))
    else:
        ok('mine 入口已撤 settings / wants')


def check_no_skeleton_jumps():
    hits = []
    for root, _dirs, files in os.walk(ROOT):
        if '_snapshots' in root:
            continue
        for f in files:
            if not f.endswith(('.js', '.wxml')):
                continue
            p = os.path.join(root, f)
            rel = os.path.relpath(p, ROOT).replace('\\', '/')
            # 骨架页自身文件里出现自己的路由不算跳转
            own = [s for s in SKELETONS if rel.startswith(s.split('/')[0] + '/' + s.split('/')[1] + '/')]
            text = read(p)
            for sk in SKELETONS:
                if sk in text and not own:
                    hits.append(rel + ' -> ' + sk)
    if hits:
        bad('骨架页跳转', ','.join(hits[:5]))
    else:
        ok('全工程无指向 4 个保留骨架页的跳转')


def check_category():
    if not os.path.exists(CATEGORY_JS):
        bad('分类页', '文件不存在')
        return
    text = read(CATEGORY_JS)
    lines = len(text.splitlines())
    if lines > 60 and 'itemSvc' in text and "action: 'list'" in text:
        ok('pkg-item/category 已实装（%d 行，调 itemSvc.list）' % lines)
    else:
        bad('分类页', '%d 行，itemSvc=%s' % (lines, 'itemSvc' in text))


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
    check_settimeout()
    check_report_pages()
    check_dev_actions()
    check_demo_doc()
    check_mine_entries()
    check_no_skeleton_jumps()
    check_category()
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
