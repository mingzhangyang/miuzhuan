"""Centre-line graph -> rectilinear 缪篆 layout with even spacing.

1. every edge gets candidate shapes (sequences of E/S/W/N runs) from a DP that
   follows the curve's direction;
2. an integer program picks one shape per edge so that no two edges leave a
   node through the same side, the order around each node is kept, and every
   closed face turns exactly once (so the drawing can be realised without
   crossings);
3. x and y positions come from two quadratic programs that keep neighbouring
   lines at least one slot apart and otherwise spread them evenly.

Output: strokes as polylines in slot units plus the slot counts (w, h).
"""
import itertools
import warnings

import numpy as np
import osqp
from scipy import sparse
from scipy.optimize import LinearConstraint, milp, Bounds

from skeleton import plen

U = 24.0  # nominal line spacing in skeleton pixels
E_, S_, W_, N_ = 0, 1, 2, 3
VEC = np.array([[1, 0], [0, 1], [-1, 0], [0, -1]], float)
NETS = np.arange(-5, 6)
LAM = 0.62     # cost of a turn
JOG = 0.45     # extra for turning back the other way (staircases)
VAR = 0.05     # cost of flattening a slanted run


def resample(p, step):
    d = np.r_[0, np.cumsum(np.hypot(*np.diff(p, axis=0).T))]
    n = max(3, int(round(d[-1] / step)) + 1)
    t = np.linspace(0, d[-1], n)
    return np.c_[np.interp(t, d, p[:, 0]), np.interp(t, d, p[:, 1])]


