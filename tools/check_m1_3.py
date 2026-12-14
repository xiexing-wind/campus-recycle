#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
check_m1_3.py — M1-3 详情 + 发布 + 我的上架自检（TSK-M1-03@v1 第五节）

只用 Python3 标准库，零第三方依赖。
校验：
  1. itemSvc 的 action 与契约一致（M6-1 起 8 个，含 hotList），且不存在同义 action `mine`
  2. detail / myItems 返回字段白名单不含敏感字段
  3. create 含 title 长度 / condition 枚举 / tradeModes 枚举 / images 1~9 / 整数分 校验
  4. create 含「cloud fileID 必须含本人 openid，否则 1002」校验
  5. create 的强制字段：status='on_sale'、sellerId 取 OPENID、不读取 event.status
  6. 发布页只用 wx.cloud.uploadFile，上传路径含 selfOpenid，无裸 callFunction
  7. 详情页不含 openid / _openid（卖家脱敏）
  8. 三个页面 + my-items 路由在 app.json 中存在
  9. 全工程（.js / .html）0 个 error 级日志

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
APP_JSON = os.path.join(ROOT, 'app.json')
ITEM_SVC = os.path.join(ROOT, 'cloudfunctions', 'itemSvc', 'index.js')
PUBLISH_JS = os.path.join(ROOT, 'pkg-item', 'publish', 'publish.js')
PUBLISH_WXML = os.path.join(ROOT, 'pkg-item', 'publish', 'publish.wxml')
DETAIL_JS = os.path.join(ROOT, 'pkg-item', 'detail', 'detail.js')
DETAIL_WXML = os.path.join(ROOT, 'pkg-item', 'detail', 'detail.wxml')

SENSITIVE = ['_openid', 'openid', 'phone', 'mobile', 'verifyToken', 'creditScore', 'role']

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
    text = read(ITEM_SVC)
    got = code_actions(text)
    want = doc_actions('itemSvc')
    if got is None or want is None:
        bad('itemSvc action', '代码或契约解析失败')
        return
    if got == want:
        ok('itemSvc %d 个 action 与契约一致（%s）' % (len(want), ','.join(sorted(want))))
    else:
        bad('itemSvc action', '代码多=%s；契约多=%s' % (sorted(got - want) or '无', sorted(want - got) or '无'))
    if 'mine:' in text or "'mine'" in text:
        bad('同义 action mine', '出现了 mine，应只用 myItems')
    else:
        ok('itemSvc 不存在同义 action mine')


def parse_fields(text, name):
    m = re.search(r'const ' + name + r'\s*=\s*\[(.*?)\];', text, re.S)
    if m:
        return re.findall(r"'([^']+)'", m.group(1))
    m2 = re.search(r'const ' + name + r'\s*=\s*LIST_FIELDS\.concat\(\[(.*?)\]\)', text, re.S)
    if m2:
        base = parse_fields(text, 'LIST_FIELDS') or []
        return base + re.findall(r"'([^']+)'", m2.group(1))
    return None


def check_whitelists():
    text = read(ITEM_SVC)
    for name in ('DETAIL_FIELDS', 'MY_FIELDS'):
        fields = parse_fields(text, name)
        if not fields:
            bad(name, '未找到字段白名单')
            continue
        leaked = [f for f in fields if f in SENSITIVE]
        if leaked:
            bad(name, '含敏感字段：' + ','.join(leaked))
        else:
            ok('%s 不含敏感字段（%d 个字段）' % (name, len(fields)))


def check_create_rules():
    text = read(ITEM_SVC)
    checks = [
        ('title 长度校验', 'title.length < 2' in text and 'title.length > 40' in text),
        ('condition 枚举校验', "CONDITIONS = ['new', 'good', 'fair', 'worn']" in text),
        ('tradeModes 枚举校验', "TRADE_MODES = ['buy', 'barter', 'rent']" in text),
        ('images 张数 1~9', 'images.length < 1' in text and 'images.length > 9' in text),
        ('整数分校验', 'Number.isInteger(value)' in text and 'isInteger(' in text)
    ]
    for label, passed in checks:
        if passed:
            ok('create 含' + label)
        else:
            bad('create ' + label, '未找到对应校验代码')


