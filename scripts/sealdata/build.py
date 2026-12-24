"""Writes data/seal/dNN.json from the glyphs and the composition tables.

usage: python3 build.py GLYPHS.json OPENCC_DATA_DIR MMAH_DICTIONARY.txt KAISHU_DATA_DIR OUT_DIR

Each file maps a character to one of
  "長"                         another character's glyph
  "=箕"                        the same, but a customary loan worth telling the user
  [w, h, [x, y, ...], ...]    a glyph; tenths of a slot, one list per stroke
  [w, h, ..., "人+爾"]         the same, put together from components
"""
import glob
import json
import os
import sys

from compose import HAND, SUBST, Composer, load_decomp, load_trad

NB = 64


def pack(g):
    out = [round(g['w'] * 10), round(g['h'] * 10)]
    for s in g['s']:
        f = []
        for x, y in s:
            q = [round(x * 10), round(y * 10)]
            if f[-2:] != q:
                f += q
        if len(f) >= 4:
            out.append(f)
    return out


def ok(g):
    return bool(g) and 'err' not in g and g['s'] and g['bad'] < 4 and max(g['w'], g['h']) < 24


def main():
    glyphs, cc, mm, ka, out = sys.argv[1:6]
    raw = json.load(open(glyphs))
    font = {c: g for c, g in raw.items() if ok(g)}
    trad = load_trad(cc)
    comp = Composer(font, load_decomp(mm), trad)
    want = set(font) | set(trad) | set(SUBST)
    for f in glob.glob(ka + '/d*.json'):
        want |= set(json.load(open(f)))
    want = {c for c in want if ord(c) >= 0x3400}
    res, stat = {}, {'own': 0, 'alias': 0, 'made': 0, 'none': 0}
    for c in sorted(want):
        sub = SUBST.get(c)
        if sub and sub[0] == '~':
            res[c] = pack(HAND[sub])
            stat['own'] += 1
        elif c in font and not (sub and len(sub) == 1 and sub != c):
            res[c] = pack(font[c])
            stat['own'] += 1
        elif sub and len(sub) == 1 and sub in font:
            res[c] = sub if sub in trad.get(c, []) or sub == c else '=' + sub
            stat['alias'] += 1
        elif not sub and any(t in font for t in trad.get(c, [])):
            res[c] = next(t for t in trad[c] if t in font)
            stat['alias'] += 1
        else:
            t = next((t for t in trad.get(c, []) if t in SUBST), None)
            if t and not sub:
                res[c] = t if SUBST[t][0] != '~' else pack(HAND[SUBST[t]])
                stat['alias'] += 1
                continue
            g = comp.lookup(c)
            if g:
                res[c] = pack(g) + ['+']
                stat['made'] += 1
            else:
                stat['none'] += 1
    # aliases must end at a glyph
    for c, v in list(res.items()):
        if isinstance(v, str) and v[0] == '=':
            continue
        n = 0
        while isinstance(v, str) and isinstance(res.get(v), str) and n < 5:
            v, n = res[v], n + 1
        if isinstance(v, str) and not isinstance(res.get(v), list):
            del res[c]
        else:
            res[c] = v
    os.makedirs(out, exist_ok=True)
    b = [dict() for _ in range(NB)]
    for c, v in res.items():
        b[ord(c) % NB][c] = v
    tot = 0
    for i, d in enumerate(b):
        t = json.dumps(d, ensure_ascii=False, separators=(',', ':'))
        tot += len(t.encode())
        open(f'{out}/d{i:02d}.json', 'w', encoding='utf-8').write(t)
    print(stat, 'chars', len(res), 'bytes', tot)
    g1 = [bytes([r, c]).decode('gb2312') for r in range(0xb0, 0xd8) for c in range(0xa1, 0xff) if not (r == 0xd7 and c > 0xf9)]
    miss = [c for c in g1 if c not in res]
    print('常用字缺', len(miss), ''.join(miss))
    made = [c for c in g1 if isinstance(res.get(c), list) and res[c][-1] == '+']
    print('常用字拼合', len(made))


if __name__ == '__main__':
    main()
