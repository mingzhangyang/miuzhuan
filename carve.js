// carve.js: the carved strokes as clean outlines (SVG path data), for pages
// that draw their own seal around them. Same layout, hand and knife as the
// prints in seal.js, without frame, damage or ink.
import { gradNoise, handField, layoutSeal, pieces, reach, strokeField } from './seal.js';

// Closed outlines where a field (w * h samples, row by row) turns positive.
// The positive side is always on the right of the direction of travel, so
// holes run the other way and any fill rule leaves them open.
// Returns [[x0, y0, x1, y1, ...], ...] in samples.
export function contour(F, w, h) {
  const N = w * h, next = new Int32Array(2 * N).fill(-1);
  const at = (x, y) => (x <= 0 || y <= 0 || x >= w - 1 || y >= h - 1 ? Math.min(F[y * w + x], -1e-3) : F[y * w + x]);
  const ink = new Uint8Array(N);
  for (let y = 1; y < h - 1; y++) for (let x = 1, k = y * w + 1; x < w - 1; x++, k++) ink[k] = F[k] > 0 ? 1 : 0;
  for (let y = 0; y < h - 1; y++) for (let x = 0, k = y * w; x < w - 1; x++, k++) {
    const code = ink[k] | ink[k + 1] << 1 | ink[k + w + 1] << 2 | ink[k + w] << 3;
    if (!code || code === 15) continue;
    const sum = code === 5 || code === 10 ? at(x, y) + at(x + 1, y) + at(x + 1, y + 1) + at(x, y + 1) : 0;
    // crossings: top, right, bottom, left
    const T = y * w + x, B = T + w, L = N + y * w + x, R = L + 1;
    switch (code) {
      case 1: next[T] = L; break;
      case 2: next[R] = T; break;
      case 3: next[R] = L; break;
      case 4: next[B] = R; break;
      case 6: next[B] = T; break;
      case 7: next[B] = L; break;
      case 8: next[L] = B; break;
      case 9: next[T] = B; break;
      case 11: next[R] = B; break;
      case 12: next[L] = R; break;
      case 13: next[T] = R; break;
      case 14: next[L] = T; break;
      case 5: if (sum > 0) { next[T] = R; next[B] = L; } else { next[T] = L; next[B] = R; } break;
      default: if (sum > 0) { next[R] = B; next[L] = T; } else { next[R] = T; next[L] = B; }
    }
  }
  const out = [];
  for (let s = 0; s < 2 * N; s++) {
    if (next[s] < 0) continue;
    const loop = [];
    for (let e = s; next[e] >= 0;) {
      const up = e >= N, k = up ? e - N : e, x = k % w, y = (k / w) | 0;
      const p = at(x, y), q = up ? at(x, y + 1) : at(x + 1, y), t = p / (p - q);
      loop.push(up ? x : x + t, up ? y + t : y);
      const n = next[e]; next[e] = -1; e = n;
    }
    if (loop.length >= 6) out.push(loop);
  }
  return out;
}

const area = (p) => { let a = 0; for (let i = 0, j = p.length - 2; i < p.length; j = i, i += 2) a += p[j] * p[i + 1] - p[i] * p[j + 1]; return a / 2; };

// Drops points that lie within `tol` of the line through their neighbours.
export function simplify(p, tol) {
  const n = p.length / 2;
  if (n < 5) return p;
  let far = 0, fd = -1;
  for (let i = 1; i < n; i++) { const d = Math.hypot(p[2 * i] - p[0], p[2 * i + 1] - p[1]); if (d > fd) { fd = d; far = i; } }
  const keep = new Uint8Array(n + 1), todo = [[0, far], [far, n]];
  keep[0] = keep[far] = 1;
  while (todo.length) {
    const [a, b] = todo.pop(), ax = p[2 * a], ay = p[2 * a + 1], q = 2 * (b % n), dx = p[q] - ax, dy = p[q + 1] - ay, l = Math.hypot(dx, dy) || 1;
    let m = -1, md = tol;
    for (let i = a + 1; i < b; i++) { const d = Math.abs((p[2 * i] - ax) * dy - (p[2 * i + 1] - ay) * dx) / l; if (d > md) { md = d; m = i; } }
    if (m > 0) { keep[m] = 1; todo.push([a, m], [m, b]); }
  }
  const out = [];
  for (let i = 0; i < n; i++) if (keep[i]) out.push(p[2 * i], p[2 * i + 1]);
  return out;
}

const num = (v) => String(Math.round(v * 100) / 100);

// Path data (M, L, Z) for loops, after x -> (x - ox) * k.
export function pathData(loops, k = 1, ox = 0, oy = 0) {
  let d = '';
  for (const p of loops) {
    for (let i = 0; i < p.length; i += 2) d += (i ? 'L' : 'M') + num((p[i] - ox) * k) + ' ' + num((p[i + 1] - oy) * k);
    d += 'Z';
  }
  return d;
}

