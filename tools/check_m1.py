#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
check_m1.py — M1-1 登录链路自检（TSK-M1-01@v1 第五节）

只用 Python3 标准库，零第三方依赖。
校验：
  1. 4 个云函数的 action 齐全（initDb / userLogin / profile / authCampus）
  2. profile 的 update 白名单恰好 {nickName, avatarUrl}，且不含任何敏感字段
  3. pages/mine 与 pkg-user/auth 无 wx.cloud.callFunction 裸调用
  4. 全工程（.js / .html）0 个 error 级日志
  5. 18 集合在 数据模型.md / 安全规则.json / 权限操作单.md 三处一一对应
  6. users 在安全规则.json 中为 T4

输出：逐条 PASS/FAIL + TOTAL 汇总；有 FAIL 退出码 1，全过退出码 0。
"""

import json
import os
import re
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

if hasattr(sys.stdout, 'reconfigure'):
    sys.stdout.reconfigure(encoding='utf-8')

DOC_MODEL = os.path.join(ROOT, 'docs', '数据模型.md')
DOC_RULES_JSON = os.path.join(ROOT, 'docs', '安全规则.json')
DOC_PERM = os.path.join(ROOT, 'docs', 'M1-数据库权限操作单.md')
CF_DIR = os.path.join(ROOT, 'cloudfunctions')
PAGE_DIRS = [os.path.join(ROOT, 'pages', 'mine'), os.path.join(ROOT, 'pkg-user', 'auth')]

EXPECTED_ACTIONS = {
    # M1-2 起 initDb 新增 seedCategories / seedDemo；M1-4 加 seedWallet（开发期造数，M2 移除）
    'initDb': {'init', 'ping', 'seedCategories', 'seedDemo', 'seedWallet', 'fixDemoOwnership', 'closeActiveRentals'},
    'userLogin': {'login'},
    'profile': {'get', 'update'},
    'authCampus': {'submit', 'getStatus'}
}
SENSITIVE = [
    'creditScore', 'status', 'role', 'greenStar', 'campusVerified', 'verifyType',
    'verifyToken', 'userType', 'realNameVerified', '_openid', 'verifyStatus', 'level'
]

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


def parse_actions(path):
    text = read(path)
    start = text.find('const ACTIONS = {')
    if start < 0:
        return None
    end = text.find('\n};', start)
    if end < 0:
        return None
    return set(re.findall(r'^  ([A-Za-z_][A-Za-z0-9_]*):\s*\{', text[start:end], re.M))


def check_functions():
    for fn, expected in sorted(EXPECTED_ACTIONS.items()):
        path = os.path.join(CF_DIR, fn, 'index.js')
        if not os.path.exists(path):
            bad('云函数 ' + fn, 'index.js 缺失')
            continue
        actual = parse_actions(path)
        if actual is None:
            bad('云函数 ' + fn, '未找到 ACTIONS 表')
            continue
        if actual == expected:
            ok('云函数 %s action 齐全（%s）' % (fn, ','.join(sorted(expected))))
        else:
            bad('云函数 ' + fn, 'action 不一致；缺少=%s；多出=%s' % (
                sorted(expected - actual) or '无', sorted(actual - expected) or '无'))

    # initDb 不得出现删库/清空痕迹
    init_path = os.path.join(CF_DIR, 'initDb', 'index.js')
    if os.path.exists(init_path):
        text = read(init_path)
        # 只匹配真实代码调用，不误伤注释里的「严禁 DROP」说明
        danger = [w for w in ['dropDatabase(', '.remove(', 'clearCollection('] if w in text]
        if danger:
            bad('initDb 安全性', '出现危险操作：' + ','.join(danger))
        else:
            ok('initDb 未出现删库/清空操作')


def check_profile_whitelist():
    path = os.path.join(CF_DIR, 'profile', 'index.js')
    if not os.path.exists(path):
        bad('profile 白名单', 'index.js 缺失')
        return
    text = read(path)
    m = re.search(r'const UPDATE_WHITELIST\s*=\s*\[(.*?)\];', text, re.S)
    if not m:
        bad('profile 白名单', '未找到 UPDATE_WHITELIST')
        return
    fields = re.findall(r"'([^']+)'", m.group(1))
    if set(fields) == {'nickName', 'avatarUrl'} and len(fields) == 2:
        ok('profile 白名单恰好 {nickName, avatarUrl}')
    else:
        bad('profile 白名单', '实际为 ' + ','.join(fields))

    m2 = re.search(r'const SENSITIVE_FIELDS\s*=\s*\[(.*?)\];', text, re.S)
    if not m2:
        bad('profile 敏感字段表', '未找到 SENSITIVE_FIELDS')
        return
    declared = re.findall(r"'([^']+)'", m2.group(1))
    missing = [f for f in SENSITIVE if f not in declared]
    if missing:
        bad('profile 敏感字段表', '缺少：' + ','.join(missing))
    else:
        ok('profile 敏感字段表覆盖 %d 个禁止字段' % len(SENSITIVE))
    leaked = [f for f in fields if f in SENSITIVE]
    if leaked:
        bad('profile 白名单越权', '白名单含敏感字段：' + ','.join(leaked))
    else:
        ok('profile 白名单不含敏感字段')


def check_pages():
    hits = []
    for d in PAGE_DIRS:
        for root, _dirs, files in os.walk(d):
            for f in files:
                if f.endswith(('.js', '.wxml', '.json', '.wxss')):
                    p = os.path.join(root, f)
                    if 'wx.cloud.callFunction' in read(p):
                        hits.append(os.path.relpath(p, ROOT))
    if hits:
        bad('页面裸调云函数', ','.join(hits))
    else:
        ok('pages/mine 与 pkg-user/auth 无 wx.cloud.callFunction 裸调用')


def check_no_error_log():
    hits = []
    for root, dirs, files in os.walk(ROOT):
        if '_snapshots' in root:
            continue
        for f in files:
            if f.endswith(('.js', '.html')):
                p = os.path.join(root, f)
                if 'console.error' in read(p):
                    hits.append(os.path.relpath(p, ROOT))
    if hits:
        bad('全工程 error 级日志', ','.join(hits[:5]))
    else:
        ok('全工程 .js/.html 中 0 个 error 级日志')


def collections_from_model():
    text = read(DOC_MODEL)
    return set(re.findall(r'^## 2\.\d+\s+([A-Za-z_]+)（', text, re.M))


def collections_from_rules():
    data = json.loads(read(DOC_RULES_JSON))
    return set(data['rules'].keys())


def collections_from_perm():
    text = read(DOC_PERM)
    names = set()
    for line in text.splitlines():
        m = re.match(r'^\|\s*\d+\s*\|\s*`([a-z_]+)`\s*\|', line)
        if m:
            names.add(m.group(1))
    return names


def check_collections():
    if not os.path.exists(DOC_PERM):
        bad('权限操作单', '文件不存在')
        return
    a = collections_from_model()
    b = collections_from_rules()
    c = collections_from_perm()
    counts = '模型=%d 规则=%d 操作单=%d' % (len(a), len(b), len(c))
    if not (len(a) == len(b) == len(c) == 18):
        bad('18 集合三处对应', '数量不符：' + counts)
    if a == b == c:
        ok('18 集合在数据模型 / 安全规则 / 权限操作单三处一一对应（%s）' % counts)
    else:
        bad('18 集合三处对应', '差异：模型-规则=%s；模型-操作单=%s；规则-操作单=%s' % (
            sorted(a - b) or '无', sorted(a - c) or '无', sorted(b - c) or '无'))


def check_users_t4():
    data = json.loads(read(DOC_RULES_JSON))
    users = data['rules'].get('users')
    if not users:
        bad('users 安全规则', '规则中缺少 users')
        return
    if users.get('template') == 'T4' and users.get('read') is False and users.get('write') is False:
        ok('users 安全规则为 T4（read=false / write=false）')
    else:
        bad('users 安全规则', '实际 template=%s read=%s write=%s' % (
            users.get('template'), users.get('read'), users.get('write')))


def main():
    check_functions()
    check_profile_whitelist()
    check_pages()
    check_no_error_log()
    check_collections()
    check_users_t4()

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
