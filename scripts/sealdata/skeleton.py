"""Small-seal glyph outline -> centre-line graph.

Graph = {'nodes': [[x, y], ...], 'edges': [(a, b, pts), ...]}; coordinates are
pixels in a box whose longer side is SIZE. `pts` runs from node a to node b.
"""
import numpy as np
from PIL import Image, ImageDraw, ImageFont
from scipy import ndimage as ndi
from skimage.morphology import skeletonize, remove_small_objects, remove_small_holes

SIZE = 240
PAD = 24


def raster(font_path, ch, cache={}):
    f = cache.get(font_path)
    if f is None:
        f = cache[font_path] = ImageFont.truetype(font_path, 400)
    m = f.getmask(ch, mode='L')
    w, h = m.size
    if w < 4 or h < 4:
        return None
    im = Image.frombytes('L', (w, h), bytes(m))
    box = im.getbbox()
    if not box:
        return None
    im = im.crop(box)
    s = SIZE / max(im.size)
    im = im.resize((max(3, round(im.size[0] * s)), max(3, round(im.size[1] * s))), Image.LANCZOS)
    a = np.zeros((im.size[1] + 2 * PAD, im.size[0] + 2 * PAD))
    a[PAD:-PAD, PAD:-PAD] = np.asarray(im) / 255.0
    return a


def _links(P):
    """8-neighbour links without redundant diagonals."""
    adj = {p: [] for p in P}
    for (y, x) in P:
        for dy, dx in ((0, 1), (1, 0), (1, 1), (1, -1)):
            q = (y + dy, x + dx)
            if q not in adj:
                continue
            if dy and dx and ((y, x + dx) in adj or (y + dy, x) in adj):
                continue
            adj[(y, x)].append(q)
            adj[q].append((y, x))
    return adj


class Graph:
    def __init__(self):
        self.pos, self.r, self.edges, self.n = {}, {}, {}, 0

    def node(self, p, r):
        self.pos[self.n], self.r[self.n] = np.array(p, float), r
        self.n += 1
        return self.n - 1

    def edge(self, a, b, pts):
        k = max(self.edges, default=-1) + 1
        self.edges[k] = [a, b, np.asarray(pts, float)]

    def deg(self, v):
        return sum((e[0] == v) + (e[1] == v) for e in self.edges.values())

    def inc(self, v):
        return [k for k, e in self.edges.items() if v in e[:2]]


def plen(p):
    return float(np.hypot(*np.diff(p, axis=0).T).sum()) if len(p) > 1 else 0.0


def smooth(p, sigma):
    if len(p) < 4:
        return p
    d = np.r_[0, np.cumsum(np.hypot(*np.diff(p, axis=0).T))]
    n = max(4, int(d[-1] / 2) + 1)
    t = np.linspace(0, d[-1], n)
    q = np.c_[np.interp(t, d, p[:, 0]), np.interp(t, d, p[:, 1])]
    pad = int(3 * sigma) + 1
    # reflect through the end points so they stay put
    a = 2 * q[0] - q[1:pad + 1][::-1] if n > pad else np.repeat(q[:1], pad, 0)
    b = 2 * q[-1] - q[-pad - 1:-1][::-1] if n > pad else np.repeat(q[-1:], pad, 0)
    k = np.exp(-0.5 * (np.arange(-pad, pad + 1) / sigma) ** 2)
    k /= k.sum()
    z = np.vstack([a, q, b])
    out = np.c_[np.convolve(z[:, 0], k, 'valid'), np.convolve(z[:, 1], k, 'valid')]
    out[0], out[-1] = p[0], p[-1]
    return out