def shapes(p):
    """Best run sequence for each (start direction, net quarter turns)."""
    L = plen(p)
    q = resample(p, max(3.0, L / 64))
    n = len(q)
    ds = L / (n - 1) / U
    t = np.diff(q, axis=0)
    t /= np.maximum(np.hypot(*t.T), 1e-9)[:, None]
    dev = 1 - t @ VEC.T                      # 0 along, 1 square, 2 against
    f = np.maximum(0, dev - 0.12) ** 1.0 * ds
    F = np.vstack([np.zeros(4), np.cumsum(f, 0)])
    Z = q / U
    c1 = np.vstack([np.zeros(2), np.cumsum((Z[:-1] + Z[1:]) / 2 * ds, 0)])
    c2 = np.vstack([np.zeros(2), np.cumsum((Z[:-1] ** 2 + Z[1:] ** 2) / 2 * ds, 0)])
    K = len(NETS)
    INF = 1e9
    # C[j, ds, d, net, s]: s = sign of last turn (0 none, 1 right, 2 left)
    C = np.full((n, 4, 4, K, 3), INF)
    B = np.full((n, 4, 4, K, 3, 2), -1, int)
    for d in range(4):
        C[0, d, d, 5, 0] = 0.0
    nets0 = K // 2
    for j in range(1, n):
        i = np.arange(0, j)
        Ls = (j - i) * ds
        for d in range(4):
            ax = 1 - d % 2  # perpendicular axis: E/W runs flatten y
            m1 = (c1[j, ax] - c1[i, ax]) / Ls
            var = (c2[j, ax] - c2[i, ax]) - m1 ** 2 * Ls
            along = ((Z[j] - Z[i]) @ VEC[d])
            run = F[j, d] - F[i, d] + VAR * np.maximum(var, 0) + np.where(along < 0.25, 0.5 * (0.25 - along) + 0.1, 0)
            # start run
            c0 = run[0]
            if c0 < C[j, d, d, nets0, 0]:
                C[j, d, d, nets0, 0] = c0
                B[j, d, d, nets0, 0] = (0, 0)
            if j < 2:
                continue
            ii = i[1:]
            r = run[1:, None, None]
            for sg, prev, sh in ((1, (d - 1) % 4, 1), (2, (d + 1) % 4, -1)):
                A = C[ii, :, prev]                 # (i, ds, K, 3)
                pen = np.array([LAM, LAM, LAM + JOG]) if sg == 1 else np.array([LAM, LAM + JOG, LAM])
                A = A + pen + r[..., None]
                A = np.roll(A, sh, axis=2)
                if sh == 1:
                    A[:, :, 0] = INF
                else:
                    A[:, :, -1] = INF
                flat = A.transpose(1, 2, 0, 3).reshape(4, K, -1)
                am = flat.argmin(-1)
                v = np.take_along_axis(flat, am[..., None], -1)[..., 0]
                C[j, :, d, :, sg] = v
                B[j, :, d, :, sg, 0] = ii[am // 3]
                B[j, :, d, :, sg, 1] = am % 3
    out = []
    for d0 in range(4):
        for kn in range(K):
            d1 = (d0 + NETS[kn]) % 4
            s = int(C[-1, d0, d1, kn].argmin())
            c = C[-1, d0, d1, kn, s]
            if c >= 1e8:
                continue
            runs, j, d, k = [], n - 1, d1, kn
            while j > 0:
                i, ps = B[j, d0, d, k, s]
                runs.append((d, i / (n - 1), j / (n - 1)))
                if i == 0 and s == 0:
                    break
                if s == 1:
                    d, k = (d - 1) % 4, k - 1
                else:
                    d, k = (d + 1) % 4, k + 1
                j, s = i, ps
            runs.reverse()
            out.append((float(c), d0, d1, int(NETS[kn]), runs))
    best = min(o[0] for o in out)
    out = [o for o in out if o[0] < best + 9]
    return out, q


def split_nodes(G, R):
    """Nodes with more than four arms, and X crossings, become short bars."""
    def ends(v):
        L = []
        for k, (a, b, p) in G.edges.items():
            if a == v:
                L.append((k, 0, ang(p)))
            if b == v:
                L.append((k, 1, ang(p[::-1])))
        return sorted(L, key=lambda e: e[2])

    for v in list(G.pos):
        es = ends(v)
        if len(es) < 4:
            continue
        off = [abs((e[2] + 45) % 90 - 45) for e in es]
        if len(es) == 4 and min(off) < 22:
            continue
        th = np.radians([e[2] for e in es])
        dx, dy = np.cos(th), np.sin(th)
        if len(es) == 4:
            horiz = np.abs(dy).mean() > np.abs(dx).mean()   # steep arms -> level bar
        else:
            horiz = np.sort(np.abs(dy))[-2:].sum() < 1.5 and np.abs(dx).max() > 0.9
        side = dx if horiz else dy
        # keep the two groups contiguous and at most three strong
        best = None
        m = len(es)
        for i in range(m):
            for cnt in range(2, m - 1):
                g = [(i + t) % m for t in range(cnt)]
                if cnt > 3 and m - cnt <= 3:
                    continue
                sc = side[g].sum() - np.delete(side, g).sum() - 0.15 * abs(cnt - m / 2)
                if best is None or sc > best[0]:
                    best = (sc, g)
        g = best[1]
        o = np.array([1.0, 0]) if horiz else np.array([0, 1.0])
        w = G.node(G.pos[v] + o * 0.35 * U, G.r[v])
        for i in g:
            k, e, _ = es[i]
            G.edges[k][e] = w
        G.edge(v, w, np.array([G.pos[v] - o * 0.2 * U, G.pos[v], G.pos[v] + o * 0.35 * U]))


def ang(p):
    d = np.hypot(*(p - p[0]).T)
    far = np.argmax(d > 11) if (d > 11).any() else len(p) - 1
    v = p[far] - p[0]
    return float(np.degrees(np.arctan2(v[1], v[0])) % 360)


def fork(es, ports):
    """A stem that splits into two mirrored legs (大, 天, 火) goes to both sides."""
    if len(es) != 3:
        return 0.0
    cost = 0.0
    for t in range(3):
        stem, a, b = es[t][2], es[t - 2][2], es[t - 1][2]
        if abs((stem + 45) % 90 - 45) > 25:
            continue
        da = ((a - stem) % 360) - 180
        db = ((b - stem) % 360) - 180
        if da * db < 0 and min(abs(da), abs(db)) > 9 and max(abs(da), abs(db)) < 80 and abs(abs(da) - abs(db)) < 26:
            straight = (ports[t] + 2) % 4
            if ports[t - 2] == straight or ports[t - 1] == straight:
                cost += 2.5
    return cost


def own_symmetry(p, opts):
    q = resample(p, plen(p) / 40)
    m = q[::-1].copy()
    m[:, 0] = q[:, 0].min() + q[:, 0].max() - m[:, 0]
    if np.hypot(*(q - m).T).mean() > 0.4 * U or np.ptp(q[:, 0]) < U:
        return opts
    rev = {0: 0, 2: 2, 1: 3, 3: 1}       # mirrored and walked backwards
    keep = [o for o in opts if [r[0] for r in o[4]] == [rev[r[0]] for r in o[4]][::-1]]
    if np.ptp(q[:, 1]) > 1.5 * U and any(len(o[4]) >= 3 for o in keep):
        keep = [o for o in keep if len(o[4]) >= 3]
    return keep or opts


def mirrored(G, keys):
    out = []
    q = {k: resample(G.edges[k][2], plen(G.edges[k][2]) / 24)[:25] for k in keys}
    q = {k: resample(v, plen(v) / 24) for k, v in q.items()}
    for i, k in enumerate(keys):
        for l in keys[i + 1:]:
            a, b = q[k], q[l]
            n = min(len(a), len(b))
            if n < 12 or abs(plen(a) - plen(b)) > 0.25 * max(plen(a), plen(b)):
                continue
            for flip in (False, True):
                c = b[::-1] if flip else b
                m = a.copy()
                m[:, 0] *= -1
                m = m[:n] - c[:n]
                m[:, 0] -= m[:, 0].mean()
                if np.hypot(*m.T).mean() < 0.4 * U:
                    out.append((k, l, flip))
                    break
    return out


def choose(G):
    """Integer program: one shape per edge, consistent around nodes and faces."""
    keys = list(G.edges)
    opts, samples = {}, {}
    for k in keys:
        opts[k], samples[k] = shapes(G.edges[k][2])
        a, b, p = G.edges[k]
        if G.deg(a) == 1 and G.deg(b) == 1:
            opts[k] = own_symmetry(p, opts[k])
    ends = {v: [] for v in G.pos}
    for k in keys:
        a, b, p = G.edges[k]
        ends[a].append((k, 0, ang(p)))
        ends[b].append((k, 1, ang(p[::-1])))
    for v in ends:
        ends[v].sort(key=lambda e: e[2])
    var, cost = [], []
    zi = {}
    for k in keys:
        for o, op in enumerate(opts[k]):
            zi[k, o] = len(var)
            var.append(('z', k, o))
            cost.append(op[0])
    yi = {}
    for v, es in ends.items():
        m = len(es)
        if m > 4:
            return None
        for ports in itertools.permutations(range(4), m):
            steps = [(ports[(i + 1) % m] - ports[i]) % 4 for i in range(m)] if m > 1 else [4]
            if sum(steps) != 4:
                continue
            c = 0.0
            for (k, e, an), pt in zip(es, ports):
                c += 0.25 * (1 - np.cos(np.radians(an - 90 * pt)))
            c += fork(es, ports)
            yi[v, ports] = len(var)
            var.append(('y', v, ports))
            cost.append(c)
    n = len(var)
    rows, lo, hi = [], [], []

    def add(row, l, h):
        rows.append(row)
        lo.append(l)
        hi.append(h)

    for k in keys:
        add({zi[k, o]: 1 for o in range(len(opts[k]))}, 1, 1)
    for v, es in ends.items():
        ys = [(p, i) for (vv, p), i in yi.items() if vv == v]
        add({i: 1 for _, i in ys}, 1, 1)
        for t, (k, e, _) in enumerate(es):
            for pt in range(4):
                row = {}
                for ports, i in ys:
                    if ports[t] == pt:
                        row[i] = 1
                for o, op in enumerate(opts[k]):
                    side = op[1] if e == 0 else (op[2] + 2) % 4
                    if side == pt:
                        row[zi[k, o]] = row.get(zi[k, o], 0) - 1
                add(row, 0, 0)
    # faces: walk with the face on the right hand side
    slot = {(k, e): (v, t) for v, es in ends.items() for t, (k, e, _) in enumerate(es)}
    todo = {(k, e) for k in keys for e in (0, 1)}
    while todo:
        h0 = h = next(iter(todo))
        walk = []
        while True:
            todo.discard(h)
            v, t = slot[h[0], 1 - h[1]]
            es = ends[v]
            nx = es[(t - 1) % len(es)]
            walk.append((h, v, (t - 1) % len(es)))
            h = (nx[0], nx[1])
            if h == h0:
                break
        pts = np.vstack([G.edges[k][2] if e == 0 else G.edges[k][2][::-1] for (k, e), _, _ in walk])
        x, y = pts.T
        area = 0.5 * np.sum(x * np.roll(y, -1) - np.roll(x, -1) * y)
        if area < 30:
            continue
        row = {}
        rhs = 4
        for (k, e), v, t in walk:
            for o, op in enumerate(opts[k]):
                net = op[3] if e == 0 else -op[3]
                row[zi[k, o]] = row.get(zi[k, o], 0) + net
            m = len(ends[v])
            for (vv, ports), i in yi.items():
                if vv != v:
                    continue
                st = (ports[(t + 1) % m] - ports[t]) % 4 if m > 1 else 4
                row[i] = row.get(i, 0) + 2 - st
        add(row, rhs, rhs)
    # left/right mirrored strokes should take mirrored shapes
    for k, l, flip in mirrored(G, keys):
        ol = {(o[1], o[3]): i for i, o in enumerate(opts[l])}
        for o, op in enumerate(opts[k]):
            d, net = (op[1], op[3]) if not flip else ((op[2] + 2) % 4, -op[3])
            m = {0: 2, 2: 0}.get(d, d), -net
            t = len(var)
            var.append(('t', k, o))
            cost.append(0.45)
            j = ol.get(m)
            if j is None:
                add({zi[k, o]: 1, t: -1}, -np.inf, 0)
            else:
                add({zi[k, o]: 1, zi[l, j]: -1, t: -1}, -np.inf, 0)
                add({zi[k, o]: -1, zi[l, j]: 1, t: -1}, -np.inf, 0)
    n = len(var)
    integ = np.array([v[0] != 't' for v in var], int)
    A = sparse.lil_matrix((len(rows), n))
    for r, row in enumerate(rows):
        for c, v in row.items():
            A[r, c] = v
    res = milp(np.array(cost), constraints=LinearConstraint(A.tocsr(), lo, hi),
               integrality=integ, bounds=Bounds(0, 1), options={'time_limit': 10})
    if res.x is None:
        return None
    pick = {var[i][1]: opts[var[i][1]][var[i][2]] for i in np.flatnonzero(res.x > 0.5) if var[i][0] == 'z'}
    return pick, samples, float(res.fun)


class DSU:
    def __init__(self):
        self.p, self.val = [], []

    def new(self, v, w=1.0):
        self.p.append(len(self.p))
        self.val.append((v * w, w))
        return len(self.p) - 1

    def find(self, a):
        while self.p[a] != a:
            self.p[a] = self.p[self.p[a]]
            a = self.p[a]
        return a

    def union(self, a, b):
        a, b = self.find(a), self.find(b)
        if a != b:
            self.p[b] = a
            self.val[a] = (self.val[a][0] + self.val[b][0], self.val[a][1] + self.val[b][1])


class Seg:
    __slots__ = ('ax', 'c', 'a', 'b', 'fa', 'fb', 'edge', 'pts')  # ax 0: level run (c = y var, a/b = x vars low/high)


def build(G, pick, samples):
    D = (DSU(), DSU())
    nv = {v: (D[0].new(p[0], 0.5), D[1].new(p[1], 0.5)) for v, p in G.pos.items()}
    segs, poly = [], []
    for k, (a, b, _) in G.edges.items():
        runs, q = pick[k][4], samples[k]
        n = len(q) - 1
        m = len(runs)
        cv = []
        for i, (d, s, e) in enumerate(runs):
            ax = d % 2                   # 0 level, 1 upright
            pa = 1 - ax                  # fixed coordinate axis
            i0, i1 = int(round(s * n)), int(round(e * n))
            ref = float(q[i0:i1 + 1, pa].mean())
            if i == 0 and m > 1 and G.deg(a) == 1:
                ref = 0.4 * ref + 0.6 * float(q[0, pa])
            elif i == m - 1 and m > 1 and G.deg(b) == 1:
                ref = 0.4 * ref + 0.6 * float(q[-1, pa])
            elif 0 < i < m - 1 and (runs[i - 1][0] - runs[i + 1][0]) % 4 == 2:
                sg = VEC[runs[i - 1][0]][pa]          # the crown of an arch
                z = q[i0:i1 + 1, pa] * sg
                ref = 0.4 * ref + 0.6 * float(z.max() * sg)
            c = D[pa].new(ref, (i1 - i0) / n * plen(q) + 1)
            if i == 0:
                D[pa].union(nv[a][pa], c)
            if i == m - 1:
                D[pa].union(nv[b][pa], c)
            cv.append(c)
        pts = [nv[a]]
        for i in range(m - 1):
            d = runs[i][0]
            pts.append((cv[i + 1], cv[i]) if d % 2 == 0 else (cv[i], cv[i + 1]))
        pts.append(nv[b])
        poly.append((k, pts))
        for i, (d, s, e) in enumerate(runs):
            g = Seg()
            g.ax, g.edge = d % 2, k
            g.c = cv[i]
            i0, i1 = int(round(s * n)), int(round(e * n))
            g.pts = q[i0:i1 + 1] if d < 2 else q[i0:i1 + 1][::-1]
            u, v = pts[i][g.ax], pts[i + 1][g.ax]
            fu = i == 0 and G.deg(a) == 1
            fv = i == m - 1 and G.deg(b) == 1
            if d >= 2:
                u, v, fu, fv = v, u, fv, fu
            g.a, g.b, g.fa, g.fb = u, v, fu, fv
            segs.append(g)
    for g in segs:
        g.c = D[1 - g.ax].find(g.c)
        g.a, g.b = D[g.ax].find(g.a), D[g.ax].find(g.b)
    poly = [(k, [(D[0].find(x), D[1].find(y)) for x, y in pts]) for k, pts in poly]
    pos = tuple({i: d.val[i][0] / d.val[i][1] for i in range(len(d.p)) if d.find(i) == i} for d in D)
    return segs, poly, pos


def solve_axis(ax, segs, pos, first, order, extra, unit):
    """Positions along axis `ax` (0: x). Lines are runs of the other axis."""
    ids = sorted(pos[ax])
    ix = {v: i for i, v in enumerate(ids)}
    n = len(ids)
    ob = []   # (var, lo, hi on the other axis, kind)
    o = 1 - ax
    for g in segs:
        if g.ax == o:   # a line across this axis
            ob.append((g.c, pos[o][g.a], pos[o][g.b], 0))
        else:
            y = pos[o][g.c]
            if g.fa:
                ob.append((g.a, y, y, -1))
            if g.fb:
                ob.append((g.b, y, y, 1))
    hard = {}
    for g in segs:
        if g.ax == ax and g.a != g.b:
            hard[g.a, g.b] = 1.0
    # reachability through hard constraints, to drop contradictory soft ones
    reach = {v: {v} for v in ids}
    for _ in range(n):
        ch = False
        for (a, b) in hard:
            new = reach[b] - reach[a]
            if new:
                reach[a] |= new
                ch = True
        if not ch:
            break
    soft, pair = {}, {}
    mg = 0.45 * unit
    vis = []
    for i in range(len(ob)):
        a, l0, h0, k0 = ob[i]
        for j in range(i + 1, len(ob)):
            b, l1, h1, k1 = ob[j]
            if a == b:
                continue
            ov = min(h0, h1) - max(l0, l1)
            if ov < (-mg if (k0 or k1) else -0.35 * unit):
                continue
            key = (a, b) if a < b else (b, a)
            if key in order:
                s = order[key]
            else:
                s = 1 if pos[ax][key[0]] <= pos[ax][key[1]] else -1
                if first:
                    order[key] = s
            u, v = key if s > 0 else key[::-1]
            if u in reach[v]:      # shape already forces the other order
                u, v = v, u
            soft[u, v] = 1.0
            pair[u, v] = pair.get((u, v), 0) + max(ov, 0) / unit + 0.15
    for (u, v) in extra:
        if u != v and u not in reach[v] and (v, u) not in soft:
            soft[u, v] = 1.0
    return ids, ix, ob, hard, soft, pair


def ends_of(g, pos):
    a, b, c = pos[g.ax][g.a], pos[g.ax][g.b], pos[1 - g.ax][g.c]
    return (a, c, b, c) if g.ax == 0 else (c, a, c, b)      # x0 y0 x1 y1


def conflicts(segs, pos, near=0.72):
    """Pairs of unrelated runs that cross or nearly touch."""
    out = []
    for i, g in enumerate(segs):
        x0, y0, x1, y1 = ends_of(g, pos)
        for h in segs[i + 1:]:
            if g.ax == h.ax:
                if g.c == h.c and {g.a, g.b} & {h.a, h.b}:
                    continue
            elif g.c in (h.a, h.b) and h.c in (g.a, g.b):
                continue
            u0, v0, u1, v1 = ends_of(h, pos)
            dx = max(u0 - x1, x0 - u1)
            dy = max(v0 - y1, y0 - v1)
            if max(dx, dy) >= near or (dx > 0 and dy > 0 and np.hypot(dx, dy) >= near):
                continue
            # runs that share a corner or node are allowed to touch there
            if max(dx, dy) > -1e-6 and share(g, h):
                continue
            out.append((g, h, max(dx, dy)))
    return out


def share(g, h):
    pg = {(g.a, g.c), (g.b, g.c)} if g.ax == 0 else {(g.c, g.a), (g.c, g.b)}
    ph = {(h.a, h.c), (h.b, h.c)} if h.ax == 0 else {(h.c, h.a), (h.c, h.b)}
    return bool(pg & ph)


def even(ids, ix, hard, soft, pair, prev, ends_low, ends_high, W=None):
    n = len(ids)
    cons = {}
    for k in soft:
        cons[k] = ('s', 1.0)
    for k in hard:
        cons[k] = ('h', 1.0)
    ck = list(cons)
    ns = len(ck)
    nv = n + ns + 1                      # positions, slacks, total width
    P = sparse.lil_matrix((nv, nv))
    q = np.zeros(nv)
    # visible neighbours only: drop pairs implied through a third line
    succ = {}
    for a, b in ck:
        succ.setdefault(a, set()).add(b)
    for (a, b), w in pair.items():
        if any(b in succ.get(c, ()) for c in succ.get(a, ()) if c != b):
            continue
        i, j = ix[a], ix[b]
        w *= 0.02
        P[i, i] += 2 * w
        P[j, j] += 2 * w
        P[i, j] -= 2 * w
        P[j, i] -= 2 * w
    for i in range(n):
        P[i, i] += 1e-5
    rows, lo, hi = [], [], []
    r = 0
    I, J, V = [], [], []
    for t, (a, b) in enumerate(ck):
        I += [r, r, r]
        J += [ix[b], ix[a], n + t]
        V += [1, -1, 1]
        lo.append(1.0)
        hi.append(np.inf)
        q[n + t] = 40.0 if cons[a, b][0] == 's' else 400.0
        r += 1
    for t in range(ns):
        I.append(r); J.append(n + t); V.append(1); lo.append(0); hi.append(np.inf); r += 1
    for i in range(n):                   # 0 <= x <= W
        I.append(r); J.append(i); V.append(1); lo.append(0); hi.append(np.inf); r += 1
        I += [r, r]; J += [nv - 1, i]; V += [1, -1]; lo.append(0); hi.append(np.inf); r += 1
    I.append(r); J.append(nv - 1); V.append(1)
    lo.append(1.0 if W is None else W); hi.append(np.inf if W is None else W); r += 1
    if W is None:
        q[nv - 1] = 4.0
    # free ends and outermost lines run out to the walls
    for v in ends_low:
        P[ix[v], ix[v]] += 2 * ends_low[v]
    for v, w in ends_high.items():
        i, j = ix[v], nv - 1
        P[i, i] += 2 * w; P[j, j] += 2 * w; P[i, j] -= 2 * w; P[j, i] -= 2 * w
    A = sparse.csc_matrix((V, (I, J)), shape=(r, nv))
    m = osqp.OSQP()
    m.setup(sparse.triu(P.tocsc()).tocsc(), q, A, np.array(lo, float), np.array(hi, float), verbose=False,
            eps_abs=1e-4, eps_rel=1e-4, max_iter=6000, polishing=True)
    s = m.solve(raise_error=False)
    if s.x is None or not np.isfinite(s.x).all():
        return None
    x = s.x
    slack = x[n:n + ns]
    return {v: float(x[ix[v]]) for v in ids}, float(x[nv - 1]), {ck[t]: float(slack[t]) for t in range(ns) if slack[t] > 0.05}


def layout(segs, pos):
    order, extra = ({}, {}), (set(), set())
    unit = U
    W = [1.0, 1.0]
    bad = 0
    orig = pos
    for it in range(9):
        new = [None, None]
        bad = 0
        for ax in (0, 1):
            ids, ix, ob, hard, soft, pair = solve_axis(ax, segs, pos, it == 0, order[ax], extra[ax], unit)
            low, high = {}, {}
            hasL, hasR = {b for a, b in soft}, {a for a, b in soft}
            for v, l, h, k in ob:
                w = (0.5 + (h - l) / unit) * 0.6
                if v not in hasL and k <= 0:
                    low[v] = low.get(v, 0) + w
                if v not in hasR and k >= 0:
                    high[v] = high.get(v, 0) + w
            r = even(ids, ix, hard, soft, pair, pos[ax], low, high)
            if r is None:
                return None
            wmin = max(1.0, r[1])
            r2 = even(ids, ix, hard, soft, pair, pos[ax], low, high, W=wmin) or r
            new[ax], W[ax] = r2[0], wmin
            bad += sum(r2[2].values())
        pos = tuple(new)
        unit = 1.0
        con = conflicts(segs, pos)
        if it >= 2 and not con:
            break
        for g, h, _ in con:
            # keep the pair apart the way it was apart in the original
            x0, y0, x1, y1 = ends_of(g, orig)
            u0, v0, u1, v1 = ends_of(h, orig)
            gx = (g.a, g.b) if g.ax == 0 else (g.c, g.c)
            gy = (g.a, g.b) if g.ax == 1 else (g.c, g.c)
            hx = (h.a, h.b) if h.ax == 0 else (h.c, h.c)
            hy = (h.a, h.b) if h.ax == 1 else (h.c, h.c)
            c = [(u0 - x1, 0, gx[1], hx[0]), (x0 - u1, 0, hx[1], gx[0]),
                 (v0 - y1, 1, gy[1], hy[0]), (y0 - v1, 1, hy[1], gy[0])]
            c = [t for t in c if t[2] != t[3] and (t[3], t[2]) not in extra[t[1]]]
            if c:
                d, ax, u, v = max(c, key=lambda t: t[0])
                extra[ax].add((u, v))
                order[ax].pop((min(u, v), max(u, v)), None)
                order[ax][min(u, v), max(u, v)] = 1 if u < v else -1
    reach_out(segs, pos, W)
    return pos, W, bad + len(conflicts(segs, pos))


def reach_out(segs, pos, W):
    """Free ends run on until one slot short of the next line, or to the wall."""
    for _ in range(2):
        for g in segs:
            for free, v, sg in ((g.fa, g.a, -1), (g.fb, g.b, 1)):
                if not free:
                    continue
                ax, o = g.ax, 1 - g.ax
                y, x = pos[o][g.c], pos[ax][v]
                lim = W[ax] if sg > 0 else 0.0
                for s in segs:
                    if s is g:
                        continue
                    if s.ax == o:
                        cs, lo, hi = [pos[ax][s.c]], pos[o][s.a], pos[o][s.b]
                    else:
                        cs, lo, hi = [pos[ax][s.a], pos[ax][s.b]], pos[o][s.c], pos[o][s.c]
                    if lo - 0.8 < y < hi + 0.8:
                        for c in cs:
                            if (c - x) * sg > 0.05:
                                lim = min(lim, c - 1) if sg > 0 else max(lim, c + 1)
                if (lim - x) * sg > 0:
                    pos[ax][v] = lim


GRID = 0.5     # slots between offset samples
KEEP = 0.86    # lines may lean towards each other until this far apart
SWAY = 0.62    # largest offset, in slots


def bend(segs, pos, W):
    """How far each line should stray from dead straight.

    The small-seal curve each run came from is kept as an offset along the run,
    limited in size and slope. Neighbouring lines are solved together, so they
    lean and bow side by side without running into each other.
    Returns {(axis, line position): (positions, offsets)} per line.
    """
    out = {}
    for ax in (0, 1):                      # ax: direction the lines run in
        o = 1 - ax
        allp = np.vstack([g.pts for g in segs])
        span = np.ptp(allp[:, o])
        sc = W[o] / span if span > U else 1 / U
        sc = min(sc, 1 / 14)
        n = int(np.ceil(W[ax] / GRID)) + 1
        X = np.arange(n) * GRID
        lines = {}
        for g in segs:
            if g.ax == ax:
                lines.setdefault(g.c, []).append(g)
        ids = sorted(lines)
        if not ids:
            continue
        N = len(ids) * n
        H = np.zeros((N, N))
        q = np.zeros(N)
        cover = {}
        for li, c in enumerate(ids):
            gs = lines[c]
            xs, dev, wt = [], [], []
            for g in gs:
                a, b = pos[ax][g.a], pos[ax][g.b]
                m = len(g.pts)
                xs.append(np.linspace(a, b, m))
                dev.append(g.pts[:, o] * sc)
                wt.append(np.full(m, max(b - a, 0.3) / m))
            xs, dev, wt = map(np.concatenate, (xs, dev, wt))
            dev = dev - np.average(dev, weights=wt)
            dev = SWAY * np.tanh(dev / SWAY)
            cover[c] = (xs.min() - 0.3, xs.max() + 0.3)
            k = np.clip((xs / GRID).astype(int), 0, n - 2)
            f = xs / GRID - k
            for kk, ff, dd, ww in zip(k, f, dev, wt):
                i, j = li * n + kk, li * n + kk + 1
                H[i, i] += ww * (1 - ff) ** 2
                H[j, j] += ww * ff ** 2
                H[i, j] += ww * ff * (1 - ff)
                H[j, i] += ww * ff * (1 - ff)
                q[i] -= ww * (1 - ff) * dd
                q[j] -= ww * ff * dd
            for t in range(1, n - 1):      # stiffness
                v = np.zeros(3) + [1, -2, 1]
                r = [li * n + t - 1, li * n + t, li * n + t + 1]
                H[np.ix_(r, r)] += 0.5 * np.outer(v, v)
        H[np.arange(N), np.arange(N)] += 0.02
        I, J, V, lo, hi = [], [], [], [], []

        def con(row, l, h):
            for j, v in row:
                I.append(len(lo)); J.append(j); V.append(v)
            lo.append(l); hi.append(h)

        for li, c in enumerate(ids):
            y = pos[o][c]
            a0, a1 = cover[c]
            for t in range(n):
                i = li * n + t
                inn = a0 <= X[t] <= a1
                con([(i, 1)], max(-SWAY, -y - 0.05) if inn else -2, min(SWAY, W[o] - y + 0.05) if inn else 2)
                if t:
                    con([(i, 1), (i - 1, -1)], -0.5 * GRID, 0.5 * GRID)
            for lj, d in enumerate(ids):
                z = pos[o][d]
                if d == c or not (y < z or (y == z and li < lj)):
                    continue
                b0, b1 = cover[d]
                gap = z - y
                if gap > 2.6 or gap < 0.3:
                    continue
                for t in range(n):
                    if max(a0, b0) <= X[t] <= min(a1, b1):
                        i, j = li * n + t, lj * n + t
                        con([(j, 1), (i, -1)], -max(0.0, gap - KEEP), np.inf)
                        w = 0.35 * GRID / gap ** 2
                        H[i, i] += w; H[j, j] += w; H[i, j] -= w; H[j, i] -= w
            for g in segs:                 # loose ends pointing at this line
                if g.ax != o:
                    continue
                x = pos[ax][g.c]
                if not a0 <= x <= a1:
                    continue
                t = min(n - 1, int(round(x / GRID)))
                for free, e in ((g.fa, g.a), (g.fb, g.b)):
                    r = pos[o][e] - y
                    if free and 0.3 < abs(r) < 2:
                        lim = max(0.0, abs(r) - KEEP)
                        con([(li * n + t, 1)], -lim if r < 0 else -2, lim if r > 0 else 2)
        A = sparse.csc_matrix((V, (I, J)), shape=(len(lo), N))
        m = osqp.OSQP()
        m.setup(sparse.triu(sparse.csc_matrix(H)).tocsc(), q, A, np.array(lo), np.array(hi), verbose=False,
                eps_abs=2e-3, eps_rel=2e-3, max_iter=2000)
        x = m.solve(raise_error=False).x
        if x is None or not np.isfinite(x).all():
            continue
        for li, c in enumerate(ids):
            out[ax, round(float(pos[o][c]), 3), cover[c]] = (X, np.clip(x[li * n:(li + 1) * n], -SWAY, SWAY))
    return out


def offset_at(bent, ax, c, xs):
    """Offsets of the line at `c` (running along ax), sampled at xs."""
    mid = float(np.mean(xs))
    best = None
    for (a, y, cv), f in bent.items():
        if a == ax and abs(y - c) < 0.02:
            d = max(cv[0] - mid, mid - cv[1], 0)
            if best is None or d < best[0]:
                best = (d, f)
    return np.interp(xs, *best[1]) if best else np.zeros(len(xs))


def orthogonalise(G, R):
    split_nodes(G, R)
    c = choose(G)
    if c is None:
        return None
    pick, samples, cost = c
    segs, poly, pos = build(G, pick, samples)
    r = layout(segs, pos)
    if r is None:
        return None
    pos, W, bad = r
    bent = bend(segs, pos, W)
    strokes = [np.array([(pos[0][x], pos[1][y]) for x, y in pts]) for _, pts in poly]
    return {'strokes': strokes, 'w': W[0], 'h': W[1], 'bad': bad, 'cost': cost, 'bent': bent}
