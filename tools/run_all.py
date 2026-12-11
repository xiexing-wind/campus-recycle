#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
run_all.py — 一键跑完所有自检脚本（M5-1）

按文件名排序依次执行 tools/check_*.py，逐行输出「脚本 / PASS / FAIL / 退出码」，
最后打印汇总表与 TOTAL；任一脚本失败则总退出码 1。

用法：python tools/run_all.py
"""

import glob
import os
import subprocess
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

if hasattr(sys.stdout, 'reconfigure'):
    sys.stdout.reconfigure(encoding='utf-8')


def parse_total(output):
    """从子进程输出里取 TOTAL 行。

    各 check 脚本的汇总行格式是 `TOTAL <总数> PASS <失败数> FAIL`
    （模板里 PASS 后面跟的其实是 fail_count），所以这里别名字面，按位置解析：
    总数 = parts[1]，失败数 = parts[3]，通过数 = 总数 - 失败数。
    """
    for line in output.splitlines():
        parts = line.strip().split()
        if len(parts) >= 4 and parts[0] == 'TOTAL':
            try:
                total = int(parts[1])
                fail_n = int(parts[3])
                return total, total - fail_n, fail_n
            except ValueError:
                return None
    return None


def main():
    scripts = sorted(glob.glob(os.path.join(ROOT, 'tools', 'check_*.py')))
    if not scripts:
        print('未找到任何 tools/check_*.py')
        sys.exit(1)

    env = dict(os.environ)
    env['PYTHONIOENCODING'] = 'utf-8'

    rows = []
    failed = 0
    for path in scripts:
        name = os.path.basename(path)
        try:
            proc = subprocess.run(
                [sys.executable, path],
                cwd=ROOT,
                stdout=subprocess.PIPE,
                stderr=subprocess.PIPE,
                env=env
            )
            out = (proc.stdout or b'').decode('utf-8', 'replace')
            err = (proc.stderr or b'').decode('utf-8', 'replace')
            code = proc.returncode
        except Exception as exc:  # 脚本本身起不来也算失败
            out = ''
            err = str(exc)
            code = 1

        parsed = parse_total(out)
        if parsed:
            total, passed, failed_n = parsed
        else:
            total = passed = 0
            failed_n = None
        if code != 0:
            failed += 1
            if failed_n is None:
                failed_n = '?'
            print('FAILED  %s' % name)
            for line in out.splitlines():
                if line.startswith('FAIL') or 'Traceback' in line or line.strip().startswith('File "'):
                    print('        ' + line)
            if err.strip():
                print('        ' + err.strip().splitlines()[-1])
        rows.append((name, passed, failed_n, code))

    width = max([len(r[0]) for r in rows] + [12])
    print('')
    print('=' * (width + 26))
    print('%-*s  %6s  %6s  %6s' % (width, '脚本', 'PASS', 'FAIL', '退出码'))
    print('-' * (width + 26))
    for name, passed, failed_n, code in rows:
        print('%-*s  %6s  %6s  %6s' % (width, name, passed, failed_n, code))
    print('=' * (width + 26))
    print('TOTAL %d 脚本 / %d 失败' % (len(rows), failed))

    if failed > 0:
        print('RESULT FAIL')
        sys.exit(1)
    print('RESULT PASS')
    sys.exit(0)


if __name__ == '__main__':
    main()
