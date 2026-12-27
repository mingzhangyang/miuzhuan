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
export function gradNoise(seed) {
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
  const out = new Float32Array(P * P), col = new Int32Array(P), fr = new Float64Array(P);
  for (let x = 0; x < P; x++) { col[x] = (x / step) | 0; fr[x] = x / step - col[x]; }
  for (let y = 0, q = 0; y < P; y++) {
    const j = col[y] * n, fy = fr[y];
    for (let x = 0; x < P; x++, q++) {
      const k = j + col[x], fx = fr[x], a = g[k] + (g[k + 1] - g[k]) * fx, b = g[k + n] + (g[k + n + 1] - g[k + n]) * fx;
      out[q] = a + (b - a) * fy;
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

// Every even way to split n characters into columns (rows when o.order is
// 'ltr'), for faces that are not square. Three characters in two columns read
// 右一左二, the surname on its own.
function splits(n, ltr) {
  const out = [];
  for (let k = 1; k <= n; k++) {
    const base = Math.floor(n / k), extra = n % k;
    const fullFirst = Array.from({ length: k }, (_, i) => base + (i < extra ? 1 : 0));
    const alts = !extra ? [fullFirst] : n === 3 ? [ltr ? fullFirst : fullFirst.slice().reverse()] : [fullFirst, fullFirst.slice().reverse()];
    alts.forEach((spec, i) => out.push({ spec, cost: (extra ? 0.04 : 0) + i * 0.02 }));
  }
  return out;
}

// How far the cells are from the characters' own proportions, 0 when they agree.
function strain(L, chars) {
  let t = 0;
  L.items.forEach((it, i) => {
    const g = chars[i].glyph;
    if (g) t += Math.abs(Math.log((it.cell.w / it.cell.h) / ((g.w + 1) / (g.h + 1))));
  });
  return t / Math.max(1, L.items.length);
}

// chars: [{ch, glyph: {w, h, s}}], glyph null when missing.
// o.box {x, y, w, h} lays the characters out in that rectangle instead of a
// framed square of side o.size; o.order 'ltr' reads in rows, left to right.
export function layoutSeal(chars, o) {
  const n = clamp(chars.length, 1, 9);
  let best = null;
  const plans = o.box ? splits(n, o.order === 'ltr') : COLS[n].map((spec, i) => ({ spec, cost: i * 0.04 }));
  for (const { spec, cost } of plans) {
    const L = arrange(chars, o, spec), score = L.S * (1 - cost - (o.box ? 0.05 * strain(L, chars) : 0));
    if (!best || score > best.score) best = { score, L };
  }
  const L = best.L, rand = rng((o.seed || 1) * 31 + 7);
  for (const it of L.items) if (it.polys.length) it.polys = foldChar(it.polys, it.cell, it.fold, o.folds ?? 0, rand);
  return L;
}

function arrange(chars, o, spec) {
  const n = clamp(chars.length, 1, 9), zhu = o.style !== 'bai', box = o.box, ltr = o.order === 'ltr';
  // a box has no frame of its own; it counts as the face a frame would surround
  const P = box ? Math.sqrt(box.w * box.h) / 0.91 : o.size;
  const list = chars.slice(0, n), grid = !!o.grid;
  const need = list.map(c => c.glyph ? { x: Math.max(c.glyph.w, 1.6) + 1.1, y: Math.max(c.glyph.h, 1.6) + 1.1 } : { x: 4, y: 4 });
  let k = 0;
  const cols = spec.map(rows => Array.from({ length: rows }, () => k++));
  const margin = P * 0.045;
  // no two characters get quite the same room, and their edges don't line up
  // to a ruler; a carved grid keeps its rows level
  const R = rng((o.seed || 1) * 59 + 5), ease = (o.hand ?? 0.5) * (o.flow ?? 0.7);
  const wide = cols.map(() => 1 + 0.2 * ease * (R() * 2 - 1)), tall = list.map(() => 1 + (grid ? 0 : 0.34) * ease * (R() * 2 - 1));
  const slack = list.map(() => [R(), R(), R(), R()].map(v => (grid ? 0.25 : 0.42) * ease * v));
  const build = (S, w) => {
    const fw = zhu && !box ? w * (o.border ?? 1.1) : 0;
    const gap = S - w;
    // 朱文: frame, one gap, strokes. 白文: a red rim about as wide as a gap and a half.
    const edge = box ? (o.pad ?? 1) * (gap * (zhu ? 1.15 : 1.5) + (grid ? S * 0.85 : 0)) + w / 2
      : margin + (zhu ? fw + gap * 1.15 : gap * 1.5 + P * 0.006 + (grid ? S * 0.85 : 0)) + w / 2;
    const gut = (grid ? S * 1.9 : S * 1.12) * (box ? mix(1, o.pad ?? 1, 0.5) : 1);
    const x0 = (box ? box.x : 0) + edge, y0 = (box ? box.y : 0) + edge;
    const iw = (box ? box.w : P) - 2 * edge, ih = (box ? box.h : P) - 2 * edge;
    // columns stand side by side from the right; rows ('ltr') run from the top
    const cws = share(cols.map((ids, c) => wide[c] * Math.max(...ids.map(i => ltr ? need[i].y : need[i].x))), (ltr ? ih : iw) - gut * (cols.length - 1), 1.7);
    const cells = [];
    let at = ltr ? y0 : x0 + iw;
    cols.forEach((ids, ci) => {
      const cw = cws[ci], c0 = ltr ? at : at - cw;
      const hs = share(ids.map(i => (ltr ? need[i].x : need[i].y) * tall[i]), (ltr ? iw : ih) - gut * (ids.length - 1), 1.9);
      let a = ltr ? x0 : y0;
      ids.forEach((i, ri) => {
        const [l, r, t, b] = slack[i].map(v => v * S), x = ltr ? a : c0, y = ltr ? c0 : a;
        cells[i] = { x: x + l, y: y + t, w: (ltr ? hs[ri] : cw) - l - r, h: (ltr ? cw : hs[ri]) - t - b, col: ci, row: ri };
        a += hs[ri] + gut;
      });
      at = ltr ? c0 + cw + gut : c0 - gut;
    });
    // where the outermost ink may reach
    const rim = { x0: x0 - w / 2, x1: x0 + iw + w / 2, y0: y0 - w / 2, y1: y0 + ih + w / 2 };
    return { cells, fw, edge, gut, rim };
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
    // the small-seal bends come back in proportion to o.flow
    const sx = g.w > 0.01 ? r.w / g.w : S, sy = g.h > 0.01 ? r.h / g.h : S;
    const top = Math.min(1.25 * Math.min(sx, sy), 1.7 * S), flow = o.flow ?? 0.7;
    const polys = g.s.map(s => {
      const p = s.map(q => [X(q[0]), Y(q[1])]);
      p.off = runs([s]).map((q, k) => (s.sway ? s.sway[k] : [0, 0]).map(v => v * flow * Math.min(isLevel(q) ? sy : sx, top)));
      return p;
    });
    return { ch: c.ch, cell: r, polys, S: Sc, w: wc, fold: Math.max(Sc, own * 0.8) };
  });
  return { P: box ? o.size : P, zhu, S, w, items, ...geo, margin, grid, cols, ltr };
}

// ---- folding free ends into empty space -------------------------------------

function boxDist(px, py, a, b) {
  const x0 = Math.min(a[0], b[0]), x1 = Math.max(a[0], b[0]), y0 = Math.min(a[1], b[1]), y1 = Math.max(a[1], b[1]);
  return Math.hypot(Math.max(x0 - px, 0, px - x1), Math.max(y0 - py, 0, py - y1));
}

const isLevel = q => Math.abs(q.a[1] - q.b[1]) < Math.abs(q.a[0] - q.b[0]);
const runs = polys => {
  const L = [];
  polys.forEach((s, k) => { for (let i = 0; i < s.length - 1; i++) L.push({ k, i, a: s[i], b: s[i + 1], off: s.off && s.off[i] }); });
  return L;
};

// Free stroke ends bend (once, or in a key pattern when density is high)
// into the emptiest space beside them.
function foldChar(polys, r, S, density, rand) {
  if (density <= 0.01) return polys;
  polys = polys.map(s => { const t = s.map(p => p.slice()); t.off = s.off.slice(); return t; });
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
    const flat = best.path.map(() => [0, 0]);
    if (best.atEnd) { s.push(...best.path); s.off.push(...flat); } else { s.unshift(...best.path.reverse()); s.off.unshift(...flat); }
  }
  return polys;
}

// ---- strokes as distance-field pieces ---------------------------------------

const LUT = 32;
const lutAt = (T, u) => { const v = clamp(u, 0, 1) * LUT, i = Math.min(LUT - 1, v | 0); return T[i] + (T[i + 1] - T[i]) * (v - i); };

// Every run becomes a band around a bent centre line, with its own half-width
// on each side; corners become arcs. Sides next to open space are cut wider so
// the gaps stay even. Ends that rest on another line follow that line's bend.
export function pieces(L, o) {
  const out = [], all = [];
  const R = rng((o.seed || 1) * 97 + 3), hand = o.hand ?? 0.5, swell = o.swell ?? (L.zhu ? 0.35 : 0.8);
  const sgn = () => R() * 2 - 1;
  L.items.forEach((it, ii) => it.polys.forEach((s, k) => {
    const n = s.length, len = i => Math.hypot(s[i + 1][0] - s[i][0], s[i + 1][1] - s[i][1]);
    const loop = n > 4 && Math.hypot(s[0][0] - s[n - 1][0], s[0][1] - s[n - 1][1]) < 0.5;
    const rad = Array(n).fill(0), want = (o.round ?? 0.4) * it.S * 0.95;
    for (let i = loop ? 0 : 1; i < n - 1; i++) {
      const p = i || n - 1;
      rad[i] = Math.min(want * (1 + 0.35 * hand * sgn()), len(p - 1) * (!loop && i === 1 ? 0.9 : 0.46), len(i) * (!loop && i === n - 2 ? 0.9 : 0.46));
    }
    if (loop) rad[n - 1] = rad[0];
    const mine = runs([s]).map((q, i) => {
      const lvl = isLevel(q), rev = lvl ? q.b[0] < q.a[0] : q.b[1] < q.a[1];
      const inA = i > 0 || loop, inB = i < n - 2 || loop;
      const [lo, hi] = rev ? [q.b, q.a] : [q.a, q.b], src = q.off && q.off.length > 1 ? (rev ? q.off.slice().reverse() : q.off) : [0, 0];
      const ax = lvl ? 0 : 1, a = lo[ax], b = hi[ax], l = Math.max(b - a, 1);
      // the hand's own lean, bow and wave on top of the glyph's bend
      const k1 = Math.min(1, l / (2.4 * it.S)) * hand * it.S, lean = 0.115 * sgn() * k1, bow = 0.1 * sgn() * k1, wave = 0.05 * sgn() * k1, ph = R();
      const r0 = (rev ? (inB ? rad[i + 1] : 0) : (inA ? rad[i] : 0)) / l, r1 = (rev ? (inA ? rad[i] : 0) : (inB ? rad[i + 1] : 0)) / l;
      let T = new Float32Array(LUT + 1);
      const m = src.length - 1;
      for (let j = 0; j <= LUT; j++) {
        const u = clamp(j / LUT, r0 && r0 + 2 / LUT, 1 - (r1 && r1 + 2 / LUT)), v = u * m, c = Math.min(m - 1, v | 0), f = v - c;
        const p1 = src[c], p2 = src[c + 1], p0 = c ? src[c - 1] : 2 * p1 - p2, p3 = c + 2 <= m ? src[c + 2] : 2 * p2 - p1;
        T[j] = p1 + 0.5 * f * (p2 - p0 + f * (2 * p0 - 5 * p1 + 4 * p2 - p3 + f * (3 * (p1 - p2) + p3 - p0)))
          + lean * (2 * u - 1) + bow * (4 * u * (1 - u) - 0.67) + wave * Math.sin(6.283 * (u * 1.4 + ph));
      }
      for (let t = 0; t < 2; t++) T = T.map((v, j) => (j && j < LUT ? (T[j - 1] + 2 * v + T[j + 1]) / 4 : v));
      const sw = new Float32Array(LUT + 1), p1 = R() * 6.28, p2 = R() * 6.28, waist = -0.05 + 0.1 * sgn();
      for (let j = 0; j <= LUT; j++) {
        // a run meets the arc of a turn at the arc's own width, or the joint shows
        const u = j / LUT, fade = clamp(Math.min((rev ? inB : inA) ? (u - r0 - 1 / LUT) * 5 : 1, (rev ? inA : inB) ? (1 - r1 - 1 / LUT - u) * 5 : 1), 0, 1);
        sw[j] = 1 + hand * fade * (0.09 * Math.sin(u * 5.1 * Math.min(2, l / (4 * it.S) + 0.5) + p1) + 0.05 * Math.sin(u * 13 + p2) + waist * 4 * u * (1 - u));
      }
      return { ...q, k, ii, it, lvl, rev, T, sw, n, loop, a0: a, b0: b, c: lvl ? lo[1] : lo[0], ax,
        x0: Math.min(q.a[0], q.b[0]), x1: Math.max(q.a[0], q.b[0]), y0: Math.min(q.a[1], q.b[1]), y1: Math.max(q.a[1], q.b[1]) };
    });
    mine.rad = rad;
    all.push(...mine);
    (it.runs ??= []).push(mine);
  }));
  const offAt = (q, v) => lutAt(q.T, (v - q.a0) / Math.max(q.b0 - q.a0, 1));
  // where each run ends once its neighbours have bent
  const rest = (E, q) => {
    let best = null, bd = 1;
    for (const t of all) {
      if (t.ii !== q.ii || t === q || (t.k === q.k && Math.abs(t.i - q.i) < 2) || t.lvl === q.lvl) continue;
      const d = boxDist(E[0], E[1], t.a, t.b);
      if (d < bd) { bd = d; best = t; }
    }
    if (best) return best;
    return all.find(t => t.ii === q.ii && t !== q && t.k !== q.k && boxDist(E[0], E[1], t.a, t.b) < 1) || null;
  };
  for (const it of L.items) for (const mine of it.runs || []) mine.forEach((q, i) => {
    const h = it.w / 2, last = mine.length - 1;
    const end = (E, first) => {
      const nb = first ? (i ? mine[i - 1] : q.loop ? mine[last] : null) : (i < last ? mine[i + 1] : q.loop ? mine[0] : null);
      if (nb) {
        const r = mine.rad[first ? i : i + 1], O = first ? (i ? mine[i - 1].a : mine[last].a) : (i < last ? mine[i + 1].b : mine[0].b), j = q.lvl ? 1 : 0;
        return { shift: offAt(nb, E[nb.ax]), ext: -r, cut: 0, open: false, joint: true, r, in: Math.sign(O[j] - E[j]) };
      }
      const t = rest(E, q);
      if (t) return { shift: t.lvl === q.lvl ? 0 : offAt(t, E[t.ax]), ext: 0, cut: 0, open: false };
      // a free end closes in half an oval, `cap` half-widths long; it reaches a
      // little past a square cut, which would fill its corners as well
      const shift = hand * 0.1 * it.S * sgn(), v = R();
      return { shift, ext: h * mix(0.92, 1.17, v), cap: mix(1.15, 1.4, v), cut: hand * 0.24 * sgn(), open: true };
    };
    let e0 = end(q.a, true), e1 = end(q.b, false);
    if (q.rev) [e0, e1] = [e1, e0];
    if (e0.open && e1.open) e1.cut = 0.4 * e1.cut - 0.6 * e0.cut;   // one lean of the knife, not a wedge
    // no flare on the way into a free end, or it looks like a knob
    const near = Math.ceil(LUT * Math.min(0.5, 2 * it.w / Math.max(q.b0 - q.a0, 1)));
    if (e0.open) for (let j = near - 1; j >= 0; j--) q.sw[j] = Math.min(q.sw[j], q.sw[j + 1]);
    if (e1.open) for (let j = LUT - near + 1; j <= LUT; j++) q.sw[j] = Math.min(q.sw[j], q.sw[j - 1]);
    q.e0 = e0; q.e1 = e1;
  });
  for (const q of all) {
    const w = q.it.w, h = w / 2, gap = L.S - L.w, cap = h * (1 + swell), sides = [];
    const lo = q.lvl ? L.rim.y0 : L.rim.x0, hi = q.lvl ? L.rim.y1 : L.rim.x1;
    for (const sg of [-1, 1]) {
      let room = cap;
      for (let j = 0; j <= 4; j++) { const y = q.c + q.T[j * LUT / 4]; room = Math.min(room, Math.max(sg > 0 ? hi - y : y - lo, h * 0.94)); }
      if (L.grid) {                  // keep clear of the carved grid
        const c = q.it.cell, reach = L.gut / 2 - L.w * 0.3 - gap * 0.7;
        for (let j = 0; j <= 4; j++) {
          const y = q.c + q.T[j * LUT / 4], far = q.lvl ? (sg > 0 ? c.y + c.h : c.y) : (sg > 0 ? c.x + c.w : c.x);
          room = Math.min(room, Math.max(h * 0.86, sg * (far - y) + reach));
        }
      }
      for (const t of all) {
        if (t === q) continue;
        const b0 = q.lvl ? t.x0 : t.y0, b1 = q.lvl ? t.x1 : t.y1;
        const from = Math.max(q.a0, b0), to = Math.min(q.b0, b1);
        if (to - from < (t.lvl === q.lvl ? -h : -h * 0.6)) continue;
        const near = q.lvl ? (sg > 0 ? t.y0 - q.c : q.c - t.y1) : (sg > 0 ? t.x0 - q.c : q.c - t.x1);
        if (near < 1) continue;      // touches or crosses us
        if (t.lvl === q.lvl) {
          let d = Infinity;
          for (let j = 0; j <= 4; j++) { const v = from + (to - from) * j / 4; d = Math.min(d, near + sg * (offAt(t, v) - offAt(q, v))); }
          room = Math.min(room, Math.max(h * 0.86, (d - gap) / 2));
        } else room = Math.min(room, Math.max(h * 0.86, near - sg * offAt(q, t.c) - gap - t.it.w / 2));
      }
      sides.push(room * (1 + hand * 0.12 * sgn()));
    }
    q.side = sides;
  }
  for (const it of L.items) for (const mine of it.runs || []) mine.forEach((q, i) => {
    const { e0, e1 } = q;
    out.push({ t: 0, ii: q.ii, lvl: q.lvl, c: q.c, a: q.a0 + e0.shift, b: q.b0 + e1.shift, T: q.T, sw: q.sw, s0: q.side[0], s1: q.side[1], e0, e1,
      tw: e0.open && e1.open ? hand * 0.14 * sgn() * Math.min(1, (q.b0 - q.a0) / (5 * q.it.w)) : 0 });
    const n = i < mine.length - 1 ? mine[i + 1] : q.loop ? mine[0] : null, r = mine.rad[i + 1];
    if (!n) return;
    const C = q.b, A = q.a, B = n.b;
    const [H, V] = q.lvl ? [q, n] : [n, q];
    const ux = Math.sign(A[0] - C[0]) || Math.sign(B[0] - C[0]), uy = Math.sign(A[1] - C[1]) || Math.sign(B[1] - C[1]);
    // width outside / inside the bend, blended between the two runs
    const so = p => (p.lvl ? (uy > 0 ? p.side[0] : p.side[1]) : (ux > 0 ? p.side[0] : p.side[1]));
    const si = p => (p.lvl ? (uy > 0 ? p.side[1] : p.side[0]) : (ux > 0 ? p.side[1] : p.side[0]));
    const x = C[0] + offAt(V, C[1]), y = C[1] + offAt(H, C[0]);
    // even at r = 0 the outside turns as round as a free end
    out.push({ t: 1, ii: q.ii, cx: x + ux * r, cy: y + uy * r, r, ux, uy, oh: so(H), ov: so(V), ih: si(H), iv: si(V) });
  });
  return out;
}

// The box a piece's field is worked out in, and how far its centre line strays.
export function reach(p, L, pad = 14 + L.S * 0.6) {
  let bx0, bx1, by0, by1, bend = 0;
  if (p.t === 0) {
    for (const v of p.T) bend = Math.max(bend, Math.abs(v));
    const a = p.a - Math.max(p.e0.ext, 0) - pad, b = p.b + Math.max(p.e1.ext, 0) + pad, c0 = p.c - p.s0 - pad - bend, c1 = p.c + p.s1 + pad + bend;
    [bx0, bx1, by0, by1] = p.lvl ? [a, b, c0, c1] : [c0, c1, a, b];
  } else {
    const m = Math.max(p.oh, p.ov) + pad;
    bx0 = Math.min(p.cx, p.cx - p.ux * (p.r + m)); bx1 = Math.max(p.cx, p.cx - p.ux * (p.r + m));
    by0 = Math.min(p.cy, p.cy - p.uy * (p.r + m)); by1 = Math.max(p.cy, p.cy - p.uy * (p.r + m));
    bx0 -= 10; bx1 += 10; by0 -= 10; by1 += 10;
  }
  return { bx0, bx1, by0, by1, bend };
}

// Signed depth inside the strokes (positive inside), evaluated at warped points.
// `win` {x0, y0, w, h} limits it to one part of the face, `list` to some pieces.
// `pad`: how far around each piece to look; see reach.
export function strokeField(L, o, WX, WY, list = pieces(L, o), win = { x0: 0, y0: 0, w: L.P, h: L.P }, pad = undefined) {
  const P = L.P, F = new Float32Array(win.w * win.h).fill(-1e3);
  for (const p of list) {
    const { bend, ...bb } = reach(p, L, pad);
    let { bx0, bx1, by0, by1 } = bb;
    bx0 = Math.max(win.x0, Math.floor(bx0)); by0 = Math.max(win.y0, Math.floor(by0));
    bx1 = Math.min(win.x0 + win.w - 1, Math.ceil(bx1)); by1 = Math.min(win.y0 + win.h - 1, Math.ceil(by1));
    const mid = (p.s0 + p.s1) / 2, cc = p.c + (p.s1 - p.s0) / 2;
    const la = p.t === 0 ? p.a - p.e0.ext : 0, lb = p.t === 0 ? p.b + p.e1.ext : 0;
    const half = (lb - la) / 2, lm = (la + lb) / 2, per = p.t === 0 ? LUT / Math.max(p.b - p.a, 1) : 0;
    if (p.t === 0 && half <= 0) continue;
    for (let y = by0; y <= by1; y++) for (let x = bx0; x <= bx1; x++) {
      const kp = y * P + x, k = (y - win.y0) * win.w + x - win.x0, u = WX[kp], v = WY[kp];
      let d;
      if (p.t === 0) {
        const s = p.lvl ? u : v, q = (s - p.a) * per, i = q < 0 ? 0 : q >= LUT ? LUT - 1 : q | 0, f = clamp(q - i, 0, 1);
        const slope = (p.T[i + 1] - p.T[i]) * per, cs = 1 / Math.sqrt(1 + slope * slope);
        // past the end the band runs on straight
        const t = (p.lvl ? v : u) - cc - p.T[i] - (q - i) * (q < 0 || q > LUT ? 1 : 0) * (p.T[i + 1] - p.T[i]) - (q < 0 || q > LUT ? 0 : f * (p.T[i + 1] - p.T[i]));
        const at = s - lm, hw = mid * (p.sw[i] + (p.sw[i + 1] - p.sw[i]) * f) * (1 + p.tw * at / half);
        const E = at < 0 ? p.e0 : p.e1;
        if (E.joint) {
          // inside the bend, a run wider than the arc reaches the corner itself
          const lat = t + (p.s1 - p.s0) / 2;
          if (Math.abs(at) > half + (lat * E.in > E.r - 3 ? E.r : 0.75)) continue;
          const j = (hw - Math.abs(t)) * cs;
          if (j > F[k]) F[k] = j;
          continue;
        }
        // how far past the end, and how far inside the band's sides
        const ex = (Math.abs(at) + (at < 0 ? -slope : slope) * t) * cs + E.cut * t - half * cs, side = (hw - Math.abs(t)) * cs;
        d = Math.min(-ex, side);
        if (E.open) {
          const ra = Math.min(E.cap * hw, half * cs), rb = hw * cs, ea = (ex + ra) / ra, eb = Math.abs(t) * cs / rb;
          if (ea > 0) { const e = Math.sqrt(ea * ea + eb * eb); d = (1 - e) * e / Math.sqrt(ea * ea / (ra * ra) + eb * eb / (rb * rb)); }
          else d = side;
        }
      } else {
        let du = (p.cx - u) * p.ux, dv = (p.cy - v) * p.uy;     // both positive in the arc's quadrant
        if (du < -2.5 || dv < -2.5) continue;
        du = Math.max(du, 0); dv = Math.max(dv, 0);             // a little straight overlap past it
        const rr = Math.sqrt(du * du + dv * dv) || 1, th = clamp(du / rr, 0, 1);  // 1 at the upright run
        const m = th * th, ho = p.oh + (p.ov - p.oh) * m, hi = p.ih + (p.iv - p.ih) * m;
        d = Math.min(p.r + ho - rr, rr - (p.r - hi));
      }
      if (d > F[k]) F[k] = d;
    }
  }
  easeCorners(F, win.w, win.h, Math.min(L.w * mix(0.16, 0.44, clamp(o.round ?? 0.4, 0, 1)), (L.S - L.w) * 0.6));
  return F;
}

// How far samples lie outside the discs of radius R[k] around the samples (none
// where R is negative), up to `far` steps out; a large number beyond. `want`
// marks the samples to work out, all of them when it is left out.
function outside(R, w, h, far, want) {
  const N = w * h, f = new Float32Array(N).fill(1e3), next = new Int32Array(N + 1), sum = new Int32Array((w + 1) * (h + 1));
  let top = 0;
  for (let k = 0; k < N; k++) if (R[k] > top) top = R[k];
  if (want) {
    // the next wanted sample, and how many there are above and to the left
    next[N] = N;
    for (let k = N - 1; k >= 0; k--) next[k] = want[k] ? k : next[k + 1];
    for (let y = 0, k = 0, q = w + 2; y < h; y++, q++) for (let x = 0, run = 0; x < w; x++, k++, q++) { run += want[k]; sum[q] = sum[q - w - 1] + run; }
  }
  // distances from the middle of a square, looked up instead of worked out
  const M = Math.ceil(top + far), tw = 2 * M + 1, T = new Float64Array(tw * tw);
  for (let j = -M, t = 0; j <= M; j++) for (let i = -M; i <= M; i++, t++) T[t] = Math.sqrt(i * i + j * j);
  for (let y = 0, k = 0; y < h; y++) for (let x = 0; x < w; x++, k++) {
    const v = R[k];
    if (v < 0) continue;
    const s = v + far, m = Math.floor(s), x0 = Math.max(0, x - m), x1 = Math.min(w - 1, x + m), y0 = Math.max(0, y - m), y1 = Math.min(h - 1, y + m);
    const a = y0 * (w + 1), b = (y1 + 1) * (w + 1);
    if (want && sum[b + x1 + 1] - sum[b + x0] - sum[a + x1 + 1] + sum[a + x0] === 0) continue;
    for (let j = y0; j <= y1; j++) {
      const o = (j - y + M) * tw - x + M - j * w;
      if (want) {
        const e = j * w + x1;
        for (let c = next[j * w + x0]; c <= e; c = next[c + 1]) { const d = T[c + o] - v; if (d < f[c]) f[c] = d; }
      } else {
        const i = Math.sqrt(s * s - (j - y) * (j - y)) | 0, e = j * w + Math.min(w - 1, x + i);
        for (let c = j * w + Math.max(0, x - i); c <= e; c++) { const d = T[c + o] - v; if (d < f[c]) f[c] = d; }
      }
    }
  }
  return f;
}

// Rounds every inner corner, where strokes turn, meet or cross, as if the
// ground had been cut with a round tool of radius r: only what its disc can
// reach stays open. Straight edges and outer corners keep still, and between
// lines that are closer together a smaller disc goes through. The disc is moved
// over every `n`th sample, which is plenty for an arc of four steps or more.
function easeCorners(F, w, h, r) {
  if (r < 1.5) return;
  const n = Math.max(1, Math.floor(r / 4)), gw = Math.ceil((w - 1) / n) + 1, gh = Math.ceil((h - 1) / n) + 1, N = gw * gh, q = r / n;
  const V = new Float32Array(N), R = new Float32Array(N), ink = new Uint8Array(N);
  for (let y = 0, k = 0; y < gh; y++) for (let x = 0; x < gw; x++, k++) {
    V[k] = F[Math.min(y * n, h - 1) * w + Math.min(x * n, w - 1)] / n;
    ink[k] = V[k] >= 0 ? 1 : 0; R[k] = V[k] < 1.1 ? V[k] : -1;  // just inside the edge
  }
  // the distance to the ink, then the discs that fit beside it
  const D = outside(R, gw, gh, q + 1.1);
  for (let k = 0; k < N; k++) R[k] = !ink[k] && D[k] >= q && D[k] < q + 1.1 ? D[k] : -1;
  for (let y = 1; y < gh - 1; y++) for (let x = 1; x < gw - 1; x++) {
    const k = y * gw + x;
    if (ink[k] || D[k] < 0.5 || D[k] >= q) continue;
    // midway between two facing edges the distance has a crest without a slope;
    // along the diagonal of a corner it still falls
    const a = D[k + 1] - D[k - 1], b = D[k + gw] - D[k - gw];
    if (a * a + b * b > 1.21) continue;
    for (let j = -gw; j <= gw; j += gw) for (let i = -1; i <= 1; i++) if (!ink[k + j + i]) R[k + j + i] = D[k + j + i];
  }
  // Along a plain edge the disc straight across from it reaches every sample:
  // only the others, in the corners, are worth comparing with all the discs.
  const want = new Uint8Array(N);
  for (let y = 1; y < gh - 1; y++) for (let x = 1; x < gw - 1; x++) {
    const k = y * gw + x, e = ink[k] ? -V[k] : D[k], G = ink[k] ? V : D, s = ink[k] ? -1 : 1;
    if (e >= q || e <= -1 || R[k] >= 0) continue;
    const a = s * (G[k + 1] - G[k - 1]), b = s * (G[k + gw] - G[k - gw]), l = Math.sqrt(a * a + b * b);
    let hit = false;
    if (l > 0.5) for (let m = Math.ceil(q - e); m > 0 && !hit; m--) {
      const i = Math.round(a / l * m), j = Math.round(b / l * m), c = k + j * gw + i;
      hit = x + i >= 0 && x + i < gw && c >= 0 && c < N && R[c] >= 0 && Math.sqrt(i * i + j * j) - R[c] + e < 0.05;
    }
    // and the samples round it, each with the three it is interpolated from
    if (!hit) for (let j = Math.max(0, y - 1); j < Math.min(gh, y + 3); j++) for (let i = Math.max(0, x - 1); i < Math.min(gw, x + 3); i++) want[j * gw + i] = 1;
  }
  const cut = outside(R, gw, gh, 0.32 * q + 2.5, want);
  const lc = new Float64Array(gw), ld = new Float64Array(gw);
  for (let y = 0; y < h; y++) {
    const j = Math.min((y / n) | 0, gh - 2), v = y / n - j, g = j * gw;
    for (let i = 0; i < gw; i++) { lc[i] = n * mix(cut[g + i], cut[g + i + gw], v); ld[i] = 0.32 * r - n * mix(D[g + i], D[g + i + gw], v); }
    for (let i = 0; i < gw - 1; i++) {
      if (!(want[g + i] && want[g + i + 1] && want[g + i + gw] && want[g + i + gw + 1])) continue;
      const c0 = lc[i], c1 = (lc[i + 1] - c0) / n, d0 = ld[i], d1 = (ld[i + 1] - d0) / n;
      // an arc in a square corner is never deeper than 0.3 r
      for (let u = 0, k = y * w + i * n, m = i < gw - 2 ? n : w - i * n; u < m; u++, k++) {
        if (F[k] >= 1) continue;
        const d = Math.min(c0 + c1 * u, d0 + d1 * u);
        if (d > F[k]) F[k] = d;
      }
    }
  }
}

function roundBox(x, y, c, h, r) {
  const dx = Math.abs(x - c) - h + r, dy = Math.abs(y - c) - h + r;
  return r - (dx > 0 && dy > 0 ? Math.hypot(dx, dy) : Math.max(dx, dy));
}

// Depth inside a square whose four sides each lean and bow by up to `amp`:
// stones are squared by hand, and a frame's inside is cut apart from its outside.
function squarish(seed, P, lo, hi, amp) {
  const R = rng(seed * 131 + 17), side = () => {
    const lean = 0.7 * (R() * 2 - 1), bow = 0.6 * (R() * 2 - 1), wave = 0.3 * (R() * 2 - 1), ph = R() * 6.28;
    return Float32Array.from({ length: P + 1 }, (_, i) => {
      const u = clamp((i - lo) / (hi - lo), 0, 1);
      return amp * (lean * (2 * u - 1) + bow * (4 * u * (1 - u) - 0.6) + wave * Math.sin(u * 9 + ph));
    });
  };
  const l = side(), r = side(), t = side(), b = side(), n = hi - lo;
  return (x, y, c, h, rad) => {
    const i = clamp(Math.round(x), 0, P), j = clamp(Math.round(y), 0, P);
    return roundBox(lo + (x - lo - l[j]) * n / (n + r[j] - l[j]), lo + (y - lo - t[i]) * n / (n + b[i] - t[i]), c, h, rad);
  };
}

// ---- the print ----------------------------------------------------------------

export const INKS = {
  zhusha: { name: '朱砂', thin: [214, 74, 50], full: [186, 34, 26], deep: [138, 16, 16] },
  zhubiao: { name: '朱磦', thin: [232, 104, 56], full: [212, 62, 30], deep: [168, 36, 20] },
  chen: { name: '陈年', thin: [176, 82, 62], full: [146, 44, 34], deep: [104, 24, 22] },
  mo: { name: '墨拓', thin: [92, 88, 84], full: [38, 36, 35], deep: [14, 13, 13] },
};

// The carving hand: the whole face leans and wanders a little (WX, WY say where
// each point really came from), and the knife leaves long facets and a fine burr.
export function handField(L, o) {
  const P = L.P, S = L.S, seed = o.seed || 1, hand = o.hand ?? 0.5;
  const n1 = gradNoise(seed * 7 + 1), n2 = gradNoise(seed * 7 + 2), n3 = gradNoise(seed * 7 + 3), n4 = gradNoise(seed * 7 + 4);
  const amp = hand * S * 0.16;
  const wob = (n, x, y) => amp * (n(x / (S * 5.2), y / (S * 5.2)) + 0.42 * n(x / (S * 1.9) + 40, y / (S * 1.9)));
  const WX = coarse(P, 8, (x, y) => x + wob(n1, x, y)), WY = coarse(P, 8, (x, y) => y + wob(n2, x, y));
  const kn = L.w * hand;
  const facet = coarse(P, 4, (x, y) => kn * (0.075 * n3(x / (S * 0.85), y / (S * 0.85)) + 0.045 * n4(x / (S * 0.36), y / (S * 0.36))));
  return { WX, WY, facet };
}

// Fills an ImageData with the finished impression on a transparent ground.
export function printSeal(img, L, o) {
  const P = L.P, D = img.data, seed = o.seed || 1, hand = o.hand ?? 0.5, wear = o.wear ?? 0.35, dry = o.dry ?? 0.4;
  const u = P / 900, S = L.S, w = L.w, N = P * P;
  const n1 = gradNoise(seed * 7 + 1), n2 = gradNoise(seed * 7 + 2), n3 = gradNoise(seed * 7 + 3), n4 = gradNoise(seed * 7 + 4);

  // 1, 2. the strokes, with the wandering hand and the knife's edge
  const { WX, WY, facet } = handField(L, o);
  const F = strokeField(L, o, WX, WY);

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
  const rim = squarish(seed, P, lo, hi, hand * S * 0.3), inn = L.zhu ? squarish(seed + 5, P, lo + L.fw, hi - L.fw, hand * S * 0.13) : null;
  const cells = L.grid ? gridLines(L) : null, gw = L.w * (L.zhu ? 0.3 : 0.26);
  for (let k = 0, y = 0; y < P; y++) for (let x = 0; x < P; x++, k++) {
    const X = WX[k], Y = WY[k], out = rim(X, Y, c, H, rc);
    let v;
    if (L.zhu) {
      const fr = Math.min(out, -inn(X, Y, c, H - L.fw, rc * 0.45));
      v = Math.max(F[k], fr);
      if (cells) for (const g of cells) v = Math.max(v, gw - boxDist(X, Y, g[0], g[1]));
    } else {
      v = Math.min(out, -F[k]);
      if (cells) for (const g of cells) v = Math.min(v, boxDist(X, Y, g[0], g[1]) - gw);
    }
    v += facet[k];
    // worn edges give way more in patches, and mostly towards the rim
    const near = 1 - smooth(0, S * 1.6, out);
    const bite = crumble[k] - 0.86 + 0.4 * wear + 0.55 * patch[k] + 0.22 * near * wear;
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