def extract(a):
    ink = ndi.gaussian_filter(a, 1.6) > 0.5
    ink = remove_small_objects(ink, max_size=60)
    ink = remove_small_holes(ink, max_size=40)
    if ink.sum() < 50:
        return None
    dt = ndi.distance_transform_edt(ink)
    sk = skeletonize(ink)
    P = [tuple(p) for p in np.argwhere(sk)]
    adj = _links(P)
    R = float(np.median(dt[sk]))
    G = Graph()
    nid = {p: G.node((p[1], p[0]), dt[p]) for p in P if len(adj[p]) != 2}
    seen = set()

    def trace(p, q):
        path = [p, q]
        while q not in nid:
            nx = [z for z in adj[q] if z != path[-2]]
            if not nx or nx[0] == p and p not in nid:
                break
            q = nx[0]
            path.append(q)
            if q == p:
                break
        return path

    for p in list(nid):
        for q in adj[p]:
            if (p, q) in seen:
                continue
            path = trace(p, q)
            seen.add((path[0], path[1]))
            seen.add((path[-1], path[-2]))
            G.edge(nid[p], nid[path[-1]], [(x, y) for y, x in path])
    used = {tuple(q) for e in G.edges.values() for q in e[2][:, ::-1].astype(int)}
    used |= set(nid)
    rest = [p for p in P if p not in used]
    while rest:  # closed rings: cut at the top middle
        comp, st = set(), [rest[0]]
        while st:
            p = st.pop()
            if p in comp:
                continue
            comp.add(p)
            st += adj[p]
        c = np.array(sorted(comp))
        mid = c[:, 1].mean()
        top = c[:, 0].min()
        near = [tuple(p) for p in c if p[0] < top + 0.35 * (np.ptp(c[:, 0]) + 1)]
        p0 = min(near, key=lambda p: abs(p[1] - mid) + 0.3 * (p[0] - top))
        v = nid[p0] = G.node((p0[1], p0[0]), dt[p0])
        path = trace(p0, adj[p0][0])
        if len(path) > 8:
            G.edge(v, v, [(x, y) for y, x in path])
        rest = [p for p in rest if p not in comp]
    clean(G, R)
    return G, R


def clean(G, R):
    def drop_isolated():
        for v in list(G.pos):
            if not G.inc(v):
                del G.pos[v]

    def join2():
        again = True
        while again:
            again = False
            for v in list(G.pos):
                es = G.inc(v)
                if len(es) != 2 or es[0] == es[1]:
                    continue
                (a, b, p), (c, d, q) = G.edges[es[0]], G.edges[es[1]]
                if a == b or c == d:
                    continue
                if b != v:
                    a, b, p = b, a, p[::-1]
                if c != v:
                    c, d, q = d, c, q[::-1]
                del G.edges[es[0]], G.edges[es[1]], G.pos[v]
                G.edge(a, d, np.vstack([p, q[1:]]))
                again = True

    # spurs, shortest first
    while True:
        best = None
        for k, (a, b, p) in G.edges.items():
            da, db = G.deg(a), G.deg(b)
            if min(da, db) != 1 or max(da, db) < 3:
                continue
            j = a if da > 1 else b
            L = plen(p)
            if L < 1.25 * G.r[j] + 2 and (best is None or L < best[0]):
                best = (L, k)
        if not best:
            break
        del G.edges[best[1]]
        drop_isolated()
        join2()
    # very short links between junctions collapse into one node
    while True:
        best = None
        for k, (a, b, p) in G.edges.items():
            if a == b or G.deg(a) < 3 or G.deg(b) < 3:
                continue
            L, d = plen(p), G.deg(a) + G.deg(b) - 2
            lim = 1.5 * R if d <= 4 else 0.6 * R
            if L < lim and (best is None or L < best[0]):
                best = (L, k)
        if not best:
            break
        a, b, _ = G.edges.pop(best[1])
        G.pos[a] = (G.pos[a] + G.pos[b]) / 2
        G.r[a] = max(G.r[a], G.r[b])
        for e in list(G.edges.values()):
            for i in (0, 1):
                if e[i] == b:
                    e[i] = a
        del G.pos[b]
        for k, e in list(G.edges.items()):
            if e[0] == e[1] == a and plen(e[2]) < 5 * R:
                del G.edges[k]
        drop_isolated()
        join2()
    # settle geometry
    for k, e in list(G.edges.items()):
        a, b, p = e
        p = p.copy()
        # ends move to the (possibly merged) node; nearby samples are skipped
        for end in (0, 1):
            c = G.pos[a if end == 0 else b]
            d = np.hypot(*(p - c).T)
            if end == 0:
                i = 0
                while i < len(p) // 3 and d[i] < 0.9 * R:
                    i += 1
                p = np.vstack([c, p[max(i, 1):]])
            else:
                i = len(p) - 1
                while i > 2 * len(p) // 3 and d[i] < 0.9 * R:
                    i -= 1
                p = np.vstack([p[:min(i, len(p) - 2) + 1], c])
        e[2] = smooth(p, 3.0)
    for k, e in G.edges.items():  # free ends reach the stroke's real end
        for i, v in ((0, e[0]), (1, e[1])):
            if G.deg(v) == 1:
                p = e[2] if i else e[2][::-1]
                j = max(0, len(p) - 6)
                t = p[-1] - p[j]
                n = np.hypot(*t)
                if n > 0:
                    z = p[-1] + t / n * 0.7 * G.r[v]
                    p = np.vstack([p, z])
                    e[2] = p if i else p[::-1]
                    G.pos[v] = z
