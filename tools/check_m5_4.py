#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
check_m5_4.py — M5-4 消除成交/结算嵌套云调用超时（本地内联加分）自检

只用 Python3 标准库。
校验：
  1. orderSvc / rentalSvc 的 index.js 代码内不再出现 callFunction（本地内联）
  2. 两个 credit_reward.js 存在、导出 grantRewards、内容 hash 一致
  3. 幂等：确定性短 _id（cr_ / pt_ + md5 截 16）写前查重
  4. 错误隔离：每个写操作 try/catch + console.warn、整体 Promise.allSettled、代码内无 throw 外传
  5. 积分流水字段与 dailyTask.status / claim 兼容（type:'earn' + reason/taskType + refId=<refId>_<taskType>）
  6. 分值常量写死 2 / 1 / 20 / 15
  7. 全工程 0 个 error 级日志

输出：逐条 PASS/FAIL + TOTAL 汇总；有 FAIL 退出码 1，全过退出码 0。
"""

import hashlib
import os
import re
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

if hasattr(sys.stdout, 'reconfigure'):
    sys.stdout.reconfigure(encoding='utf-8')

ORDER_JS = os.path.join(ROOT, 'cloudfunctions', 'orderSvc', 'index.js')
RENTAL_JS = os.path.join(ROOT, 'cloudfunctions', 'rentalSvc', 'index.js')
ORDER_REWARD = os.path.join(ROOT, 'cloudfunctions', 'orderSvc', 'credit_reward.js')
RENTAL_REWARD = os.path.join(ROOT, 'cloudfunctions', 'rentalSvc', 'credit_reward.js')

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


def check_no_nesting():
    for name, path in (('orderSvc', ORDER_JS), ('rentalSvc', RENTAL_JS)):
        code = strip_comments(read(path))
        if 'callFunction' in code:
            bad(name + ' 嵌套调用', '代码内仍有 callFunction')
        else:
            ok(name + ' index.js 代码内无 callFunction（不再嵌套）')
        if "require('./credit_reward')" in code and 'grantRewards(' in code:
            ok(name + ' 已引入并本地调用 grantRewards')
        else:
            bad(name + ' 本地调用', '未找到 require(\'./credit_reward\') 或 grantRewards(')


def check_copies():
    if not os.path.exists(ORDER_REWARD) or not os.path.exists(RENTAL_REWARD):
        bad('credit_reward.js', '两份副本缺文件')
        return
    h1 = hashlib.sha256(open(ORDER_REWARD, 'rb').read()).hexdigest()
    h2 = hashlib.sha256(open(RENTAL_REWARD, 'rb').read()).hexdigest()
    if h1 == h2:
        ok('两份 credit_reward.js 逐字一致（sha256 相同：%s…）' % h1[:12])
    else:
        bad('副本一致性', '两文件 hash 不同（必须逐字一致）')
    text = read(ORDER_REWARD)
    if 'module.exports' in text and 'grantRewards' in text and re.search(r'grantRewards:\s*grantRewards', text):
        ok('credit_reward.js 导出 grantRewards')
    else:
        bad('导出', '未找到 grantRewards 导出')


def check_idempotent():
    text = read(ORDER_REWARD)
    if "shortId('cr_'" in text and "shortId('pt_'" in text:
        ok('确定性短 _id：cr_ / pt_ 前缀存在')
    else:
        bad('确定性 _id', "未找到 shortId('cr_') / shortId('pt_')")
    if 'slice(0, 16)' in text and 'md5' in text:
        ok('_id 用 md5 截 16 位（前缀 3 + 16 = 19 ≤ 22）')
    else:
        bad('_id 长度', '未找到 md5 截断')
    if "docExists('credit_records'" in text and "docExists('points_records'" in text:
        ok('写前 doc(id).get() 查重（credit_records / points_records）')
    else:
        bad('查重', '未在写前调用 docExists')
    if 'recordId' in text and '.doc(recordId).set(' in text:
        ok('用确定性文档 ID 写入（.doc(recordId).set）')
    else:
        bad('写入方式', '未用确定性文档 ID 写入')


def check_isolation():
    code = strip_comments(read(ORDER_REWARD))
    if 'Promise.allSettled' in code:
        ok('整体 Promise.allSettled 并行且全部结算')
    else:
        bad('并行', '未找到 Promise.allSettled')
    if 'try {' in code and 'catch (err)' in code and code.count('console.warn') >= 3:
        ok('写操作独立 try/catch，失败只 console.warn')
    else:
        bad('错误隔离', 'try/catch 或 console.warn 不足')
    if 'throw ' in code:
        bad('throw 外传', '代码内出现 throw（必须吞掉不抛出）')
    else:
        ok('无 throw 外传（永不抛出）')


def check_points_compat():
    text = read(ORDER_REWARD)
    need = ["type: 'earn'", 'reason: taskType', 'taskType: taskType', "refId: refId + '_' + taskType"]
    missing = [n for n in need if n not in text]
    if missing:
        bad('积分流水兼容 dailyTask', '缺少 %s' % ','.join(missing))
    else:
        ok('points_records 字段与 dailyTask.status / claim 兼容（earn + reason/taskType + refId=<id>_<taskType>）')
    if '_.inc(rule.pointDelta)' in text:
        ok('钱包积分用 _.inc 累加')
    else:
        bad('钱包积分', '未用 _.inc 累加')


def check_scores():
    text = read(ORDER_REWARD)
    need = ['creditDelta: 2', 'creditDelta: 1', 'pointDelta: 20', 'pointDelta: 15',
            "creditReason: 'deal_completed'", "creditReason: 'rental_returned_ontime'",
            "pointTask: 'deal_completed'", "pointTask: 'rental_completed'"]
    missing = [n for n in need if n not in text]
    if missing:
        bad('分值常量', '缺少 %s' % ','.join(missing))
    else:
        ok('分值写死：deal 信用+2/积分+20、rental 信用+1/积分+15（reason/taskType 一致）')
    if 'CREDIT_MIN = 0' in text and 'CREDIT_MAX = 150' in text and 'clampScore' in text:
        ok('信用分钳制 0~150')
    else:
        bad('钳制', '未找到 0~150 钳制')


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
    check_idempotent()
    check_isolation()
    check_points_compat()
    check_scores()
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
