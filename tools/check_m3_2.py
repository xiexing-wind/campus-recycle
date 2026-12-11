#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
check_m3_2.py — M3-2 评论留言 + 跨校流转 + 翻页阅读自检（TSK-M3-02@v1）

只用 Python3 标准库。
校验：
  1. noteSvc 仍 7 个 action，comment 已实装（不再走未实装兜底）
  2. commentCount 与 comments.length 整体回写恒等（禁止只 _.inc）
  3. 笔记级限频存在（60 秒 / 5 条）
  4. detail 返回 comments（脱敏 shortName + isMine），不返回 openid
  5. list 支持 campusScope 且返回 isExternal；publish 写 campusId
  6. note-detail 用 swiper 分页，且删掉「M3-2 上线」提示语
  7. 两个页面无裸 callFunction
  8. 全工程 0 个 error 级日志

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
DETAIL_JS = os.path.join(ROOT, 'pkg-note', 'note-detail', 'note-detail.js')
DETAIL_WXML = os.path.join(ROOT, 'pkg-note', 'note-detail', 'note-detail.wxml')
SQUARE_JS = os.path.join(ROOT, 'pages', 'note-square', 'note-square.js')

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
    if "action === 'comment'" in text and 'async function commentNote' in text:
        ok('comment 已实装（分派 + commentNote）')
    else:
        bad('comment 实装', '未找到 comment 分派或 commentNote')
    if '[M3 骨架]' in text or '未实装（M3-2）' in text:
        bad('未实装兜底', 'noteSvc 仍留有「未实装」兜底')
    else:
        ok('noteSvc 无「未实装」兜底残留')


def check_comment_count():
    text = read(NOTE_SVC)
    if 'comments: comments' in text and 'commentCount: comments.length' in text:
        ok('commentCount 与 comments.length 整体回写（恒等）')
    else:
        bad('comment 恒等', '未找到 comments / commentCount 同步整体写入')
    if re.search(r'commentCount:\s*_\.inc', text):
        bad('comment 计数', '发现 commentCount 用 _.inc 自增')
    else:
        ok('comment 计数未用 _.inc（不会漂移）')
    if 'comments: []' in text and 'commentCount: 0' in text:
        ok('新建笔记初始化 comments / commentCount')
    else:
        bad('comment 初始化', '新建笔记缺少 comments/commentCount 初始化')


def check_rate_limit():
    text = read(NOTE_SVC)
    need = ['COMMENT_LIMIT', 'COMMENT_WINDOW_MS', '60 * 1000', 'recentFromMe >= COMMENT_LIMIT']
    missing = [n for n in need if n not in text]
    if missing:
        bad('限频', '缺少 %s' % ','.join(missing))
    else:
        ok('笔记级限频存在（同笔记 60 秒 ≤5 条）')
    if '评论太频繁' in text:
        ok('超限返回「评论太频繁，请稍后再试」')
    else:
        bad('限频提示', '未找到超限提示语')


def check_detail_comments():
    text = read(NOTE_SVC)
    if 'data.comments = recent.map' in text and 'shortName: shortNameOf' in text:
        ok('detail 返回 comments 且 shortName 为脱敏首字')
    else:
        bad('detail 评论', '未找到 data.comments 或 shortName 脱敏')
    if 'isMine: c.ownerId === openid' in text:
        ok('detail 评论用 isMine 标识本人（不直接给 openid）')
    else:
        bad('detail 评论脱敏', '未找到 isMine，可能直接返回 openid')
    # 返回给前端的评论对象里不得出现 ownerId / _openid
    block = text[text.find('data.comments = recent.map'):]
    block = block[:block.find('data.commentCount')] if 'data.commentCount' in block else block
    leaked = [k for k in ('ownerId:', '_openid:') if k in block]
    if leaked:
        bad('detail 评论字段', '返回对象含敏感字段 %s' % ','.join(leaked))
    else:
        ok('detail 评论对象不含 ownerId / _openid')
    if 'data.canComment' in text and "note.status === 'published'" in text:
        ok('detail 返回 canComment（仅已发布可评）')
    else:
        bad('canComment', '未找到 canComment 判定')
    if "note.status !== 'published'" in text and 'fail(2003' in text:
        ok('comment 服务端拒绝非 published 笔记（2003）')
    else:
        bad('comment 状态闸门', '未找到 published 校验或 2003')


def check_campus():
    text = read(NOTE_SVC)
    need = ['campusScope', 'where.campusId = myCampusId', 'isExternal', 'campusId: campusId',
            "if (campusScope === 'mine' && scope === 'square')"]
    missing = [n for n in need if n not in text]
    if missing:
        bad('跨校', '缺少 %s' % ','.join(missing))
    else:
        ok('list 支持 campusScope 且 publish 写 campusId、返回 isExternal')
    if 'campusScope: campusScope' in text:
        ok('list 回显 campusScope（前端可对齐筛选状态）')
    else:
        bad('campusScope 回显', '返回体缺少 campusScope')


def check_swiper():
    wxml = read(DETAIL_WXML)
    if re.search(r'<swiper\s', wxml) and '</swiper>' in wxml:
        ok('note-detail 使用 swiper 左右分页')
    else:
        bad('swiper', '未找到 swiper / swiper-item')
    if 'M3-2 上线' in wxml or '当前为滚动阅读' in wxml:
        bad('提示语', '仍保留「M3-2 上线 / 当前为滚动阅读」')
    else:
        ok('已删除「翻页动效将在 M3-2 上线」提示语')
    if 'readerPages' in wxml:
        ok('分页数据来自 readerPages（封面 + 各页）')
    else:
        bad('分页数据', '未找到 readerPages')
    js = read(DETAIL_JS)
    if 'comments' in js and 'action: \'comment\'' in js:
        ok('详情页提交走 noteSvc.comment')
    else:
        bad('详情页留言', '未找到 comment 提交调用')


def check_pages():
    hits = []
    for p in (DETAIL_JS, SQUARE_JS):
        if 'wx.cloud.callFunction' in read(p):
            hits.append(os.path.basename(p))
    if hits:
        bad('页面裸调云函数', ','.join(hits))
    else:
        ok('note-detail / note-square 无 wx.cloud.callFunction 裸调用')
    square = read(SQUARE_JS)
    if 'campusScope' in square and 'activeScope' in square:
        ok('note-square 传 campusScope（全平台 / 只看本校）')
    else:
        bad('广场筛选', '未找到 campusScope 入参')


def check_docs():
    api = read(DOC_API)
    model = read(DOC_MODEL)
    missing = []
    if 'campusScope' not in api:
        missing.append('契约 campusScope')
    if 'replyTo' not in api:
        missing.append('契约 replyTo')
    if 'campusId' not in model:
        missing.append('数据模型 campusId')
    if missing:
        bad('文档同步', '缺少 %s' % ','.join(missing))
    else:
        ok('契约与数据模型已同步 campusScope / replyTo / campusId')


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
    check_comment_count()
    check_rate_limit()
    check_detail_comments()
    check_campus()
    check_swiper()
    check_pages()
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