def check_fileid_openid():
    text = read(ITEM_SVC)
    has_rule = "value.indexOf('/' + openid + '/') >= 0" in text
    has_1002 = 'fail(1002' in text and 'rejected' in text
    if has_rule:
        ok('create 校验 cloud fileID 路径必须含本人 openid')
    else:
        bad('create fileID openid 校验', '未找到路径含 openid 的判断')
    if has_1002:
        ok('非法图片引用返回 1002 并回传 rejected')
    else:
        bad('create 1002', '未找到 1002 + rejected')


def check_forced_fields():
    text = read(ITEM_SVC)
    if "status: 'on_sale'" in text:
        ok("create 强制写入 status='on_sale'")
    else:
        bad('create 强制 status', "未找到 status: 'on_sale'")
    if 'sellerId: openid' in text:
        ok('create 的 sellerId 只取 OPENID')
    else:
        bad('create sellerId', '未找到 sellerId: openid')
    if 'event.status' in text or 'event.deleted' in text or 'event.sellerId' in text:
        bad('create 白名单外字段', '代码读取了 event.status/deleted/sellerId')
    else:
        ok('create 不读取 event 的 status/deleted/sellerId')


def check_publish():
    js = read(PUBLISH_JS)
    # M2-2 起上传逻辑抽到 utils/upload.js，发布页只负责调用
    upload_js = read(os.path.join(ROOT, 'utils', 'upload.js'))
    if 'wx.cloud.uploadFile' in upload_js and "utils/upload" in js:
        ok('发布页经 utils/upload.js 上传（uploadFile 在 upload.js 内）')
    else:
        bad('发布页上传', '未找到 upload.js 或发布页未引用')
    if "pathPrefix + '/' + openid" in upload_js and "pathPrefix: 'items'" in js:
        ok('上传路径含 selfOpenid（items/{openid}/...）')
    else:
        bad('上传路径', 'cloudPath 未包含 selfOpenid')
    if 'wx.cloud.callFunction' in js:
        bad('发布页裸调云函数', '出现 wx.cloud.callFunction')
    else:
        ok('发布页无 wx.cloud.callFunction 裸调用')
    if 'compressImage' in upload_js and 'canIUse' in upload_js:
        ok('发布页压缩走 compressImage + canIUse 兜底')
    else:
        bad('发布页压缩', '缺少 compressImage/canIUse 兜底')


def check_detail_redaction():
    js = read(DETAIL_JS)
    wxml = read(DETAIL_WXML)
    leaked = []
    for name, text in (('detail.js', js), ('detail.wxml', wxml)):
        if '_openid' in text or 'selfOpenid' in text:
            leaked.append(name)
    if leaked:
        bad('详情页卖家脱敏', ','.join(leaked) + ' 出现 openid')
    else:
        ok('详情页不含 openid / _openid（卖家仅 shortName + greenStar）')
    if 'seller.shortName' in wxml and 'greenStar' in wxml:
        ok('详情页卖家仅展示 shortName 与 greenStar')
    else:
        bad('详情页卖家展示', '未找到 seller.shortName / greenStar')


def check_routes():
    data = json.loads(read(APP_JSON))
    routes = set(data.get('pages', []))
    for sp in data.get('subpackages', []):
        for p in sp.get('pages', []):
            routes.add(sp['root'] + '/' + p)
    need = ['pkg-item/detail/detail', 'pkg-item/publish/publish', 'pkg-user/my-items/my-items']
    missing = [r for r in need if r not in routes]
    if missing:
        bad('页面路由', 'app.json 缺少：' + ','.join(missing))
    else:
        ok('详情 / 发布 / 我的上架 三个路由均在 app.json')
    if len(routes) != 27:
        bad('27 页口径', '实际路由数 %d' % len(routes))
    else:
        ok('路由总数仍为 27（未改分包结构）')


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
    check_whitelists()
    check_create_rules()
    check_fileid_openid()
    check_forced_fields()
    check_publish()
    check_detail_redaction()
    check_routes()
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
