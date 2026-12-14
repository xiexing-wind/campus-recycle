#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
check_m3_1.py — M3-1 校园笔记闭环自检（TSK-M3-01@v1）

只用 Python3 标准库。
校验：
  1. noteSvc 仍 7 个 action，且 comment 已实装（M3-2 起同步期待）
  2. note_pages / note_relays 未成为集合（内嵌数组）
  3. likeUsers 与 likeCount 恒等（不能只 inc）
  4. relay 校验含 completed 订单买家 + items.relayCount +1
  5. publish 调用 secCheck 且有 3001 分支
  6. publish 入参校验齐全（物品名/正文/图片张数/可见范围）
  7. 5 个笔记相关页面无裸 callFunction
  8. utils/upload.js 被 note-edit 引用
  9. 全工程 0 个 error 级日志

输出：逐条 PASS/FAIL + TOTAL 汇总；有 FAIL 退出码 1，全过退出码 0。
"""

import os
import re
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

if hasattr(sys.stdout, 'reconfigure'):
    sys.stdout.reconfigure(encoding='utf-8')

DOC_API = os.path.join(ROOT, 'docs', '云函数契约.md')
DOC_MODEL = os.path.join(ROOT, 'docs', '数据模型.md')
NOTE_SVC = os.path.join(ROOT, 'cloudfunctions', 'noteSvc', 'index.js')
INIT_DB = os.path.join(ROOT, 'cloudfunctions', 'initDb', 'index.js')
NOTE_EDIT = os.path.join(ROOT, 'pkg-note', 'note-edit', 'note-edit.js')
PAGES = [
    os.path.join(ROOT, 'pages', 'note-square', 'note-square.js'),
    os.path.join(ROOT, 'pkg-note', 'note-detail', 'note-detail.js'),
    NOTE_EDIT,
    os.path.join(ROOT, 'pkg-note', 'relay', 'relay.js'),
    os.path.join(ROOT, 'pkg-user', 'my-notes', 'my-notes.js')
]

EXPECTED_ACTIONS = {'save', 'publish', 'detail', 'list', 'like', 'comment', 'relay'}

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
    text = read(NOTE_SVC)
    got = code_actions(text)
    if got != EXPECTED_ACTIONS:
        bad('noteSvc action', '实际 %s' % sorted(got or []))
        return
    ok('noteSvc 仍 7 个 action（%s）' % ','.join(sorted(got)))
    if "action === 'comment'" in text:
        ok('comment 已实装（M3-2 同步：本步起不再要求保持桩）')
    else:
        bad('comment 实装', 'M3-2 起 comment 应已实装')


def check_no_embedded_collections():
    model = read(DOC_MODEL)
    headings = re.findall(r'^## 2\.\d+\s+([A-Za-z_]+)（', model, re.M)
    bad_names = [n for n in ('note_pages', 'note_relays') if n in headings]
    if bad_names:
        bad('内嵌非集合', '数据模型把 %s 当成了集合' % ','.join(bad_names))
    else:
        ok('note_pages / note_relays 未成为集合（内嵌数组）')
    init = read(INIT_DB)
    if "'note_pages'" in init or "'note_relays'" in init:
        bad('initDb 集合清单', '出现 note_pages / note_relays')
    else:
        ok('initDb 集合清单不含 note_pages / note_relays')


def check_like():
    text = read(NOTE_SVC)
    if 'likeUsers: users' in text and 'likeCount: users.length' in text:
        ok('like 同时写 likeUsers 与 likeCount（恒等）')
    else:
        bad('like 幂等', '未找到 likeUsers 与 likeCount 同步写入')
    if 'likeUsers: []' in text and 'likeCount: 0' in text:
        ok('新建笔记初始化 likeUsers / likeCount')
    else:
        bad('like 初始化', '新建笔记缺少 likeUsers/likeCount 初始化')


def check_relay():
    text = read(NOTE_SVC)
    if "status: 'completed'" in text and 'buyerId: openid' in text:
        ok('relay 校验含 completed 订单 + buyerId 判断')
    else:
        bad('relay 校验', '未找到 completed / buyerId 校验')
    if 'relayCount: _.inc(1)' in text:
        ok('relay 给 items.relayCount +1')
    else:
        bad('relay 徽章', '未找到 items.relayCount 自增')
    if "type: 'relay'" in text and 'relayUsers.push' in text:
        ok('relay 追加 pages(type=relay) 与 relayUsers')
    else:
        bad('relay 长卷', '未找到 relay 页/relayUsers 追加')


def check_publish():
    text = read(NOTE_SVC)
    # M5-5 同步：publish 不再 callFunction 调 secCheck，改为本地 require('./content_check').checkText
    has_call = "require('./content_check')" in text and 'checkText(' in text
    has_3001 = 'fail(3001' in text or 'code: 3001' in text
    if has_call and has_3001:
        ok('publish 走本地内容安全且有 3001 分支')
    else:
        bad('publish 内容安全', '未找到本地 checkText 或 3001')
    checks = [
        ('物品名长度', 'itemName.length > 40' in text),
        ('正文长度', 'text.length > MAX_TEXT' in text),
        ('可见范围枚举', "VISIBILITIES.indexOf(visibility) < 0" in text),
        ('图片张数', 'images.length > 9' in text)
    ]
    for label, passed in checks:
        if passed:
            ok('publish 含' + label + '校验')
        else:
            bad('publish ' + label, '未找到对应校验')


def check_pages():
    hits = []
    for p in PAGES:
        if 'wx.cloud.callFunction' in read(p):
            hits.append(os.path.basename(p))
    if hits:
        bad('页面裸调云函数', ','.join(hits))
    else:
        ok('5 个笔记页面无 wx.cloud.callFunction 裸调用')


def check_upload():
    if 'utils/upload' in read(NOTE_EDIT):
        ok('note-edit 引用 utils/upload.js')
    else:
        bad('upload 复用', 'note-edit 未引用 utils/upload')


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
    check_no_embedded_collections()
    check_like()
    check_relay()
    check_publish()
    check_pages()
    check_upload()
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
