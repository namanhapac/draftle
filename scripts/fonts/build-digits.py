"""Build DRAFTLE Digits: pixel digits that replace Pixelify Sans' 0-9.

Pixelify Sans' digits read badly (5 looks like S, 1 like I, 7 and 2 blur).
This font draws clear digits on an 8x10 grid, 2-pixel strokes, matched to
Pixelify Sans 700 metrics, and is loaded with unicode-range 0-9 only.
Run: python3 scripts/fonts/build-digits.py  (needs fonttools, skia-pathops, brotli)
"""
import pathops
from fontTools.fontBuilder import FontBuilder
from fontTools.pens.ttGlyphPen import TTGlyphPen
from fontTools.pens.cu2quPen import Cu2QuPen
from pathlib import Path

D = {
'0': """
.######.
########
##....##
##....##
##.##.##
##.##.##
##....##
##....##
########
.######.""",
'1': """
...##...
..###...
.####...
##.##...
...##...
...##...
...##...
...##...
########
########""",
'2': """
.######.
########
##....##
......##
....####
..####..
.###....
##......
########
########""",
'3': """
#######.
########
......##
......##
..#####.
..######
......##
......##
########
#######.""",
'4': """
....###.
...####.
..##.##.
.##..##.
##...##.
########
########
.....##.
.....##.
.....##.""",
'5': """
########
########
##......
##......
#######.
########
......##
......##
########
#######.""",
'6': """
..#####.
.######.
###.....
##......
#######.
########
##....##
##....##
########
.######.""",
'7': """
########
########
......##
.....##.
....##..
...##...
...##...
..##....
..##....
..##....""",
'8': """
.######.
########
##....##
##....##
.######.
########
##....##
##....##
########
.######.""",
'9': """
.######.
########
##....##
##....##
########
.#######
......##
.....###
.######.
.#####..""",
}
NAMES = ['zero','one','two','three','four','five','six','seven','eight','nine']
ADV, LEFT, RIGHT, BOT, TOP = 603, 61, 542, -11, 638
UX = (RIGHT - LEFT) / 8
UY = (TOP - BOT) / 10

def glyph(rows):
    rows = rows.strip().splitlines()
    path = pathops.Path()
    for r, line in enumerate(rows):
        for c, ch in enumerate(line):
            if ch != '#':
                continue
            x0, x1 = round(LEFT + c * UX), round(LEFT + (c + 1) * UX)
            y1, y0 = round(TOP - r * UY), round(TOP - (r + 1) * UY)
            p = pathops.Path(); p.moveTo(x0, y0); p.lineTo(x0, y1); p.lineTo(x1, y1); p.lineTo(x1, y0); p.close()
            path = pathops.op(path, p, pathops.PathOp.UNION)
    path.simplify()
    pen = TTGlyphPen(None)
    path.draw(Cu2QuPen(pen, 1, reverse_direction=True))
    return pen.glyph()

def build(out_dir):
    fb = FontBuilder(1000, isTTF=True)
    order = ['.notdef'] + NAMES
    fb.setupGlyphOrder(order)
    fb.setupCharacterMap({ord(str(i)): n for i, n in enumerate(NAMES)})
    empty = TTGlyphPen(None).glyph()
    glyphs = {'.notdef': empty}
    for i, n in enumerate(NAMES):
        glyphs[n] = glyph(D[str(i)])
    fb.setupGlyf(glyphs)
    fb.setupHorizontalMetrics({n: (ADV if n != '.notdef' else 500, LEFT) for n in order})
    fb.setupHorizontalHeader(ascent=920, descent=-280)
    fb.setupNameTable({'familyName': 'DRAFTLE Digits', 'styleName': 'Bold'})
    fb.setupOS2(sTypoAscender=920, sTypoDescender=-280, usWinAscent=920, usWinDescent=280, sCapHeight=700, sxHeight=467, usWeightClass=700)
    fb.setupPost()
    fb.font.flavor = 'woff2'
    out = Path(out_dir) / 'draftle-digits.woff2'
    fb.save(out)
    print('wrote', out)

if __name__ == '__main__':
    build(Path(__file__).resolve().parents[2] / 'public' / 'fonts')
