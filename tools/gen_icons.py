# -*- coding: utf-8 -*-
"""
生成 22 个图标 PNG（5 个 tabBar × 2 态 + 6 个分类）。
规范见 docs/视觉风格.md：81×81、透明底、描边 4.5px（81 画布）、圆头圆角、安全区 9px。
做法：4 倍超采样（324px 绘制 → LANCZOS 下采样到 81），保证小尺寸不毛边。

用法：D:\\PY2\\Anaconda3\\python.exe tools/gen_icons.py
可重复运行，输出一致。
"""
import math
import os

from PIL import Image, ImageDraw

OUT_DIR = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), 'assets', 'icons')

SIZE = 81          # 成品边长
S = 4              # 超采样倍数
W = SIZE * S       # 绘制画布边长
LW = int(round(4.5 * S))   # 描边宽度（81 画布上 4.5px，页面内图标用）
LW_TAB = int(round(7.0 * S))  # tabBar 图标专用：显示尺寸仅约 24px，必须加粗才看得清

STROKE = LW                # 当前绘制使用的描边宽度（main 里按用途切换）

INK = (47, 58, 51, 255)      # #2F3A33
DARK = (74, 74, 74, 255)     # #4A4A4A tabBar 未选中
GRASS = (127, 180, 90, 255)  # #7FB45A 主色
GRASS_L = (197, 220, 160, 255)
BLUE_L = (169, 211, 230, 255)
YELLOW = (242, 215, 92, 255)
MINT = (234, 244, 225, 255)


def P(*pts):
    """81 坐标系 → 绘制坐标系"""
    return [(x * S, y * S) for x, y in pts]


def new_canvas():
    img = Image.new('RGBA', (W, W), (0, 0, 0, 0))
    return img, ImageDraw.Draw(img)


def line(d, pts, color, width=None):
    width = STROKE if width is None else width
    d.line(P(*pts), fill=color, width=width, joint='curve')
    # 圆头：Pillow 的 line 不支持 cap，端点补圆
    r = width / 2.0
    for x, y in (pts[0], pts[-1]):
        d.ellipse([x * S - r, y * S - r, x * S + r, y * S + r], fill=color)


def poly(d, pts, color, width=None):
    width = STROKE if width is None else width
    d.line(P(*pts), fill=color, width=width, joint='curve')
    line(d, [pts[-1], pts[0]], color, width)


def circle(d, cx, cy, r, color, width=None, fill=None):
    width = STROKE if width is None else width
    if fill:
        d.ellipse([(cx - r) * S, (cy - r) * S, (cx + r) * S, (cy + r) * S], fill=fill)
    o = width / 2.0
    d.ellipse([(cx - r - o / S) * S, (cy - r - o / S) * S,
               (cx + r + o / S) * S, (cy + r + o / S) * S], outline=color, width=width)


def rrect(d, x1, y1, x2, y2, rad, color, width=None, fill=None):
    width = STROKE if width is None else width
    d.rounded_rectangle([x1 * S, y1 * S, x2 * S, y2 * S], radius=rad * S,
                        outline=color, width=width, fill=fill)


def save(img, name):
    out = img.resize((SIZE, SIZE), Image.LANCZOS)
    path = os.path.join(OUT_DIR, name)
    out.save(path, 'PNG', optimize=True)
    return path


# ---------------- tabBar 图标（几何与 preview/style.html 一致） ----------------

def icon_home(color):
    img, d = new_canvas()
    line(d, [(13, 38), (40.5, 14), (68, 38)], color)
    line(d, [(20, 37), (20, 67)], color)
    line(d, [(61, 37), (61, 67)], color)
    line(d, [(20, 67), (61, 67)], color)
    # 门：底边就是屋底，不再单独画横线，避免门框穿出房体
    line(d, [(34, 67), (34, 52), (47, 52), (47, 67)], color)
    return img


def icon_category(color):
    img, d = new_canvas()
    for x, y in ((13, 13), (46, 13), (13, 46), (46, 46)):
        rrect(d, x, y, x + 22, y + 22, 5, color)
    return img


def icon_publish(color):
    img, d = new_canvas()
    circle(d, 40.5, 40.5, 26, color)
    line(d, [(40.5, 30), (40.5, 51)], color)
    line(d, [(30, 40.5), (51, 40.5)], color)
    return img


def icon_message(color):
    img, d = new_canvas()
    rrect(d, 14, 18, 67, 64, 8, color)
    poly(d, [(32, 64), (32, 76), (45, 64)], color)
    return img


def icon_user(color):
    img, d = new_canvas()
    circle(d, 40.5, 29, 12, color)
    d.arc([18 * S, 40 * S, 63 * S, 85 * S], start=200, end=340, fill=color, width=LW)
    return img


# ---------------- 分类图标（墨绿线 + 一处平涂点缀） ----------------

def icon_textbook():
    img, d = new_canvas()
    d.polygon(P((16, 24), (40.5, 19), (40.5, 63), (21, 68)), fill=GRASS_L)
    poly(d, [(40.5, 19), (40.5, 63)], INK)
    poly(d, [(16, 24), (40.5, 19), (40.5, 63), (21, 68), (16, 24)], INK)
    poly(d, [(65, 24), (40.5, 19), (40.5, 63), (60, 68), (65, 24)], INK)
    return img


def icon_digital():
    img, d = new_canvas()
    rrect(d, 23, 10, 58, 71, 8, INK, fill=MINT)
    line(d, [(34, 18), (47, 18)], INK)
    circle(d, 40.5, 61, 3.5, INK)
    return img


