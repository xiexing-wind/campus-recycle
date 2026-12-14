#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
check_m5_5.py — M5-5 内容安全本地内联自检（去掉跨云函数调用）

只用 Python3 标准库。
校验：
  1. itemSvc / noteSvc 的 index.js 代码内无 callFunction（整个文件 0 处）
  2. 两份 content_check.js 存在、导出 checkText、sha256 相同
  3. 三处 DEV_TOOLS 常量存在且取值一致（secCheck / itemSvc / noteSvc）
  4. 本地敏感词表 17 词，与 secCheck 逐词一致
  5. itemSvc / noteSvc 各带 config.json 且含 security.msgSecCheck 权限
  6. DEV_TOOLS=false 分支有 msgSecCheck 调用、异常 fail-closed（pass:false + 服务暂不可用）
  7. 写入口都经 checkText，且返回 3001 / 4002
  8. 全工程 0 个 error 级日志

输出：逐条 PASS/FAIL + TOTAL 汇总；有 FAIL 退出码 1，全过退出码 0。
"""

import hashlib
import json
import os
import re
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

if hasattr(sys.stdout, 'reconfigure'):
    sys.stdout.reconfigure(encoding='utf-8')

SEC_JS = os.path.join(ROOT, 'cloudfunctions', 'secCheck', 'index.js')
ITEM_JS = os.path.join(ROOT, 'cloudfunctions', 'itemSvc', 'index.js')
NOTE_JS = os.path.join(ROOT, 'cloudfunctions', 'noteSvc', 'index.js')
ITEM_CC = os.path.join(ROOT, 'cloudfunctions', 'itemSvc', 'content_check.js')
NOTE_CC = os.path.join(ROOT, 'cloudfunctions', 'noteSvc', 'content_check.js')
ITEM_CFG = os.path.join(ROOT, 'cloudfunctions', 'itemSvc', 'config.json')
NOTE_CFG = os.path.join(ROOT, 'cloudfunctions', 'noteSvc', 'config.json')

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


def strip_comments(text):
    text = re.sub(r'/\*.*?\*/', '', text, flags=re.S)
    lines = []
    for line in text.splitlines():
        if line.strip().startswith('//'):
            continue
        cut = line.find('//')
        lines.append(line[:cut] if cut >= 0 else line)
    return '\n'.join(lines)


def block_of(text, header_regex):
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


def dev_tools_value(path):
    m = re.search(r'const DEV_TOOLS = (true|false);', read(path))
    return m.group(1) if m else None


def words_of(text):
    m = re.search(r'const SENSITIVE_WORDS = \[(.*?)\];', text, re.S)
    if not m:
        return []
    return re.findall(r"'([^']+)'", m.group(1))


def check_no_nesting():
    for name, path in (('itemSvc', ITEM_JS), ('noteSvc', NOTE_JS)):
        code = strip_comments(read(path))
        if 'callFunction' in code:
            bad(name + ' 嵌套调用', '代码内仍有 callFunction')
        else:
            ok(name + ' 代码内无 callFunction（内容检测已本地内联）')
        if "require('./content_check')" in code and 'checkText(' in code:
            ok(name + ' 已 require(\'./content_check\') 并调用 checkText')
        else:
            bad(name + ' 本地检测', '未找到 require(\'./content_check\') 或 checkText(')


def check_copies():
    if not os.path.exists(ITEM_CC) or not os.path.exists(NOTE_CC):
        bad('content_check.js', '两份副本缺文件')
        return
    h1 = hashlib.sha256(open(ITEM_CC, 'rb').read()).hexdigest()
    h2 = hashlib.sha256(open(NOTE_CC, 'rb').read()).hexdigest()
    if h1 == h2:
        ok('两份 content_check.js 逐字一致（sha256：%s…）' % h1[:12])
    else:
        bad('副本一致性', '两文件 hash 不同（必须逐字一致）')
    text = read(ITEM_CC)
    if re.search(r'module\.exports\s*=\s*\{\s*checkText:\s*checkText\s*\}', text):
        ok('content_check.js 导出 checkText')
    else:
        bad('导出', '未找到 module.exports = { checkText: checkText }')


def check_switch():
    a = dev_tools_value(SEC_JS)
    b = dev_tools_value(ITEM_CC)
    c = dev_tools_value(NOTE_CC)
    if a and b and c:
        ok('三处 DEV_TOOLS 常量存在（secCheck=%s / itemSvc=%s / noteSvc=%s）' % (a, b, c))
        if a == b == c:
            ok('三处 DEV_TOOLS 取值一致')
        else:
            bad('三处开关不一致', 'secCheck=%s itemSvc=%s noteSvc=%s（上架前必须一起改 false）' % (a, b, c))
    else:
        bad('DEV_TOOLS 常量', '缺少：secCheck=%s itemSvc=%s noteSvc=%s' % (a, b, c))


def check_words():
    base = words_of(read(SEC_JS))
    cc = words_of(read(ITEM_CC))
    if len(base) == 17:
        ok('secCheck 词表 17 词')
    else:
        bad('词表基准', 'secCheck 词表 %d 词（期望 17）' % len(base))
    if cc == base:
        ok('content_check.js 本地词表与 secCheck 逐词一致（17 词）')
    else:
        bad('本地词表', '%d 词，与 secCheck 不一致' % len(cc))


def check_configs():
    for name, path in (('itemSvc', ITEM_CFG), ('noteSvc', NOTE_CFG)):
        if not os.path.exists(path):
            bad(name + ' config.json', '文件不存在')
            continue
        try:
            data = json.loads(read(path))
        except Exception as exc:
            bad(name + ' config.json', 'JSON 解析失败：%s' % exc)
            continue
        perms = ((data.get('permissions') or {}).get('openapi') or [])
        if 'security.msgSecCheck' in perms:
            ok(name + '/config.json 已声明 security.msgSecCheck 云调用权限')
        else:
            bad(name + ' config.json', 'openapi 列表缺少 security.msgSecCheck')


def check_false_branch():
    text = read(ITEM_CC)
    if 'cloud.openapi.security.msgSecCheck' in text and re.search(r'version:\s*2', text):
        ok('DEV_TOOLS=false 分支含 msgSecCheck 调用（version: 2）')
    else:
        bad('真检测分支', '未找到 cloud.openapi.security.msgSecCheck 或 version: 2')
    # 异常分支必须 fail-closed（文件里有两个 try/catch：取 openid 的、调接口的；后者必须返回 pass:false）
    catch_blocks = []
    for m in re.finditer(r'\}\s*catch\s*\(err\)\s*\{', text):
        i = text.find('{', m.end() - 1)
        depth = 0
        for j in range(i, len(text)):
            if text[j] == '{':
                depth += 1
            elif text[j] == '}':
                depth -= 1
                if depth == 0:
                    catch_blocks.append(text[i:j + 1])
                    break
    if any('pass: false' in b and '服务暂不可用' in b for b in catch_blocks):
        ok('接口异常/超时 fail-closed（返回 pass:false + 服务暂不可用）')
    else:
        bad('异常分支', 'catch 内未返回 pass:false + 服务暂不可用')
    if 'throw ' not in strip_comments(text):
        ok('checkText 不抛错（永不外抛）')
    else:
        bad('throw', 'content_check.js 代码内出现 throw')


def check_entries():
    note = read(NOTE_JS)
    item = read(ITEM_JS)
    if block_of(note, r"if \(action === 'publish'\)") and 'runSecCheck(' in block_of(note, r"if \(action === 'publish'\)"):
        ok('noteSvc.publish 经 runSecCheck 调 checkText')
    else:
        bad('noteSvc.publish', '未调 runSecCheck')
    if 'runSecCheck(' in (block_of(note, r'async function commentNote\(') or ''):
        ok('noteSvc.comment 经 runSecCheck 调 checkText')
    else:
        bad('noteSvc.comment', '未调 runSecCheck')
    if 'runContentCheck(' in (block_of(item, r'async function createItem\(') or ''):
        ok('itemSvc.create 经 runContentCheck 调 checkText')
    else:
        bad('itemSvc.create', '未调 runContentCheck')
    if 'async function updateItem(' in item:
        if 'runContentCheck(' in (block_of(item, r'async function updateItem\(') or ''):
            ok('itemSvc.update 已实装且调 checkText')
        else:
            bad('itemSvc.update', '已实装但未调 runContentCheck')
    else:
        ok('itemSvc.update 仍为骨架（未实装；代码内注明实装时必须复用 runContentCheck）')

    # 两个 helper 都要有 3001 / 4002 分支
    for name, text, fn in (('noteSvc', note, r'async function runSecCheck\('), ('itemSvc', item, r'async function runContentCheck\(')):
        blk = block_of(text, fn) or ''
        if 'code: 3001' in blk and 'code: 4002' in blk:
            ok(name + ' 检测 helper 含 3001（命中）/ 4002（不可用）分支')
        else:
            bad(name + ' 错误分支', '缺少 3001 或 4002')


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
    check_no_nesting()
    check_copies()
    check_switch()
    check_words()
    check_configs()
    check_false_branch()
    check_entries()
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
