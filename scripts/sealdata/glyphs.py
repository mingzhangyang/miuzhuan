"""Runs skeleton + ortho over every Han glyph of the seal font.

usage: python3 glyphs.py FONT OUT.json [chars]
OUT maps a character to {w, h, s: strokes, o: offsets per run, bad, cost}, all
in slot units.
"""
import json
import os
import sys
from multiprocessing import Pool

os.environ.setdefault('OMP_NUM_THREADS', '1')
import numpy as np
from fontTools.ttLib import TTFont

from ortho import offset_at, orthogonalise
from skeleton import extract, raster


def through(strokes):
    """Join edge polylines that continue straight across a node."""
    S = [[tuple(np.round(p, 3)) for p in s] for s in strokes]
    S = [[p for i, p in enumerate(s) if i == 0 or p != s[i - 1]] for s in S]
    S = [s for s in S if len(s) > 1]

    def d(a, b):
        return (int(np.sign(b[0] - a[0])), int(np.sign(b[1] - a[1])))

    done = False
    while not done:
        done = True
        for i in range(len(S)):
            for j in range(i + 1, len(S)):
                for a in (S[i], S[i][::-1]):
                    for b in (S[j], S[j][::-1]):
                        if a[-1] == b[0] and d(a[-2], a[-1]) == d(b[0], b[1]):
                            S[i] = a[:-1] + b[1:]
                            del S[j]
                            done = False
                            break
                    if not done:
                        break
                if not done:
                    break
            if not done:
                break
    # two loose ends that meet in a corner form one bent stroke
    done = False
    while not done:
        done = True
        cnt = {}
        for s in S:
            for q in (s[0], s[-1]):
                cnt[q] = cnt.get(q, 0) + 1
        for i in range(len(S)):
            for j in range(i + 1, len(S)):
                for a in (S[i], S[i][::-1]):
                    for b in (S[j], S[j][::-1]):
                        if done and a[-1] == b[0] and cnt[b[0]] == 2:
                            S[i] = a + b[1:]
                            del S[j]
                            done = False
                    if not done:
                        break
                if not done:
                    break
            if not done:
                break
    return S


def sway(strokes, bent):
    """Offsets for every run: five samples, or three on short runs."""
    out = []
    for s in strokes:
        r = []
        for a, b in zip(s, s[1:]):
            ax = 0 if abs(a[0] - b[0]) > abs(a[1] - b[1]) else 1
            xs = np.linspace(a[ax], b[ax], 5 if abs(a[ax] - b[ax]) > 1.4 else 3)
            r.append([round(float(v), 2) for v in offset_at(bent, ax, a[1 - ax], xs)])
        out.append(r)
    return out


def one(job):
    font, ch = job
    try:
        a = raster(font, ch)
        g = None if a is None else extract(a)
        if not g:
            return ch, None
        o = orthogonalise(*g)
        if not o:
            return ch, None
        s = through(o['strokes'])
        return ch, {'w': round(o['w'], 2), 'h': round(o['h'], 2), 'bad': round(o['bad'], 2),
                    'cost': round(o['cost'], 1),
                    's': [[[round(float(x), 2), round(float(y), 2)] for x, y in t] for t in s],
                    'o': sway(s, o['bent'])}
    except Exception as e:
        return ch, {'err': repr(e)[:200]}


def main():
    font, out = sys.argv[1:3]
    if len(sys.argv) > 3:
        chars = list(sys.argv[3])
    else:
        cm = TTFont(font).getBestCmap()
        chars = [chr(c) for c in sorted(cm) if 0x3400 <= c < 0xA000 or c >= 0x20000]
    res = {}
    with Pool(int(os.environ.get('JOBS', os.cpu_count()))) as p:
        for i, (ch, g) in enumerate(p.imap_unordered(one, [(font, c) for c in chars], chunksize=8)):
            res[ch] = g
            if i % 500 == 0:
                print(i, len(chars), flush=True)
    json.dump(res, open(out, 'w'), ensure_ascii=False)
    fail = [c for c, g in res.items() if not g or 'err' in g]
    print('done', len(res), 'failed', len(fail), ''.join(fail)[:200])


if __name__ == '__main__':
    main()
