#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
check_m6_1.py — M6-1 课程要求的数据结构 + 算法落地自检（哈希表倒排索引 + 小顶堆 Top-K）

只用 Python3 标准库。
校验：
  1. search_index.js 存在，含 Map 倒排表、2-gram 切词、交集查询
  2. itemSvc 有 hotList action；实现含手写堆函数（siftUp/siftDown/heapPush/heapPop）
  3. hotList 相关函数体内不出现 .sort(（禁止用排序冒充堆）
  4. list 的 keyword 分支调用 search_index，且有 >阈值 回退数据库正则的分支
  5. hotList / list 字段白名单无敏感字段
  6. itemSvc 无 callFunction；页面无裸 wx.cloud.callFunction；0 console.error
  7. docs/算法设计.md 存在且含关键节（复杂度 / siftDown / 2-gram / 与代码）

输出：逐条 PASS/FAIL + TOTAL 汇总；有 FAIL 退出码 1，全过退出码 0。
"""

import os
import re
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

if hasattr(sys.stdout, 'reconfigure'):
    sys.stdout.reconfigure(encoding='utf-8')

ITEM_JS = os.path.join(ROOT, 'cloudfunctions', 'itemSvc', 'index.js')
SEARCH_JS = os.path.join(ROOT, 'cloudfunctions', 'itemSvc', 'search_index.js')
DOC = os.path.join(ROOT, 'docs', '算法设计.md')

SENSITIVE = ['_openid', 'phone', 'mobile', 'verifyToken', 'creditScore', 'role', 'deleted']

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


def check_search_index():
    if not os.path.exists(SEARCH_JS):
        bad('search_index.js', '文件不存在')
        return
    text = read(SEARCH_JS)
    if 'new Map()' in text:
        ok('search_index.js 用 Map 建倒排表')
    else:
        bad('Map 倒排表', '未找到 new Map()')
    if 'slice(k, k + 2)' in text or 'slice(' in text and '+ 2' in text:
        ok('含 2-gram 切词（slice(k, k+2)）')
    else:
        bad('2-gram', '未找到相邻两字切分')
    if 'new Set(' in text and '.has(' in text and 'extraSets' in text:
        ok('查询含交集逻辑（Set 过滤）')
    else:
        bad('交集', '未找到 Set 过滤/交集逻辑')
    if 'module.exports' in text and 'buildIndex' in text and 'query' in text:
        ok('search_index.js 导出 buildIndex / query')
    else:
        bad('导出', '未找到 buildIndex / query 导出')
    if 'INDEX_LIMIT' in text and '500' in text and 'FALLBACK_THRESHOLD' in text and '1000' in text:
        ok('上限 500 / 回退阈值 1000 常量存在')
    else:
        bad('上限常量', '未找到 INDEX_LIMIT=500 / FALLBACK_THRESHOLD=1000')


def check_hotlist():
    text = read(ITEM_JS)
    if re.search(r'^\s*hotList:\s*\{', text, re.M):
        ok('itemSvc 有 hotList action')
    else:
        bad('hotList action', 'ACTIONS 里未找到 hotList')
    if "action === 'hotList'" in text and 'hotListItems' in text:
        ok('hotList 已在入口分派')
    else:
        bad('hotList 分派', '主入口未分派 hotList')
    heap_funcs = [name for name in ('siftUp', 'siftDown', 'heapPush', 'heapPop', 'topKByHotScore') if ('function ' + name) in text]
    if len(heap_funcs) >= 4 and 'siftUp' in heap_funcs and 'siftDown' in heap_funcs:
        ok('手写堆函数齐全（%s）' % ','.join(heap_funcs))
    else:
        bad('堆函数', '实际只有 %s' % ','.join(heap_funcs))


def check_no_sort():
    text = read(ITEM_JS)
    names = ['hotListItems', 'topKByHotScore', 'heapPush', 'heapPop', 'siftUp', 'siftDown', 'heapLess', 'hotScoreOf']
    hits = []
    for name in names:
        blk = block_of(text, r'(async )?function ' + name + r'\(')
        if blk and '.sort(' in blk:
            hits.append(name)
    if hits:
        bad('热榜排序', '以下函数体内出现 .sort(：%s' % ','.join(hits))
    else:
        ok('hotList 相关 %d 个函数体内无 .sort(（只用堆）' % len(names))


def check_list_keyword():
    text = read(ITEM_JS)
    blk = block_of(text, r'async function listItems\(')
    if not blk:
        bad('listItems', '函数不存在')
        return
    if 'searchIndex.buildIndex(' in blk and 'searchIndex.query(' in blk:
        ok('list 的 keyword 分支走 search_index（buildIndex + query）')
    else:
        bad('keyword 分支', '未调用 search_index 的 buildIndex / query')
    if 'FALLBACK_THRESHOLD' in blk and 'db.RegExp(' in blk:
        ok('候选超阈值时回退数据库正则（含 warn）')
    else:
        bad('回退分支', '未找到 FALLBACK_THRESHOLD + db.RegExp 回退')
    if 'console.warn' in blk:
        ok('回退时打 console.warn')
    else:
        bad('回退提示', '未找到 console.warn')


def check_whitelist():
    text = read(ITEM_JS)
    m = re.search(r'const LIST_FIELDS\s*=\s*\[(.*?)\];', text, re.S)
    fields = re.findall(r"'([^']+)'", m.group(1)) if m else []
    leaked = [s for s in SENSITIVE if s in fields]
    if leaked:
        bad('LIST_FIELDS', '含敏感字段 %s' % ','.join(leaked))
    else:
        ok('LIST_FIELDS 无敏感字段（%d 个公开字段）' % len(fields))
    blk = block_of(text, r'async function hotListItems\(') or ''
    if 'pickPublic(' in blk:
        ok('hotList 用 pickPublic 白名单裁剪')
    else:
        bad('hotList 白名单', '未用 pickPublic')
    leaked2 = [s for s in SENSITIVE if re.search(r'\bout\.' + s + r'\b', blk) or re.search(r'\bnode\.item\.' + s + r'\b', blk)]
    if leaked2:
        bad('hotList 返回字段', '疑似返回敏感字段：%s' % ','.join(leaked2))
    else:
        ok('hotList 返回不含敏感字段（只多 hotScore）')


def check_no_call_and_error():
    code = strip_comments(read(ITEM_JS))
    if 'callFunction' in code:
        bad('itemSvc callFunction', '代码内仍有 callFunction')
    else:
        ok('itemSvc 无 callFunction')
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


def check_pages_bare():
    hits = []
    for base in ('pages', 'pkg-item', 'pkg-trade', 'pkg-note', 'pkg-user'):
        root = os.path.join(ROOT, base)
        if not os.path.isdir(root):
            continue
        for cur, _dirs, files in os.walk(root):
            for f in files:
                if f.endswith('.js') and 'wx.cloud.callFunction' in read(os.path.join(cur, f)):
                    hits.append(os.path.relpath(os.path.join(cur, f), ROOT))
    if hits:
        bad('页面裸调云函数', ','.join(hits[:5]))
    else:
        ok('页面无裸 wx.cloud.callFunction')


def check_doc():
    if not os.path.exists(DOC):
        bad('算法设计.md', '文件不存在')
        return
    text = read(DOC)
    need = ['复杂度', 'siftDown', '2-gram', '与代码', '倒排索引', '小顶堆', 'O(N log K)', 'O(q·k + m)']
    lack = [k for k in need if k not in text]
    if lack:
        bad('算法设计.md', '缺少关键字 %s' % ','.join(lack))
    else:
        ok('算法设计.md 含复杂度 / siftDown / 2-gram / 与代码 等关键节')
    for fn in ('buildIndex', 'query', 'hotListItems', 'topKByHotScore', 'heapPush'):
        if fn not in text:
            bad('算法设计.md 函数名', '缺少 %s 的对应关系' % fn)
            return
    ok('算法设计.md 的函数名与代码一致')


def main():
    check_search_index()
    check_hotlist()
    check_no_sort()
    check_list_keyword()
    check_whitelist()
    check_no_call_and_error()
    check_pages_bare()
    check_doc()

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