def icon_cloth():
    img, d = new_canvas()
    body = [(31, 14), (15, 24), (23, 38), (31, 33), (31, 67), (50, 67), (50, 33),
            (58, 38), (66, 24), (50, 14)]
    d.polygon(P(*body), fill=BLUE_L)
    poly(d, body, INK)
    d.arc([31 * S, 8 * S, 50 * S, 26 * S], start=0, end=180, fill=INK, width=LW)
    return img


def outline_silhouette(img, color, width):
    """给实心剪影加一圈外描边（不用画 union 路径，靠形态学膨胀）"""
    from PIL import ImageChops, ImageFilter
    alpha = img.getchannel('A')
    grown = alpha.filter(ImageFilter.MaxFilter(size=int(width) * 2 + 1))
    ring = ImageChops.subtract(grown, alpha)
    layer = Image.new('RGBA', img.size, color)
    layer.putalpha(ring)
    return Image.alpha_composite(layer, img)


def icon_music():
    """吉他（依用户参考图 1）：8 字腰身 + 竖直琴颈 + 琴头 + 音孔 + 三根弦"""
    img, d = new_canvas()
    # 1) 实心剪影：下半圆 + 上半圆 + 琴颈 + 琴头
    d.ellipse([16 * S, 42 * S, 50 * S, 76 * S], fill=GRASS_L)
    d.ellipse([21 * S, 24 * S, 47 * S, 52 * S], fill=GRASS_L)
    d.rounded_rectangle([31 * S, 10 * S, 39 * S, 40 * S], radius=4 * S, fill=GRASS_L)
    d.rounded_rectangle([27 * S, 4 * S, 43 * S, 14 * S], radius=4 * S, fill=GRASS_L)
    # 2) 剪影描边
    img = outline_silhouette(img, INK, 4.5)
    d = ImageDraw.Draw(img)
    # 3) 音孔（实心墨绿，小尺寸下的视觉焦点）
    circle(d, 33, 60, 5.5, INK, width=max(2, STROKE // 2), fill=INK)
    # 4) 三根弦：琴头到琴桥
    for x in (30.5, 33, 35.5):
        d.line([(x * S, 13 * S), (x * S, 70 * S)], fill=INK, width=max(1, int(STROKE * 0.28)))
    # 5) 品丝
    for y in (20, 26, 32):
        d.line([(29 * S, y * S), (37 * S, y * S)], fill=INK, width=max(1, int(STROKE * 0.35)))
    return img


def icon_sport():
    img, d = new_canvas()
    line(d, [(24, 40.5), (57, 40.5)], INK)
    rrect(d, 9, 28, 21, 53, 4, INK, fill=GRASS_L)
    rrect(d, 60, 28, 72, 53, 4, INK, fill=GRASS_L)
    line(d, [(21, 34), (21, 47)], INK)
    line(d, [(60, 34), (60, 47)], INK)
    return img


def icon_life():
    img, d = new_canvas()
    d.polygon(P((20, 30), (49, 30), (49, 56), (40, 66), (29, 66), (20, 56)), fill=MINT)
    poly(d, [(20, 30), (49, 30), (49, 56), (40, 66), (29, 66), (20, 56), (20, 30)], INK)
    d.arc([43 * S, 32 * S, 63 * S, 54 * S], start=270, end=90, fill=INK, width=LW)
    line(d, [(28, 22), (28, 14)], INK)
    line(d, [(39, 22), (39, 14)], INK)
    return img


def icon_market(color):
    """购物袋：市场 tab 用"""
    img, d = new_canvas()
    rrect(d, 17, 30, 64, 68, 6, color)
    d.arc([27 * S, 16 * S, 54 * S, 44 * S], start=180, end=360, fill=color, width=LW)
    return img


def icon_note(color):
    """便签：笔记广场 tab 用"""
    img, d = new_canvas()
    rrect(d, 18, 14, 63, 67, 5, color)
    line(d, [(30, 28), (51, 28)], color)
    line(d, [(30, 40), (51, 40)], color)
    line(d, [(30, 52), (43, 52)], color)
    line(d, [(18, 24), (18, 57)], color, width=max(2, int(LW * 0.55)))
    return img


TAB_ICONS = {
    'home': icon_home,
    'market': icon_market,
    'note': icon_note,
    'publish': icon_publish,
    'message': icon_message,
    'user': icon_user,
}

CAT_ICONS = {
    'cat_textbook': icon_textbook,
    'cat_digital': icon_digital,
    'cat_cloth': icon_cloth,
    'cat_music': icon_music,
    'cat_sport': icon_sport,
    'cat_life': icon_life,
}


def main():
    global STROKE
    os.makedirs(OUT_DIR, exist_ok=True)
    made = []
    # tabBar：显示尺寸约 24px，用加粗描边，否则缩下去糊成一团
    STROKE = LW_TAB
    for name, fn in TAB_ICONS.items():
        made.append(save(fn(DARK), name + '_off.png'))
        made.append(save(fn(GRASS), name + '_on.png'))
    # 页面内分类图标：正常 4.5px 描边
    STROKE = LW
    for name, fn in CAT_ICONS.items():
        made.append(save(fn(), name + '.png'))
    for p in made:
        print('%-56s %6d B' % (os.path.basename(p), os.path.getsize(p)))
    print('TOTAL %d files' % len(made))


if __name__ == '__main__':
    main()
