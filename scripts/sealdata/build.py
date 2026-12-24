"""Writes data/seal/dNN.json from the glyphs and the composition tables.

usage: python3 build.py GLYPHS.json OPENCC_DATA_DIR MMAH_DICTIONARY.txt KAISHU_DATA_DIR OUT_DIR

Each file maps a character to one of
  "長"                         another character's glyph
  "=箕"                        the same, but a customary loan worth telling the user
  [w, h, [x, y, ..., "MMN.."], ...]
                              a glyph; tenths of a slot, one list per stroke. The
                              string holds how far each run strays from straight:
                              five letters per run (three when it is 1.4 slots or
                              shorter), M = 0, one letter = 0.06 slot. Left out
                              when unknown or all zero; glyphs.js then bends
                              corners by rule.
  [w, h, ..., "人+爾"]         the same, put together from components
"""
import glob
import json
import os
import sys

from compose import HAND, SUBST, Composer, load_decomp, load_trad, stroke, with_sway

NB = 64


def ring(s):
    """A closed stroke starts at a corner, not half way along a side."""
    if len(s) < 5 or abs(s[0][0] - s[-1][0]) + abs(s[0][1] - s[-1][1]) > 0.02:
        return s
    lvl = [abs(a[0] - b[0]) > abs(a[1] - b[1]) for a, b in zip(s, s[1:])]
    if lvl[0] != lvl[-1]:
        return s
    way = None
    if getattr(s, 'sway', None):
        a, b = s.sway[-1], s.sway[0]
        ax = 0 if lvl[0] else 1
        la, lb = abs(s[-1][ax] - s[-2][ax]), abs(s[1][ax] - s[0][ax])
        at = [la * i / (len(a) - 1) for i in range(len(a))] + [la + lb * i / (len(b) - 1) for i in range(1, len(b))]
        val, tot = a + b[1:], la + lb
        way = []
        for i in range(5):
            t = tot * i / 4
            k = min(max(0, sum(x <= t for x in at) - 1), len(at) - 2)
            u = (t - at[k]) / max(at[k + 1] - at[k], 1e-6)
            way.append(val[k] + (val[k + 1] - val[k]) * min(1, max(0, u)))
        way = list(s.sway[1:-1]) + [way]
    return stroke(list(s[1:-1]) + [s[1]], way)


def pack(g):
    out = [round(g['w'] * 10), round(g['h'] * 10)]
    for s in g['s']:
        s = ring(s)
        sway_of = getattr(s, 'sway', None)
        f, sway = [], ''
        for i, (x, y) in enumerate(s):
            q = [round(x * 10), round(y * 10)]
            if f[-2:] == q:
                continue
            if f:
                n = 5 if max(abs(q[0] - f[-2]), abs(q[1] - f[-1])) > 14 else 3
                r = sway_of[i - 1] if sway_of else [0, 0]
                for t in range(n):
                    u = t / (n - 1) * (len(r) - 1)
                    k = min(int(u), max(0, len(r) - 2))
                    v = r[k] + (r[min(k + 1, len(r) - 1)] - r[k]) * (u - k)
                    sway += chr(77 + max(-12, min(12, round(v / 0.06))))
            f += q
        if len(f) >= 4:
            out.append(f + [sway] if sway.strip('M') else f)
    return out


def ok(g):
    return bool(g) and 'err' not in g and g['s'] and g['bad'] < 4 and max(g['w'], g['h']) < 24


def main():
    glyphs, cc, mm, ka, out = sys.argv[1:6]
    raw = json.load(open(glyphs))
    font = {c: with_sway(g) for c, g in raw.items() if ok(g)}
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
