# -*- coding: utf-8 -*-
"""图标资产自检：22 个 PNG 的尺寸、透明通道、体积、命名。

用法：D:\\PY2\\Anaconda3\\python.exe tools/check_icons.py
全过退出码 0，任一失败退出码 1。
"""
import os
import sys

from PIL import Image

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
ICON_DIR = os.path.join(ROOT, 'assets', 'icons')

TAB = ['home', 'market', 'note', 'message', 'user']
CATS = ['cat_textbook', 'cat_digital', 'cat_cloth', 'cat_music', 'cat_sport', 'cat_life']
EXTRA = ['badge_green_star']

EXPECTED = []
for t in TAB:
    EXPECTED += [t + '_off.png', t + '_on.png']
EXPECTED += [c + '.png' for c in CATS]
EXPECTED += [e + '.png' for e in EXTRA]

MAX_BYTES = 20 * 1024
RESULTS = []

# 图标 81×81；绿星徽章按视觉规范是 96×96
SIZE_MAP = {}
for _n in EXPECTED:
    SIZE_MAP[_n] = 96 if _n.startswith('badge_') else 81


def check(name, ok, detail=''):
    RESULTS.append((name, bool(ok), detail))


def main():
    for f in EXPECTED:
        path = os.path.join(ICON_DIR, f)
        if not os.path.exists(path):
            check('存在 ' + f, False, '缺失')
            continue
        size = os.path.getsize(path)
        with Image.open(path) as im:
            w, h = im.size
            rgba = im.mode
            has_alpha = 'A' in im.convert('RGBA').getbands()
            alpha = im.convert('RGBA').getchannel('A')
            transparent = alpha.getextrema()[0] == 0
        check('尺寸 %s' % f, (w, h) == (SIZE_MAP[f], SIZE_MAP[f]), '%dx%d' % (w, h))
        check('模式 %s' % f, rgba == 'RGBA', rgba)
        check('透明底 %s' % f, has_alpha and transparent, 'alpha min=%s' % (alpha.getextrema()[0],))
        check('体积 %s' % f, size <= MAX_BYTES, '%d B' % size)

    # tabBar 图标必须成对
    for t in TAB:
        off = os.path.exists(os.path.join(ICON_DIR, t + '_off.png'))
        on = os.path.exists(os.path.join(ICON_DIR, t + '_on.png'))
        check('成对 %s' % t, off and on, 'off=%s on=%s' % (off, on))

    # app.json 里所有 iconPath 必须指向真实文件
    import json
    app_path = os.path.join(ROOT, 'app.json')
    with open(app_path, 'r', encoding='utf-8') as fp:
        app = json.load(fp)
    missing = []
    for item in app.get('tabBar', {}).get('list', []):
        for key in ('iconPath', 'selectedIconPath'):
            v = item.get(key)
            if v and not os.path.exists(os.path.join(ROOT, v)):
                missing.append(v)
    check('app.json iconPath 全部存在', not missing, '缺失=%s' % (missing or '无'))

    failed = [r for r in RESULTS if not r[1]]
    for name, ok, detail in RESULTS:
        print('%s %s%s' % ('PASS' if ok else 'FAIL', name, (' :: ' + detail) if detail else ''))
    print('TOTAL %d PASS %d FAIL' % (len(RESULTS) - len(failed), len(failed)))
    print('RESULT ' + ('PASS' if not failed else 'FAIL'))
    return 0 if not failed else 1


if __name__ == '__main__':
    sys.exit(main())
