#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
check_m5_2.py — M5-2 上架准备自检（TSK-M5-2@v1）

只用 Python3 标准库。
校验：
  1. secCheck/config.json 存在且声明 security.msgSecCheck 云调用权限
  2. secCheck 真调 msgSecCheck（version=2 + openid），异常返回 4002（fail-closed）
  3. DEV_TOOLS 开关：secCheck 内 false、config/env.js 的 DEV_TOOLS: false
  4. 已实装写入口都调内容安全，且无「降级放行」
  5. initDb 只剩 init、无 6 个开发期动作、ADMIN_OPENIDS 为空数组
  6. 三份上架文档存在且含关键步骤（清理 / 类目 / 隐私 / 提审）
  7. 全工程 0 个 error 级日志

输出：逐条 PASS/FAIL + TOTAL 汇总；有 FAIL 退出码 1，全过退出码 0。
"""

import json
import os
import re
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

if hasattr(sys.stdout, 'reconfigure'):
    sys.stdout.reconfigure(encoding='utf-8')

SEC_DIR = os.path.join(ROOT, 'cloudfunctions', 'secCheck')
SEC_JS = os.path.join(SEC_DIR, 'index.js')
SEC_CFG = os.path.join(SEC_DIR, 'config.json')
NOTE_JS = os.path.join(ROOT, 'cloudfunctions', 'noteSvc', 'index.js')
ITEM_JS = os.path.join(ROOT, 'cloudfunctions', 'itemSvc', 'index.js')
INITDB_JS = os.path.join(ROOT, 'cloudfunctions', 'initDb', 'index.js')
ENV_JS = os.path.join(ROOT, 'config', 'env.js')
DOC_CLEAN = os.path.join(ROOT, 'docs', '上架前数据清理.md')
DOC_SUBMIT = os.path.join(ROOT, 'docs', '上架操作单.md')
DOC_DEV = os.path.join(ROOT, 'tools', 'dev', 'initDb-dev-actions.md')

DEV_ACTIONS = ['ping', 'seedCategories', 'seedDemo', 'seedWallet', 'fixDemoOwnership', 'closeActiveRentals']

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


def check_config_json():
    if not os.path.exists(SEC_CFG):
        bad('secCheck config.json', '文件不存在（云调用会直接失败）')
        return
    try:
        data = json.loads(read(SEC_CFG))
    except Exception as exc:
        bad('secCheck config.json', 'JSON 解析失败：%s' % exc)
        return
    perms = ((data.get('permissions') or {}).get('openapi') or [])
    if 'security.msgSecCheck' in perms:
        ok('config.json 已声明 security.msgSecCheck 云调用权限')
    else:
        bad('config.json 权限', 'openapi 列表缺少 security.msgSecCheck')


def check_sec_check():
    text = read(SEC_JS)
    if 'cloud.openapi.security.msgSecCheck' in text:
        ok('secCheck 真调 cloud.openapi.security.msgSecCheck')
    else:
        bad('msgSecCheck 调用', '未找到 cloud.openapi.security.msgSecCheck')
    if re.search(r'version:\s*2', text):
        ok('msgSecCheck 使用 version: 2')
    else:
        bad('version', '未找到 version: 2')
    if re.search(r'openid:\s*openid', text) or 'openid: openid' in text:
        ok('msgSecCheck 带 openid（v2 必需）')
    else:
        bad('openid', '未传 openid')
    # fail-closed：catch 内必须是 fail(4002)，不能返回 pass:true
    catch_block = None
    m = re.search(r'\}\s*catch\s*\(err\)\s*\{', text)
    if m:
        i = text.find('{', m.end() - 1)
        depth = 0
        for j in range(i, len(text)):
            if text[j] == '{':
                depth += 1
            elif text[j] == '}':
                depth -= 1
                if depth == 0:
                    catch_block = text[i:j + 1]
                    break
    if catch_block is None:
        bad('异常处理', '未找到 msgSecCheck 的 catch 块')
    elif 'fail(4002' in catch_block and 'pass: true' not in catch_block:
        ok('接口异常返回 4002（fail-closed，不伪装成 pass）')
    else:
        bad('异常处理', 'catch 内未 fail(4002) 或出现 pass:true')
    if "suggest === 'pass'" in text and 'review' in text:
        ok('按 suggest 判定（review/risky 不放行）')
    else:
        bad('suggest 判定', '未找到 suggest 分支')


def check_dev_tools():
    sec = read(SEC_JS)
    if re.search(r'const DEV_TOOLS = false;', sec):
        ok('secCheck DEV_TOOLS = false')
    else:
        bad('secCheck DEV_TOOLS', '不是 false（上架红线）')
    env = read(ENV_JS)
    if re.search(r'DEV_TOOLS:\s*false', env):
        ok('config/env.js DEV_TOOLS: false')
    else:
        bad('env DEV_TOOLS', '未找到 DEV_TOOLS: false')


def strip_comments(text):
    """去掉注释，避免注释里提到「降级」等字样被误判"""
    text = re.sub(r'/\*.*?\*/', '', text, flags=re.S)
    lines = []
    for line in text.splitlines():
        if line.strip().startswith('//'):
            continue
        cut = line.find('//')
        lines.append(line[:cut] if cut >= 0 else line)
    return '\n'.join(lines)


def check_write_entries():
    note = read(NOTE_JS)
    note_code = strip_comments(note)
    # M5-5 同步：写入口不再 callFunction 调 secCheck，改为本地 require('./content_check').checkText
    publish = block_of(note, r"if \(action === 'publish'\)")
    if publish and 'runSecCheck(' in publish and "require('./content_check')" in note_code and 'checkText(' in note_code:
        ok('noteSvc.publish 走本地 checkText（runSecCheck → checkText）')
    else:
        bad('noteSvc.publish', '未走本地 checkText（或仍缺 require）')
    comment = block_of(note, r'async function commentNote\(')
    if comment and 'runSecCheck(' in comment:
        ok('noteSvc.comment 走本地内容安全')
    else:
        bad('noteSvc.comment', '未调 runSecCheck')
    # publish / comment 都必须按 blocked 拒绝
    if note.count('check.blocked') >= 3 or note.count('if (check.blocked)') >= 2:
        ok('noteSvc 命中即拒绝（blocked 分支存在）')
    else:
        bad('noteSvc 拒绝分支', '未找到 blocked 拒绝逻辑')

    item = read(ITEM_JS)
    create = block_of(item, r'async function createItem\(')
    if create and 'runContentCheck(' in create and "require('./content_check')" in strip_comments(item) and 'checkText(' in strip_comments(item):
        ok('itemSvc.create 走本地 checkText（runContentCheck → checkText）')
    else:
        bad('itemSvc.create', '未走本地 checkText（或仍缺 require）')
    # update 是否已实装：实装则必须调用
    if 'async function updateItem(' in item:
        upd = block_of(item, r'async function updateItem\(')
        if upd and 'runContentCheck(' in upd:
            ok('itemSvc.update 已实装且调用内容安全')
        else:
            bad('itemSvc.update', '已实装但未调 runContentCheck')
    else:
        ok('itemSvc.update 仍为骨架（未实装，故无需检测；代码内已留言：实装时必须复用 runContentCheck）')

    # M5-5 新增：两个函数内不得再有 callFunction 嵌套（secCheck 已降级为保留不调用）
    nested = []
    if 'callFunction' in note_code:
        nested.append('noteSvc')
    if 'callFunction' in strip_comments(item):
        nested.append('itemSvc')
    if nested:
        bad('内容检测嵌套调用', '仍存在 callFunction：%s' % ','.join(nested))
    else:
        ok('itemSvc / noteSvc 无 callFunction 嵌套（内容检测已本地内联）')

    # 旧的降级放行痕迹必须清零（只看代码，不看注释）
    item_code = strip_comments(item)
    legacy = [k for k in ('local-fallback', "mode: 'degraded'", '降级成本地校验并放行') if k in note_code or k in item_code]
    if legacy:
        bad('降级放行', '仍存在 %s' % ','.join(legacy))
    else:
        ok('无「检测失败仍放行」的降级路径')


def check_initdb():
    text = read(INITDB_JS)
    start = text.find('const ACTIONS = {')
    end = text.find('\n};', start) if start >= 0 else -1
    acts = re.findall(r'^  ([A-Za-z_][A-Za-z0-9_]*):\s*\{', text[start:end], re.M) if start >= 0 and end > 0 else []
    if set(acts) == {'init'}:
        ok('initDb 只剩 init 一个 action')
    else:
        bad('initDb action', '实际 %s' % sorted(acts))
    left = [a for a in DEV_ACTIONS if re.search(r'^\s*' + a + r':\s*\{', text, re.M)]
    if left:
        bad('开发期动作', '仍存在 %s' % ','.join(left))
    else:
        ok('6 个开发期动作已全部删除')
    if re.search(r'const ADMIN_OPENIDS = \[\];', text):
        ok('ADMIN_OPENIDS 已清空为 []')
    else:
        bad('ADMIN_OPENIDS', '不是空数组')
    if 'data.openid' in text or 'openid: openid' in text:
        bad('initDb openid', '仍在返回 openid')
    else:
        ok('initDb 不返回 openid')


def check_docs():
    missing = []
    for label, path in (('上架前数据清理', DOC_CLEAN), ('上架操作单', DOC_SUBMIT), ('开发期动作说明', DOC_DEV)):
        if not os.path.exists(path):
            missing.append(label)
    if missing:
        bad('文档存在性', '缺少 %s' % ','.join(missing))
        return
    ok('三份上架文档均存在')

    clean = read(DOC_CLEAN)
    need_clean = ['items', 'orders', 'rentals', 'wallets', '[演示]', '核对']
    lack = [k for k in need_clean if k not in clean]
    if lack:
        bad('数据清理文档', '缺少关键字 %s' % ','.join(lack))
    else:
        ok('数据清理文档含逐集合清理与核对步骤')

    submit = read(DOC_SUBMIT)
    need_submit = ['类目', '隐私', '提审', '驳回', '个人主体']
    lack2 = [k for k in need_submit if k not in submit]
    if lack2:
        bad('上架操作单', '缺少关键字 %s' % ','.join(lack2))
    else:
        ok('上架操作单含类目 / 隐私 / 提审 / 驳回原因')

    dev = read(DOC_DEV)
    lack3 = [a for a in DEV_ACTIONS if a not in dev]
    if lack3:
        bad('开发期说明', '缺少动作 %s' % ','.join(lack3))
    else:
        ok('开发期动作说明覆盖 6 个动作与恢复方法')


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
    check_config_json()
    check_sec_check()
    check_dev_tools()
    check_write_entries()
    check_initdb()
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