// chars: [{ch, glyph}] as for layoutSeal; o.box {x, y, w, h}: where the ink may
// go, in any unit. o.detail is the number of samples across the box (its
// geometric mean side). See index.d.ts for the rest.
export function carveSeal(chars, o) {
  const b = o.box, list = chars.slice(0, 9);
  if (!list.length || !(b.w > 0 && b.h > 0)) return { glyphs: [], guides: [], rows: [], spacing: 0, stroke: 0 };
  const k = (o.detail ?? 800) / Math.sqrt(b.w * b.h), pad = 24;
  const size = Math.ceil(Math.max(b.w, b.h) * k) + 2 * pad;
  const p = { folds: 0.3, round: 0.4, flow: 0.7, hand: 0.5, weight: 0.62, ...o, size, box: { x: pad, y: pad, w: b.w * k, h: b.h * k } };
  const X = (v) => b.x + (v - pad) / k, Y = (v) => b.y + (v - pad) / k;
  // nothing further from a stroke than the hand and the knife can stray matters
  // to the outline
  const L = layoutSeal(list, p), stray = 6 + L.S * (0.1 + 0.3 * p.hand), { WX, WY, facet } = handField(L, p), all = pieces(L, p);
  const glyphs = L.items.map((it, i) => {
    const cell = { x: X(it.cell.x), y: Y(it.cell.y), w: it.cell.w / k, h: it.cell.h / k };
    const mine = all.filter(q => q.ii === i);
    if (!mine.length) return { ch: it.ch, cell, d: '', cx: cell.x + cell.w / 2, cy: cell.y + cell.h / 2, w: 0, h: 0 };
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const q of mine) { const r = reach(q, L); x0 = Math.min(x0, r.bx0); y0 = Math.min(y0, r.by0); x1 = Math.max(x1, r.bx1); y1 = Math.max(y1, r.by1); }
    x0 = Math.max(0, Math.floor(x0)); y0 = Math.max(0, Math.floor(y0)); x1 = Math.min(size - 1, Math.ceil(x1)); y1 = Math.min(size - 1, Math.ceil(y1));
    const win = { x0, y0, w: x1 - x0 + 1, h: y1 - y0 + 1 }, F = strokeField(L, p, WX, WY, mine, win, stray);
    for (let y = 0, q = 0; y < win.h; y++) for (let x = 0; x < win.w; x++, q++) F[q] += facet[(y + y0) * size + x + x0];
    // specks that no knife would leave
    const loops = contour(F, win.w, win.h).filter(s => Math.abs(area(s)) > 0.06 * it.w * it.w).map(s => simplify(s, 0.14));
    let l = Infinity, t = Infinity, r = -Infinity, m = -Infinity;
    for (const s of loops) for (let j = 0; j < s.length; j += 2) { l = Math.min(l, s[j]); r = Math.max(r, s[j]); t = Math.min(t, s[j + 1]); m = Math.max(m, s[j + 1]); }
    const mx = (l + r) / 2, my = (t + m) / 2;
    return { ch: it.ch, cell, d: pathData(loops, 1 / k, mx, my), cx: X(mx + x0), cy: Y(my + y0), w: (r - l) / k, h: (m - t) / k };
  });
  return { glyphs, guides: guides(L, glyphs, b), rows: L.cols, spacing: L.S / k, stroke: L.w / k };
}

// Lines for a carved grid: between neighbouring characters, out to the box.
function guides(L, glyphs, b) {
  const out = [], cell = (i) => glyphs[i].cell, ltr = L.ltr;
  const near = (c) => (ltr ? c.y : c.x), far = (c) => (ltr ? c.y + c.h : c.x + c.w);
  // the first column stands on the right, the first row on top
  const cuts = L.cols.slice(1).map((ids, i) => {
    const prev = L.cols[i].map(cell), next = ids.map(cell);
    return ltr ? (Math.max(...prev.map(far)) + Math.min(...next.map(near))) / 2 : (Math.min(...prev.map(near)) + Math.max(...next.map(far))) / 2;
  });
  for (const v of cuts) out.push(ltr ? { x1: b.x, y1: v, x2: b.x + b.w, y2: v } : { x1: v, y1: b.y, x2: v, y2: b.y + b.h });
  L.cols.forEach((ids, ci) => {
    const from = ci ? cuts[ci - 1] : ltr ? b.y : b.x + b.w, to = ci < cuts.length ? cuts[ci] : ltr ? b.y + b.h : b.x;
    for (let j = 1; j < ids.length; j++) {
      const p = cell(ids[j - 1]), q = cell(ids[j]);
      const v = ltr ? (p.x + p.w + q.x) / 2 : (p.y + p.h + q.y) / 2;
      out.push(ltr ? { x1: v, y1: from, x2: v, y2: to } : { x1: Math.min(from, to), y1: v, x2: Math.max(from, to), y2: v });
    }
  });
  return out;
}

export { gradNoise };
