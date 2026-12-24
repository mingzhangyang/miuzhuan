// seal.js: lays out 缪篆 glyphs as a Han-style seal and prints it.
//
// A glyph is a set of level/upright strokes in slot units (one slot = the
// distance between neighbouring lines), prepared by scripts/sealdata/.
// The seal is computed as one distance field: strokes, knife marks, chips,
// ink ridge and paper grain all read from the same field, so edges stay clean
// at any size.

export function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const mix = (a, b, t) => a + (b - a) * t;
const smooth = (a, b, v) => { const t = clamp((v - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };

// Gradient noise, about -1..1, one feature per unit.
function gradNoise(seed) {
  const R = rng(seed), P = new Uint8Array(512), gx = new Float32Array(256), gy = new Float32Array(256);
  const p = Array.from({ length: 256 }, (_, i) => i);
  for (let i = 255; i > 0; i--) { const j = Math.floor(R() * (i + 1)); [p[i], p[j]] = [p[j], p[i]]; }
  for (let i = 0; i < 512; i++) P[i] = p[i & 255];
  for (let i = 0; i < 256; i++) { const a = R() * Math.PI * 2; gx[i] = Math.cos(a) * 1.55; gy[i] = Math.sin(a) * 1.55; }
  return (x, y) => {
    const fx0 = Math.floor(x), fy0 = Math.floor(y), i = fx0 & 255, j = fy0 & 255;
    const fx = x - fx0, fy = y - fy0;
    const u = fx * fx * fx * (fx * (fx * 6 - 15) + 10), v = fy * fy * fy * (fy * (fy * 6 - 15) + 10);
    const a = P[P[i] + j], b = P[P[i + 1] + j], c = P[P[i] + j + 1], d = P[P[i + 1] + j + 1];
    const n0 = gx[a] * fx + gy[a] * fy, n1 = gx[b] * (fx - 1) + gy[b] * fy;
    const n2 = gx[c] * fx + gy[c] * (fy - 1), n3 = gx[d] * (fx - 1) + gy[d] * (fy - 1);
    const m0 = n0 + (n1 - n0) * u, m1 = n2 + (n3 - n2) * u;
    return m0 + (m1 - m0) * v;
  };
}

// A slowly varying function sampled every `step` pixels and interpolated.
function coarse(P, step, fn) {
  const n = Math.ceil(P / step) + 2, g = new Float32Array(n * n);
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) g[j * n + i] = fn(i * step, j * step);
  const out = new Float32Array(P * P);
  for (let y = 0; y < P; y++) {
    const v = y / step, j = v | 0, fy = v - j;
    for (let x = 0; x < P; x++) {
      const u = x / step, i = u | 0, fx = u - i, k = j * n + i;
      const a = g[k] + (g[k + 1] - g[k]) * fx, b = g[k + n] + (g[k + n + 1] - g[k + n]) * fx;
      out[y * P + x] = a + (b - a) * fy;
    }
  }
  return out;
}

// ---- layout ----------------------------------------------------------------

// characters per column, right to left; the arrangement that leaves the lines
// the most room wins
const COLS = {
  1: [[1]], 2: [[1, 1], [2]], 3: [[1, 2], [2, 1]], 4: [[2, 2]], 5: [[2, 3], [3, 2], [1, 2, 2], [2, 2, 1]],
  6: [[2, 2, 2], [3, 3]], 7: [[2, 2, 3], [3, 2, 2], [2, 3, 2]], 8: [[3, 3, 2], [2, 3, 3]], 9: [[3, 3, 3]],
};

const share = (vals, total, lim) => {
  const mx = Math.max(...vals), v = vals.map(x => Math.max(x, mx / lim));
  const sum = v.reduce((a, b) => a + b, 0);
  return v.map(x => total * x / sum);
};

// chars: [{ch, glyph: {w, h, s}}], glyph null when missing.
export function layoutSeal(chars, o) {
  let best = null;
  COLS[clamp(chars.length, 1, 9)].forEach((spec, i) => {
    const L = arrange(chars, o, spec), score = L.S * (1 - i * 0.04);
    if (!best || score > best.score) best = { score, L };
  });
  const L = best.L, rand = rng((o.seed || 1) * 31 + 7);
  for (const it of L.items) if (it.polys.length) it.polys = foldChar(it.polys, it.cell, it.fold, o.folds ?? 0, rand);
  return L;
}

function arrange(chars, o, spec) {
  const P = o.size, n = clamp(chars.length, 1, 9), zhu = o.style !== 'bai';
  const list = chars.slice(0, n), grid = !!o.grid;
  const need = list.map(c => c.glyph ? { x: Math.max(c.glyph.w, 1.6) + 1.1, y: Math.max(c.glyph.h, 1.6) + 1.1 } : { x: 4, y: 4 });
  let k = 0;
  const cols = spec.map(rows => Array.from({ length: rows }, () => k++));
  const margin = P * 0.045;
  const build = (S, w) => {
    const fw = zhu ? w * (o.border ?? 1.1) : 0;
    const gap = S - w;
    // 朱文: frame, one gap, strokes. 白文: a red rim about as wide as a gap and a half.
    const edge = margin + (zhu ? fw + gap * 1.15 : gap * 1.5 + P * 0.006 + (grid ? S * 0.85 : 0)) + w / 2;
    const inner = P - 2 * edge, gut = grid ? S * 1.9 : S * 1.12;
    const cws = share(cols.map(ids => Math.max(...ids.map(i => need[i].x))), inner - gut * (cols.length - 1), 1.7);
    const cells = [];
    let xr = edge + inner;
    cols.forEach((ids, ci) => {
      const cw = cws[ci], x = xr - cw;
      const hs = share(ids.map(i => need[i].y), inner - gut * (ids.length - 1), 1.9);
      let y = edge;
      ids.forEach((i, ri) => { cells[i] = { x, y, w: cw, h: hs[ri], col: ci, row: ri }; y += hs[ri] + gut; });
      xr = x - gut;
    });
    return { cells, fw, edge, gut, inner };
  };
  const spacing = (g, r) => Math.min(g.w > 0.5 ? r.w / g.w : r.w, g.h > 0.5 ? r.h / g.h : r.h);
  let S = P * 0.07, w = S * o.weight, geo;
  for (let pass = 0; pass < 6; pass++) {
    geo = build(S, w);
    const own = list.map((c, i) => c.glyph ? spacing(c.glyph, geo.cells[i]) : Infinity).filter(Number.isFinite).sort((a, b) => a - b);
    const cell = Math.min(...geo.cells.map(c => Math.min(c.w, c.h)));
    const s = own.length ? Math.min(own[0] * 1.02, cell / 3.6, P * 0.1) : P * 0.07;
    S = mix(S, s, 0.8);
    w = S * o.weight;
  }
  geo = build(S, w);
  const items = list.map((c, i) => {
    const r = geo.cells[i], g = c.glyph;
    if (!g) return { ch: c.ch, cell: r, polys: [], missing: true, S, w };
    const own = Math.min(spacing(g, r), S * 1.7);
    const Sc = Math.max(S * 0.9, mix(S, own, 0.8));
    // open characters are cut a little bolder, as on Han seals
    const wc = w * mix(1, own / S, zhu ? 0.35 : 0.55);
    const X = v => r.x + (g.w > 0.01 ? v / g.w : 0.5) * r.w, Y = v => r.y + (g.h > 0.01 ? v / g.h : 0.5) * r.h;
    const polys = g.s.map(s => s.map(p => [X(p[0]), Y(p[1])]));
    return { ch: c.ch, cell: r, polys, S: Sc, w: wc, fold: Math.max(Sc, own * 0.8) };
  });
  return { P, zhu, S, w, items, ...geo, margin, grid, cols };
}

// ---- folding free ends into empty space -------------------------------------

function boxDist(px, py, a, b) {
  const x0 = Math.min(a[0], b[0]), x1 = Math.max(a[0], b[0]), y0 = Math.min(a[1], b[1]), y1 = Math.max(a[1], b[1]);
  return Math.hypot(Math.max(x0 - px, 0, px - x1), Math.max(y0 - py, 0, py - y1));
}

const runs = polys => {
  const L = [];
  polys.forEach((s, k) => { for (let i = 0; i < s.length - 1; i++) L.push({ k, i, a: s[i], b: s[i + 1] }); });
  return L;
};

// Free stroke ends bend (once, or in a key pattern when density is high)
// into the emptiest space beside them.
function foldChar(polys, r, S, density, rand) {
  if (density <= 0.01) return polys;
  polys = polys.map(s => s.map(p => p.slice()));
  const g = S / 3, minD = S * 0.9;
  const inside = (x, y) => x > r.x - 1 && x < r.x + r.w + 1 && y > r.y - 1 && y < r.y + r.h + 1;
  const free = (L, P, d, skip, extra) => {
    let len = 0;
    for (let t = g; t < r.w + r.h; t += g) {
      const x = P[0] + d[0] * t, y = P[1] + d[1] * t;
      if (!inside(x, y)) break;
      let ok = true;
      for (const s of L) if (s !== skip && boxDist(x, y, s.a, s.b) < minD) { ok = false; break; }
      if (ok && extra) for (const e of extra) if (boxDist(x, y, e[0], e[1]) < minD) { ok = false; break; }
      if (!ok) break;
      len = t;
    }
    return len;
  };
  // An end walled in on all four sides (the bar in 日) keeps its shape.
  const boxed = (L, E) => {
    let l = 0, h = 0, t = 0, b = 0;
    for (const { a, b: c } of L) {
      const x0 = Math.min(a[0], c[0]), x1 = Math.max(a[0], c[0]), y0 = Math.min(a[1], c[1]), y1 = Math.max(a[1], c[1]);
      if (y0 <= E[1] && E[1] <= y1) { if (x1 < E[0] - 1) l = 1; if (x0 > E[0] + 1) h = 1; }
      if (x0 <= E[0] && E[0] <= x1) { if (y1 < E[1] - 1) t = 1; if (y0 > E[1] + 1) b = 1; }
    }
    return l + h + t + b === 4;
  };
  const maxIter = Math.round(1 + density * 14), minLen = S * mix(2.4, 1.0, density);
  for (let it = 0; it < maxIter; it++) {
    const L = runs(polys);
    let best = null;
    polys.forEach((s, k) => {
      if (s.length > 2 + Math.round(density * 5)) return;
      for (const atEnd of [false, true]) {
        const E = atEnd ? s[s.length - 1] : s[0], F = atEnd ? s[s.length - 2] : s[1];
        const own = L.find(q => q.k === k && q.i === (atEnd ? s.length - 2 : 0));
        if (L.some(q => q !== own && boxDist(E[0], E[1], q.a, q.b) < S * 0.6)) continue;
        if (density < 0.75 && boxed(L, E)) continue;
        const l0 = Math.hypot(E[0] - F[0], E[1] - F[1]) || 1, d = [(E[0] - F[0]) / l0, (E[1] - F[1]) / l0];
        for (const sg of [1, -1]) {
          const p = [-d[1] * sg, d[0] * sg], l1 = free(L, E, p, own);
          if (l1 < minLen) continue;
          const C = [E[0] + p[0] * l1, E[1] + p[1] * l1];
          let path = [C], len = l1;
          if (density > 0.55 && l1 > S * 1.6) {
            const back = [-d[0], -d[1]], l2 = free(L, C, back, own, [[E, C]]);
            if (l2 > S * 1.2) { path.push([C[0] + back[0] * l2, C[1] + back[1] * l2]); len += l2; }
          }
          const score = len * (0.8 + rand() * 0.4);
          if (!best || score > best.score) best = { score, k, atEnd, path };
        }
      }
    });
    if (!best) break;
    const s = polys[best.k];
    if (best.atEnd) s.push(...best.path); else s.unshift(...best.path.reverse());
  }
  return polys;
}

// ---- strokes as distance-field pieces ---------------------------------------

// Every run becomes a box with its own half-width on each side; corners become
// arcs. Sides next to open space are cut wider so the gaps stay even.
function pieces(L, o) {
  const out = [], all = [];
  const R = rng((o.seed || 1) * 97 + 3), hand = o.hand ?? 0.5, swell = o.swell ?? (L.zhu ? 0.35 : 0.8);
  L.items.forEach((it, ii) => runs(it.polys).forEach(q => {
    const lvl = Math.abs(q.a[1] - q.b[1]) < Math.abs(q.a[0] - q.b[0]);
    all.push({ ...q, ii, it, lvl, x0: Math.min(q.a[0], q.b[0]), x1: Math.max(q.a[0], q.b[0]), y0: Math.min(q.a[1], q.b[1]), y1: Math.max(q.a[1], q.b[1]) });
  }));
  const lo = L.edge - L.w / 2, hi = L.P - lo;
  for (const q of all) {
    const w = q.it.w, h = w / 2, gap = L.S - L.w, cap = h * (1 + swell), sides = [];
    for (const sg of [-1, 1]) {
      const c = q.lvl ? q.y0 : q.x0, a0 = q.lvl ? q.x0 : q.y0, a1 = q.lvl ? q.x1 : q.y1;
      let room = cap;
      const wall = sg > 0 ? hi - c : c - lo;
      room = Math.min(room, Math.max(wall, h));
      for (const t of all) {
        if (t === q) continue;
        const b0 = q.lvl ? t.x0 : t.y0, b1 = q.lvl ? t.x1 : t.y1;
        if (Math.min(a1, b1) - Math.max(a0, b0) < (t.lvl === q.lvl ? -h : -h * 0.6)) continue;
        const near = q.lvl ? (sg > 0 ? t.y0 - c : c - t.y1) : (sg > 0 ? t.x0 - c : c - t.x1);
        if (near < 1) continue;      // touches or crosses us
        if (t.lvl === q.lvl) room = Math.min(room, Math.max(h * 0.9, (near - gap) / 2));
        else room = Math.min(room, Math.max(h * 0.9, near - gap - t.it.w / 2));
      }
      sides.push(room * (1 + hand * 0.09 * (R() * 2 - 1)));
    }
    q.side = sides;
  }
  const touch = (E, k, ii) => {
    for (const t of all) {
      if (t.ii !== ii || t.k === k) continue;
      if (boxDist(E[0], E[1], t.a, t.b) < 1) return true;
    }
    return false;
  };
  for (const it of L.items) {
    const ii = L.items.indexOf(it);
    it.polys.forEach((s, k) => {
      const mine = all.filter(q => q.ii === ii && q.k === k);
      const rad = [];
      for (let i = 1; i < s.length - 1; i++) {
        const a = Math.hypot(s[i][0] - s[i - 1][0], s[i][1] - s[i - 1][1]), b = Math.hypot(s[i][0] - s[i + 1][0], s[i][1] - s[i + 1][1]);
        rad[i] = Math.min((o.round ?? 0.4) * it.S * 0.95, a * (i === 1 ? 0.95 : 0.48), b * (i === s.length - 2 ? 0.95 : 0.48));
      }
      mine.forEach((q, i) => {
        const dir = q.lvl ? Math.sign(q.b[0] - q.a[0]) : Math.sign(q.b[1] - q.a[1]);
        const len = q.lvl ? q.x1 - q.x0 : q.y1 - q.y0, h = it.w / 2;
        const end = (at, first) => {
          const inner = first ? i > 0 : i < mine.length - 1;
          if (inner) {
            const j = first ? i : i + 1, o2 = first ? s[j - 1] : s[j + 1], ax = q.lvl ? 1 : 0;
            return { ext: -rad[j], cut: 0, open: false, joint: rad[j] >= 0.5, r: rad[j], in: Math.sign(o2[ax] - s[j][ax]) };
          }
          return touch(at, k, ii) ? { ext: 0, cut: 0, open: false }
            : { ext: h * mix(0.85, 1.1, R()), cut: hand * 0.32 * (R() * 2 - 1), open: true };
        };
        let e0 = end(q.a, true), e1 = end(q.b, false);
        if (dir < 0) [e0, e1] = [e1, e0];
        out.push({ t: 0, lvl: q.lvl, c: q.lvl ? q.y0 : q.x0, a: q.lvl ? q.x0 : q.y0, b: q.lvl ? q.x1 : q.y1,
          s0: q.side[0], s1: q.side[1], e0, e1, tw: hand * 0.12 * h * (R() * 2 - 1), len });
        if (i < mine.length - 1) {
          const n = mine[i + 1], C = s[i + 1], r = rad[i + 1];
          if (r < 0.5) return;
          const A = s[i], B = s[i + 2];
          const ux = Math.sign(A[0] - C[0]) || Math.sign(B[0] - C[0]), uy = Math.sign(A[1] - C[1]) || Math.sign(B[1] - C[1]);
          // width outside / inside the bend, blended between the two runs
          const so = p => (p.lvl ? (uy > 0 ? p.side[0] : p.side[1]) : (ux > 0 ? p.side[0] : p.side[1]));
          const si = p => (p.lvl ? (uy > 0 ? p.side[1] : p.side[0]) : (ux > 0 ? p.side[1] : p.side[0]));
          const [H, V] = q.lvl ? [q, n] : [n, q];
          out.push({ t: 1, cx: C[0] + ux * r, cy: C[1] + uy * r, r, ux, uy, oh: so(H), ov: so(V), ih: si(H), iv: si(V) });
        }
      });
    });
  }
  return out;
}

// Signed depth inside the strokes (positive inside), evaluated at warped points.
function strokeField(L, o, WX, WY) {
  const P = L.P, F = new Float32Array(P * P).fill(-1e3);
  const kr = L.w * 0.5 * clamp(o.round ?? 0.4, 0, 1) * 0.7;   // softness of the cut ends' corners
  const fil = L.w * 0.16 * (0.4 + (o.round ?? 0.4));          // fillet where strokes meet
  for (const p of pieces(L, o)) {
    let bx0, bx1, by0, by1;
    const pad = 14 + L.S * 0.6;
    if (p.t === 0) {
      const a = p.a - Math.max(p.e0.ext, 0) - pad, b = p.b + Math.max(p.e1.ext, 0) + pad, c0 = p.c - p.s0 - pad, c1 = p.c + p.s1 + pad;
      [bx0, bx1, by0, by1] = p.lvl ? [a, b, c0, c1] : [c0, c1, a, b];
    } else {
      const m = Math.max(p.oh, p.ov) + pad;
      bx0 = Math.min(p.cx, p.cx - p.ux * (p.r + m)); bx1 = Math.max(p.cx, p.cx - p.ux * (p.r + m));
      by0 = Math.min(p.cy, p.cy - p.uy * (p.r + m)); by1 = Math.max(p.cy, p.cy - p.uy * (p.r + m));
      bx0 -= 10; bx1 += 10; by0 -= 10; by1 += 10;
    }
    bx0 = Math.max(0, Math.floor(bx0)); by0 = Math.max(0, Math.floor(by0));
    bx1 = Math.min(P - 1, Math.ceil(bx1)); by1 = Math.min(P - 1, Math.ceil(by1));
    const mid = (p.s0 + p.s1) / 2, cc = p.c + (p.s1 - p.s0) / 2;
    const la = p.t === 0 ? p.a - p.e0.ext : 0, lb = p.t === 0 ? p.b + p.e1.ext : 0;
    const half = (lb - la) / 2, lm = (la + lb) / 2;
    for (let y = by0; y <= by1; y++) for (let x = bx0; x <= bx1; x++) {
      const k = y * P + x, u = WX[k], v = WY[k];
      let d;
      if (p.t === 0) {
        const s = p.lvl ? u : v, t = (p.lvl ? v : u) - cc;
        if (half <= 0) continue;
        const at = s - lm, hw = mid + p.tw * at / half;
        const E = at < 0 ? p.e0 : p.e1, cut = E.cut, open = E.open;
        if (E.joint) {
          // inside the bend, a run wider than the arc reaches the corner itself
          const lat = (p.lvl ? v : u) - p.c;
          if (Math.abs(at) > half + (lat * E.in > E.r - 0.75 ? E.r : 0.75)) continue;
          const j = hw - Math.abs(t);
          if (j > F[k]) F[k] = F[k] <= -900 ? j : Math.max(F[k], j);
          continue;
        }
        const kk = open ? Math.min(kr, hw * 0.9) : 0;
        const ex = Math.abs(at) + cut * t - half + kk, ey = Math.abs(t) - hw + kk;
        d = kk - (ex > 0 && ey > 0 ? Math.sqrt(ex * ex + ey * ey) : Math.max(ex, ey));
      } else {
        const du = (p.cx - u) * p.ux, dv = (p.cy - v) * p.uy;   // both positive in the arc's quadrant
        if (du < -0.75 || dv < -0.75) continue;
        const rr = Math.sqrt(du * du + dv * dv) || 1, th = clamp(du / rr, 0, 1);  // 1 at the upright run
        const m = th * th, ho = p.oh + (p.ov - p.oh) * m, hi = p.ih + (p.iv - p.ih) * m;
        d = Math.min(p.r + ho - rr, rr - (p.r - hi));
      }
      const f = F[k];
      if (f <= -900) F[k] = d;
      else {                                                     // smooth union
        const h = Math.max(fil - Math.abs(f - d), 0) / fil;
        F[k] = Math.max(f, d) + h * h * fil * 0.25;
      }
    }
  }
  return F;
}

function roundBox(x, y, c, h, r) {
  const dx = Math.abs(x - c) - h + r, dy = Math.abs(y - c) - h + r;
  return r - (dx > 0 && dy > 0 ? Math.hypot(dx, dy) : Math.max(dx, dy));
}

// ---- the print ----------------------------------------------------------------

export const INKS = {
  zhusha: { name: '朱砂', thin: [214, 74, 50], full: [186, 34, 26], deep: [138, 16, 16] },
  zhubiao: { name: '朱磦', thin: [232, 104, 56], full: [212, 62, 30], deep: [168, 36, 20] },
  chen: { name: '陈年', thin: [176, 82, 62], full: [146, 44, 34], deep: [104, 24, 22] },
  mo: { name: '墨拓', thin: [92, 88, 84], full: [38, 36, 35], deep: [14, 13, 13] },
};

// Fills an ImageData with the finished impression on a transparent ground.
export function printSeal(img, L, o) {
  const P = L.P, D = img.data, seed = o.seed || 1, hand = o.hand ?? 0.5, wear = o.wear ?? 0.35, dry = o.dry ?? 0.4;
  const u = P / 900, S = L.S, w = L.w, N = P * P;
  const n1 = gradNoise(seed * 7 + 1), n2 = gradNoise(seed * 7 + 2), n3 = gradNoise(seed * 7 + 3), n4 = gradNoise(seed * 7 + 4);

  // 1. the hand: the whole face leans and wanders a little
  const amp = hand * S * 0.16;
  const wob = (n, x, y) => amp * (n(x / (S * 5.2), y / (S * 5.2)) + 0.42 * n(x / (S * 1.9) + 40, y / (S * 1.9)));
  const WX = coarse(P, 8, (x, y) => x + wob(n1, x, y)), WY = coarse(P, 8, (x, y) => y + wob(n2, x, y));
  const F = strokeField(L, o, WX, WY);

  // 2. knife edge: longer facets plus a fine burr
  const kn = w * hand;
  const facet = coarse(P, 4, (x, y) => kn * (0.075 * n3(x / (S * 0.85), y / (S * 0.85)) + 0.045 * n4(x / (S * 0.36), y / (S * 0.36))));

  // 3. damage: broken corners and rim, chips, a hairline crack
  const R = rng(seed * 53 + 11), m = L.margin, lo = m, hi = P - m;
  const hits = [];
  const nh = Math.round(wear * wear * 16 + wear * 9);
  for (let i = 0; i < nh; i++) {
    const side = Math.floor(R() * 4), corner = R() < 0.35, t = corner ? (R() < 0.5 ? R() * 0.06 : 1 - R() * 0.06) : R();
    const a = lo + (hi - lo) * t, off = -S * 0.12 + R() * S * 0.2;
    const p = side === 0 ? [a, lo + off] : side === 1 ? [a, hi - off] : side === 2 ? [lo + off, a] : [hi - off, a];
    const big = (corner ? 1.5 : 1) * (0.25 + R() * R() * 1.5) * S * (0.35 + wear * 0.75);
    const along = 1 + R() * 1.6;
    hits.push({ x: p[0], y: p[1], rx: side < 2 ? big * along : big, ry: side < 2 ? big : big * along });
  }
  const ni = Math.round(wear * 8 * R());
  for (let i = 0; i < ni; i++) {
    const r = S * (0.12 + R() * R() * 0.4) * (0.4 + wear);
    hits.push({ x: lo + R() * (hi - lo), y: lo + R() * (hi - lo), rx: r * (1 + R()), ry: r * (1 + R()) });
  }
  const crack = wear > 0.55 ? { a: R() * Math.PI, x: P * (0.3 + R() * 0.4), y: P * (0.3 + R() * 0.4), w: u * 5 * (wear - 0.5) } : null;
  const crumble = coarse(P, 3, (x, y) => n1(x / (S * 0.42) + 70, y / (S * 0.42)) + 0.55 * n2(x / (S * 0.17), y / (S * 0.17) + 30));
  const patch = coarse(P, 8, (x, y) => n3(x / (S * 3.1) + 9, y / (S * 3.1) + 5));
  const hurt = new Float32Array(N).fill(1e3);
  for (const h of hits) {
    const px = h.rx * 2 + 4, py = h.ry * 2 + 4, rm = Math.min(h.rx, h.ry);
    for (let y = Math.max(0, h.y - py | 0); y < Math.min(P, h.y + py); y++) for (let x = Math.max(0, h.x - px | 0); x < Math.min(P, h.x + px); x++) {
      const k = y * P + x, d = (Math.hypot((x - h.x) / h.rx, (y - h.y) / h.ry) - 1) * rm + crumble[k] * rm * 0.5;
      if (d < hurt[k]) hurt[k] = d;
    }
  }

  // 4. red field: positive where the stone carries ink
  const c = P / 2, H = c - m, rc = S * (0.12 + 0.3 * (o.round ?? 0.4)) + wear * S * 0.3;
  const red = new Float32Array(N);
  const cells = L.grid ? gridLines(L) : null, gw = L.w * (L.zhu ? 0.3 : 0.26);
  for (let k = 0, y = 0; y < P; y++) for (let x = 0; x < P; x++, k++) {
    const X = WX[k], Y = WY[k], out = roundBox(X, Y, c, H, rc);
    let v;
    if (L.zhu) {
      const fr = Math.min(out, L.fw - roundBox(X, Y, c, H, rc) );
      v = Math.max(F[k], fr);
      if (cells) for (const g of cells) v = Math.max(v, gw - boxDist(X, Y, g[0], g[1]));
    } else {
      v = Math.min(out, -F[k]);
      if (cells) for (const g of cells) v = Math.min(v, boxDist(X, Y, g[0], g[1]) - gw);
    }
    v += facet[k];
    // worn edges give way more in patches, and mostly towards the rim
    const rim = 1 - smooth(0, S * 1.6, out);
    const bite = crumble[k] - 0.86 + 0.4 * wear + 0.55 * patch[k] + 0.22 * rim * wear;
    if (bite > 0) v -= bite * w * (0.08 + wear * 0.7);
    if (hurt[k] < 900) v = Math.min(v, hurt[k]);
    if (crack) {
      const t = (x - crack.x) * Math.sin(crack.a) - (y - crack.y) * Math.cos(crack.a) + S * 0.9 * patch[k] + crumble[k] * u * 4;
      v = Math.min(v, Math.abs(t) - crack.w * (1 + 0.8 * crumble[k]));
    }
    red[k] = v;
  }

  // 5. ink: pressed out to a ridge at the edges, thin where pressure was low,
  //    broken up by the paper's grain
  const ink = INKS[o.ink] || INKS.zhusha, ga = R() * Math.PI * 2;
  const press = coarse(P, 10, (x, y) => 0.55 * n1(x / (P * 0.33) + 3, y / (P * 0.33)) + 0.35 * n2(x / (P * 0.12), y / (P * 0.12) + 8)
    + 0.5 * ((x / P - 0.5) * Math.cos(ga) + (y / P - 0.5) * Math.sin(ga)));
  const clot = coarse(P, 2, (x, y) => 0.7 * n3(x / (15 * u) + 20, y / (15 * u)) + 0.5 * n4(x / (6.5 * u), y / (6.5 * u) + 44));
  const g1 = gradNoise(seed * 3 + 90), g2 = gradNoise(seed * 3 + 91);
  const aa = Math.max(0.6, 0.7 * u), rs = 2.1 * u, flow = 0.75 * u;
  for (let k = 0, y = 0; y < P; y++) for (let x = 0; x < P; x++, k++) {
    const v0 = red[k], q = k * 4;
    if (v0 < -3 * u) { D[q + 3] = 0; continue; }
    // paper grain: fine tooth plus stretched fibres
    const xu = x / u, yu = y / u;
    const tooth = g1(xu / 2.3, yu / 2.3) * 0.6 + g2(xu / 5.5, yu / 4.6) * 0.5;
    const fibre = g2(xu / 19 + yu / 70, yu / 3.4 - xu / 60) * 0.5 + g1(xu / 3.6 + yu / 50, yu / 23 + 60) * 0.35;
    const pr = press[k];
    const v = v0 + flow * (tooth + 0.6 * pr);
    let cov = smooth(-aa, aa, v);
    if (cov <= 0) { D[q + 3] = 0; continue; }
    const clump = clot[k];
    const ridge = Math.exp(-((v - rs) * (v - rs)) / (2 * rs * rs)) * clamp(0.65 + 0.9 * clump + 0.5 * pr, 0.1, 1.5);
    const inner = smooth(rs, rs + w * 0.55, v);
    let d = 0.83 + 0.2 * ridge - 0.04 * inner + 0.22 * pr + (0.08 + 0.12 * dry) * clump + (0.06 + dry * 0.2) * tooth + (0.03 + dry * 0.16) * fibre - 0.1 * dry;
    // starved spots: tiny holes where grain, low pressure and dry ink coincide
    const hole = 0.5 * tooth + 0.5 * fibre - 0.5 * clump - 0.45 * pr + 0.1 * inner - 0.3 * ridge - (1.12 - 0.78 * dry);
    if (hole > 0) { const t = smooth(0, 0.16, hole); d *= 1 - 0.85 * t; cov *= 1 - 0.8 * t; }
    d = clamp(d, 0.08, 1.35);
    const a = d < 0.85 ? ink.thin : ink.full, b = d < 0.85 ? ink.full : ink.deep;
    const t = d < 0.85 ? smooth(0.2, 0.85, d) : clamp((d - 0.85) / 0.6, 0, 1);
    D[q] = mix(a[0], b[0], t); D[q + 1] = mix(a[1], b[1], t); D[q + 2] = mix(a[2], b[2], t);
    D[q + 3] = 255 * cov * clamp(0.62 + 0.46 * d, 0, 1);
  }
  return img;
}

function gridLines(L) {
  const lo = L.zhu ? L.margin + L.fw / 2 : L.edge - L.w / 2 - L.gut * 0.42, hi = L.P - lo, out = [];
  if (!L.zhu) out.push([[lo, lo], [hi, lo]], [[lo, hi], [hi, hi]], [[lo, lo], [lo, hi]], [[hi, lo], [hi, hi]]);
  L.cols.forEach((ids, ci) => {
    const c = L.items[ids[0]].cell, x = c.x - L.gut / 2;
    const xl = ci < L.cols.length - 1 ? x : lo, xr = ci ? c.x + c.w + L.gut / 2 : hi;
    if (ci < L.cols.length - 1) out.push([[x, lo], [x, hi]]);
    ids.slice(1).forEach(i => { const y = L.items[i].cell.y - L.gut / 2; out.push([[xl, y], [xr, y]]); });
  });
  return out;
}

// 宣纸: warm ground, cloudy pulp, scattered long fibres.
export function drawPaper(ctx, W, H, seed = 5) {
  const img = ctx.createImageData(W, H), D = img.data, u = Math.max(W, H) / 900;
  const a = gradNoise(seed + 1), b = gradNoise(seed + 2), R = rng(seed);
  for (let y = 0, q = 0; y < H; y++) for (let x = 0; x < W; x++, q += 4) {
    const X = x / u, Y = y / u;
    const v = 2.6 * a(X / 160, Y / 160) + 1.9 * b(X / 34, Y / 34) + 2.2 * a(X / 2.4, Y / 2.4) + 1.6 * b(X / 26 + Y / 90, Y / 2.6);
    D[q] = 244 + v; D[q + 1] = 238 + v; D[q + 2] = 225 + v * 1.1; D[q + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  ctx.lineCap = 'round';
  for (let i = 0; i < 170; i++) {
    const x = R() * W, y = R() * H, l = (20 + R() * 90) * u, t = R() * Math.PI * 2, k = (R() - 0.5) * 1.6;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.quadraticCurveTo(x + Math.cos(t) * l / 2, y + Math.sin(t) * l / 2, x + Math.cos(t + k) * l, y + Math.sin(t + k) * l);
    ctx.lineWidth = (0.5 + R() * 0.9) * u;
    ctx.strokeStyle = R() < 0.6 ? `rgba(255,253,246,${0.25 + R() * 0.3})` : `rgba(150,128,92,${0.05 + R() * 0.09})`;
    ctx.stroke();
  }
}

// Full render into a canvas (transparent ground).
export function renderSeal(canvas, chars, o) {
  const P = o.size;
  canvas.width = P; canvas.height = P;
  const ctx = canvas.getContext('2d'), L = layoutSeal(chars, o), img = ctx.createImageData(P, P);
  printSeal(img, L, o);
  ctx.putImageData(img, 0, 0);
  return L;
}
