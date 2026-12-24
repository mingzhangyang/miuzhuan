// seal.js: draws Chinese characters in a 缪篆-like seal style from stroke medians.
// Steps: straighten each stroke into horizontal/vertical runs, spread the lines
// evenly so the character fills its cell, fold free stroke ends into empty space,
// then lay the characters out as a seal (朱文 or 白文) and add worn edges.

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

const hyp = (a, b) => Math.hypot(b[0] - a[0], b[1] - a[1]);

function segDist(p, a, b) {
  const dx = b[0] - a[0], dy = b[1] - a[1];
  const l2 = dx * dx + dy * dy;
  let t = l2 ? ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l2 : 0;
  t = t < 0 ? 0 : t > 1 ? 1 : t;
  return Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy);
}

function simplify(pts, eps) {
  if (pts.length < 3) return pts.slice();
  const a = pts[0], b = pts[pts.length - 1];
  let dmax = 0, idx = 0;
  for (let i = 1; i < pts.length - 1; i++) {
    const d = segDist(pts[i], a, b);
    if (d > dmax) { dmax = d; idx = i; }
  }
  if (dmax > eps) {
    const l = simplify(pts.slice(0, idx + 1), eps);
    return l.slice(0, -1).concat(simplify(pts.slice(idx), eps));
  }
  return [a, b];
}

// Remove repeated points and merge runs that keep the same axis.
function tidy(pts, minLen = 0.01) {
  const out = [];
  for (const p of pts) {
    const q = out[out.length - 1];
    if (q && Math.abs(q[0] - p[0]) < minLen && Math.abs(q[1] - p[1]) < minLen) continue;
    out.push(p[2] ? [p[0], p[1], 1] : [p[0], p[1]]);
  }
  for (let i = 1; i < out.length - 1;) {
    const a = out[i - 1], b = out[i], c = out[i + 1];
    const h1 = Math.abs(a[1] - b[1]) < minLen, h2 = Math.abs(b[1] - c[1]) < minLen;
    const v1 = Math.abs(a[0] - b[0]) < minLen, v2 = Math.abs(b[0] - c[0]) < minLen;
    if ((h1 && h2) || (v1 && v2)) out.splice(i, 1); else i++;
  }
  return out;
}

// One stroke median (0..255 grid, y down) -> orthogonal polyline.
export function orthoStroke(raw) {
  let p = simplify(raw.map(q => [q[0], q[1]]), 7);
  let total = 0;
  for (let i = 1; i < p.length; i++) total += hyp(p[i - 1], p[i]);
  if (total < 40 || p.length < 2) {
    const a = raw[0], b = raw[raw.length - 1];
    const mx = (a[0] + b[0]) / 2, my = (a[1] + b[1]) / 2;
    const h = Math.abs(b[0] - a[0]) * 0.6 > Math.abs(b[1] - a[1]);
    return h ? [[mx - 8, my], [mx + 8, my]] : [[mx, my - 8], [mx, my + 8]];
  }
  if (p.length > 2 && hyp(p[p.length - 2], p[p.length - 1]) < 22) p.pop(); // hook
  if (p.length > 2 && hyp(p[0], p[1]) < 14) p.shift(); // entry flick
  const out = [[p[0][0], p[0][1]]];
  for (let i = 1; i < p.length; i++) {
    const c = out[out.length - 1], q = p[i];
    const ax = Math.abs(q[0] - c[0]), ay = Math.abs(q[1] - c[1]);
    if (ax > 1.9 * ay) out.push([q[0], c[1]]);
    else if (ay > 1.9 * ax) out.push([c[0], q[1]]);
    else {
      // A slanted run becomes one straight bar along its main direction,
      // so neighbouring slants turn into parallel bars. Only long sweeps
      // keep a single right-angle turn at their end.
      const side = Math.min(ax, ay);
      const turn = side >= 34 || Math.hypot(ax, ay) > 110;
      if (ay >= ax) { out.push([c[0], q[1], turn ? 1 : 0]); if (turn) out.push([q[0], q[1]]); }
      else { out.push([q[0], c[1], turn ? 1 : 0]); if (turn) out.push([q[0], q[1]]); }
    }
  }
  const t = tidy(out, 0.5);
  return t.length >= 2 ? t : [[p[0][0] - 8, p[0][1]], [p[0][0] + 8, p[0][1]]];
}

function anchors(lines, all, tol) {
  lines.sort((a, b) => a.v - b.v);
  const cl = [];
  for (const l of lines) {
    const c = cl[cl.length - 1];
    if (c && l.v - c.min <= tol) { c.s += l.v * l.w; c.w += l.w; }
    else cl.push({ min: l.v, s: l.v * l.w, w: l.w });
  }
  let A = cl.map(c => c.s / c.w);
  const mn = Math.min(...all), mx = Math.max(...all);
  if (!A.length) A = mx - mn > tol ? [mn, mx] : [(mn + mx) / 2];
  else {
    if (A[0] - mn > tol) A.unshift(mn);
    if (mx - A[A.length - 1] > tol) A.push(mx);
  }
  return A;
}

function targets(A, fill) {
  const n = A.length;
  if (n === 1) return [0.5];
  return A.map((v, i) => {
    const o = (v - A[0]) / (A[n - 1] - A[0]);
    return o + (i / (n - 1) - o) * fill;
  });
}

function mapVal(v, A, T, snap) {
  const n = A.length;
  let bi = 0, bd = Infinity;
  for (let i = 0; i < n; i++) { const d = Math.abs(v - A[i]); if (d < bd) { bd = d; bi = i; } }
  if (bd <= snap || n === 1) return T[bi];
  if (v <= A[0]) return T[0];
  if (v >= A[n - 1]) return T[n - 1];
  let i = 0;
  while (i < n - 2 && v > A[i + 1]) i++;
  return T[i] + (T[i + 1] - T[i]) * (v - A[i]) / (A[i + 1] - A[i]);
}

// Straightened strokes -> normalised (0..1) layout plus the smallest line gap.
// Pull free stroke ends onto a nearby perpendicular line so joints close up.
function closeJoints(ortho) {
  const segs = [];
  ortho.forEach((s, k) => { for (let i = 0; i < s.length - 1; i++) segs.push({ k, i, a: s[i], b: s[i + 1], v: Math.abs(s[i][0] - s[i + 1][0]) < 0.5 }); });
  const reach = 32;
  ortho.forEach((s, k) => {
    if (s.length < 2) return;
    for (const atEnd of [false, true]) {
      const ei = atEnd ? s.length - 1 : 0, ni = atEnd ? s.length - 2 : 1;
      const E = s[ei], N = s[ni];
      const isV = Math.abs(E[0] - N[0]) < 0.5;
      const ax = isV ? 1 : 0, ox = 1 - ax; // ax: the axis E moves along
      let best = null, bd = reach;
      for (const q of segs) {
        if (q.k === k && (q.i === ni || q.i === Math.min(ei, ni))) continue;
        if (q.v === isV) continue; // need a perpendicular line
        const lo = Math.min(q.a[ox], q.b[ox]) - 5, hi = Math.max(q.a[ox], q.b[ox]) + 5;
        if (E[ox] < lo || E[ox] > hi) continue;
        const d = Math.abs(q.a[ax] - E[ax]);
        // do not pull an end back past its own neighbour point
        const nv = q.a[ax];
        if ((nv - N[ax]) * (E[ax] - N[ax]) <= 0) continue;
        if (d < bd) { bd = d; best = nv; }
      }
      if (best !== null) E[ax] = best;
    }
  });
  return ortho;
}

export function normalise(ortho, fill) {
  closeJoints(ortho);
  const xs = [], ys = [], ax = [], ay = [];
  for (const s of ortho) {
    for (const p of s) { ax.push(p[0]); ay.push(p[1]); }
    for (let i = 0; i < s.length - 1; i++) {
      const a = s[i], b = s[i + 1];
      if (Math.abs(a[0] - b[0]) < 0.5) xs.push({ v: a[0], w: Math.abs(b[1] - a[1]) + 1 });
      else ys.push({ v: a[1], w: Math.abs(b[0] - a[0]) + 1 });
    }
  }
  const tol = 13;
  const AX = anchors(xs, ax, tol), AY = anchors(ys, ay, tol);
  const TX = targets(AX, fill), TY = targets(AY, fill);
  const minGap = (T) => {
    if (T.length < 2) return 1;
    let m = 1;
    for (let i = 1; i < T.length; i++) m = Math.min(m, T[i] - T[i - 1]);
    return Math.max(m, 0.5 / (T.length - 1));
  };
  const strokes = ortho.map(s => {
    const horiz = s.length >= 2 && Math.abs(s[0][1] - s[1][1]) < 0.5;
    return { horiz, pts: s.map(p => [mapVal(p[0], AX, TX, 13), mapVal(p[1], AY, TY, 13), p[2] || 0]) };
  });
  return { strokes, gx: minGap(TX), gy: minGap(TY), nx: AX.length, ny: AY.length };
}

// ---- folding free ends into empty space -------------------------------------

function foldChar(polys, r, S, density, rand) {
  if (density <= 0.001) return polys;
  const g = Math.max(2, S / 3);
  const nx = Math.ceil(r.w / g) + 1, ny = Math.ceil(r.h / g) + 1;
  const dist = new Float32Array(nx * ny).fill(1e9);
  const cellPt = (i, j) => [r.x + i * g, r.y + j * g];
  const stamp = (a, b) => {
    const x0 = Math.max(0, Math.floor((Math.min(a[0], b[0]) - r.x - 3 * S) / g));
    const x1 = Math.min(nx - 1, Math.ceil((Math.max(a[0], b[0]) - r.x + 3 * S) / g));
    const y0 = Math.max(0, Math.floor((Math.min(a[1], b[1]) - r.y - 3 * S) / g));
    const y1 = Math.min(ny - 1, Math.ceil((Math.max(a[1], b[1]) - r.y + 3 * S) / g));
    for (let j = y0; j <= y1; j++) for (let i = x0; i <= x1; i++) {
      const d = segDist(cellPt(i, j), a, b);
      if (d < dist[j * nx + i]) dist[j * nx + i] = d;
    }
  };
  for (const s of polys) for (let i = 0; i < s.length - 1; i++) stamp(s[i], s[i + 1]);
  // Cells that cannot be reached from the cell's border without crossing ink
  // are inside a box (like 口); folds leave those alone.
  const shut = new Uint8Array(nx * ny);
  {
    const wall = S * 0.5, seen = new Uint8Array(nx * ny), q = [];
    for (let i = 0; i < nx; i++) for (const j of [0, ny - 1]) q.push(j * nx + i);
    for (let j = 0; j < ny; j++) for (const i of [0, nx - 1]) q.push(j * nx + i);
    while (q.length) {
      const k = q.pop();
      if (seen[k] || dist[k] < wall) continue;
      seen[k] = 1;
      const i = k % nx, j = (k - i) / nx;
      if (i > 0) q.push(k - 1); if (i < nx - 1) q.push(k + 1);
      if (j > 0) q.push(k - nx); if (j < ny - 1) q.push(k + nx);
    }
    // Only small boxes stay empty; a big enclosed field may still take folds.
    const lab = new Int32Array(nx * ny).fill(-1);
    for (let k0 = 0; k0 < nx * ny; k0++) {
      if (seen[k0] || dist[k0] < wall || lab[k0] >= 0) continue;
      const comp = [], st = [k0];
      lab[k0] = k0;
      while (st.length) {
        const k = st.pop(); comp.push(k);
        const i = k % nx, j = (k - i) / nx;
        for (const n of [i > 0 ? k - 1 : -1, i < nx - 1 ? k + 1 : -1, j > 0 ? k - nx : -1, j < ny - 1 ? k + nx : -1]) {
          if (n < 0 || seen[n] || dist[n] < wall || lab[n] >= 0) continue;
          lab[n] = k0; st.push(n);
        }
      }
      if (comp.length * g * g < 7 * S * S) for (const k of comp) shut[k] = 1;
    }
  }
  const segs = () => {
    const L = [];
    polys.forEach((s, k) => { for (let i = 0; i < s.length - 1; i++) L.push({ k, i, a: s[i], b: s[i + 1] }); });
    return L;
  };
  const inside = (p) => p[0] >= r.x - 0.5 && p[0] <= r.x + r.w + 0.5 && p[1] >= r.y - 0.5 && p[1] <= r.y + r.h + 0.5;
  const minD = S * 0.92;
  // How far can we go from P along dir before getting too close to anything?
  const free = (L, P, dir, skip, extra) => {
    let len = 0;
    for (let t = g; ; t += g) {
      const q = [P[0] + dir[0] * t, P[1] + dir[1] * t];
      if (!inside(q)) break;
      let ok = true;
      for (const s of L) {
        if (s === skip) continue;
        if (segDist(q, s.a, s.b) < minD) { ok = false; break; }
      }
      if (ok && extra) for (const e of extra) if (segDist(q, e[0], e[1]) < minD) { ok = false; break; }
      if (!ok) break;
      len = t;
    }
    return len;
  };
  const empty = S * 1.05, cover = S * 0.55;
  const gainOf = (path) => {
    let n = 0;
    const xs = path.map(p => p[0]), ys = path.map(p => p[1]);
    const x0 = Math.max(0, Math.floor((Math.min(...xs) - r.x - cover) / g));
    const x1 = Math.min(nx - 1, Math.ceil((Math.max(...xs) - r.x + cover) / g));
    const y0 = Math.max(0, Math.floor((Math.min(...ys) - r.y - cover) / g));
    const y1 = Math.min(ny - 1, Math.ceil((Math.max(...ys) - r.y + cover) / g));
    for (let j = y0; j <= y1; j++) for (let i = x0; i <= x1; i++) {
      if (dist[j * nx + i] <= empty || shut[j * nx + i]) continue;
      const c = cellPt(i, j);
      let d = 1e9;
      for (let k = 0; k < path.length - 1; k++) d = Math.min(d, segDist(c, path[k], path[k + 1]));
      if (d <= cover) n++;
    }
    return n * g * g;
  };
  const snapLen = (l) => Math.floor(l / S + 1e-6) * S;
  const maxIter = Math.round(4 + density * 46);
  const thr = (1.15 - density) * 1.8 * S * S + 0.25 * S * S;
  for (let it = 0; it < maxIter; it++) {
    const L = segs();
    let best = null;
    polys.forEach((s, k) => {
      if (s.length < 2) return;
      for (const atEnd of [false, true]) {
        const E = atEnd ? s[s.length - 1] : s[0];
        const F = atEnd ? s[s.length - 2] : s[1];
        const own = L.find(q => q.k === k && q.i === (atEnd ? s.length - 2 : 0));
        let joint = false;
        for (const q of L) if (q.k !== k && segDist(E, q.a, q.b) < S * 0.75) { joint = true; break; }
        if (joint) continue;
        // an end already resting on the cell edge stays put
        const edgeGap = Math.min(E[0] - r.x, r.x + r.w - E[0], E[1] - r.y, r.y + r.h - E[1]);
        if (edgeGap < S * 0.3) continue;
        const len0 = hyp(F, E) || 1;
        const d = [(E[0] - F[0]) / len0, (E[1] - F[1]) / len0];
        const cands = [];
        const ls = free(L, E, d, own);
        if (ls >= S * 0.8) cands.push([E, [E[0] + d[0] * ls, E[1] + d[1] * ls]]);
        for (let l = S; l < ls - S * 0.5; l += S) cands.push([E, [E[0] + d[0] * l, E[1] + d[1] * l]]);
        for (const sg of [1, -1]) {
          const p = [-d[1] * sg, d[0] * sg];
          const lmax = snapLen(free(L, E, p, own));
          for (let l1 = S; l1 <= lmax + 1e-6; l1 += S) {
            const C = [E[0] + p[0] * l1, E[1] + p[1] * l1];
            cands.push([E, C]);
            if (density < 0.85) continue; // doubling back (spirals) only at the top of the slider
            for (const back of [-1, 1]) {
              const d2 = [d[0] * back, d[1] * back];
              const l2 = free(L, C, d2, own, [[E, C]]);
              if (l2 >= S) cands.push([E, C, [C[0] + d2[0] * l2, C[1] + d2[1] * l2]]);
            }
          }
        }
        for (const c of cands) {
          let len = 0;
          for (let i = 1; i < c.length; i++) len += hyp(c[i - 1], c[i]);
          const gain = gainOf(c);
          if (gain < thr || gain < len * S * 0.4) continue;
          const shape = c.length === 2 ? (Math.abs(c[1][0] - c[0][0]) * d[1] === 0 && Math.abs(c[1][1] - c[0][1]) * d[0] === 0 ? 1.5 : 0.8) : 0.35;
          const score = gain * shape * (0.85 + rand() * 0.3);
          if (!best || score > best.score) best = { score, k, atEnd, c };
        }
      }
    });
    if (!best) break;
    const s = polys[best.k];
    const add = best.c.slice(1);
    if (best.atEnd) s.push(...add); else s.unshift(...add.reverse());
    polys[best.k] = tidy(s);
    for (let i = 0; i < best.c.length - 1; i++) stamp(best.c[i], best.c[i + 1]);
  }
  return polys;
}

// Drop tiny end legs and flatten small jogs left over from straightening.
function cleanStubs(pts, S) {
  let p = tidy(pts, 0.5);
  const len = (i) => hyp(p[i], p[i + 1]);
  while (p.length > 2 && len(p.length - 2) < S * 0.45) p.pop();
  while (p.length > 2 && len(0) < S * 0.45) p.shift();
  for (let i = 1; i < p.length - 2; i++) {
    if (len(i) >= S * 0.38) continue;
    const jogV = Math.abs(p[i][0] - p[i + 1][0]) < 0.5; // jog runs vertically -> y differs
    const ax = jogV ? 1 : 0;
    const v = (p[i][ax] + p[i + 1][ax]) / 2;
    p[i][ax] = v; p[i + 1][ax] = v; p[i - 1][ax] = v; p[i + 2][ax] = v;
    p = tidy(p, 0.5);
    i = 0;
  }
  return p;
}

// Free ends with open space all the way to the cell edge run out to it,
// so lines span their cell as on Han seals (王's bars reach both sides).
function reachEdges(polys, r, S) {
  const minD = S * 0.92, step = S / 4;
  const segs = [];
  polys.forEach((s, k) => { for (let i = 0; i < s.length - 1; i++) segs.push({ k, i, a: s[i], b: s[i + 1] }); });
  polys.forEach((s, k) => {
    if (s.length < 2) return;
    for (const atEnd of [false, true]) {
      const E = atEnd ? s[s.length - 1] : s[0], F = atEnd ? s[s.length - 2] : s[1];
      const ax = Math.abs(E[0] - F[0]) > Math.abs(E[1] - F[1]) ? 0 : 1, ox = 1 - ax;
      const dir = Math.sign(E[ax] - F[ax]) || 1;
      const lo = ax === 0 ? r.x : r.y, hi = ax === 0 ? r.x + r.w : r.y + r.h;
      const far = dir > 0 ? hi - E[ax] : E[ax] - lo;
      if (far < step) continue;
      const own = atEnd ? s.length - 2 : 0;
      let ok = true;
      for (let t = step; t <= far + 0.01 && ok; t += step) {
        const q = [E[0], E[1]];
        q[ax] += dir * Math.min(t, far);
        for (const g of segs) {
          if (g.k === k && g.i === own) continue;
          if (segDist(q, g.a, g.b) < minD) { ok = false; break; }
        }
      }
      if (ok) E[ax] += dir * far;
    }
  });
  return polys;
}

// Ends that stop just short of a crossing line or the cell edge are carried on
// until they touch it, as on cast seals where few strokes hang loose.
function joinEnds(polys, r, S, w, reach) {
  if (reach <= 0) return polys;
  const segs = [];
  polys.forEach((s, k) => { for (let i = 0; i < s.length - 1; i++) segs.push({ k, i, a: s[i], b: s[i + 1] }); });
  polys.forEach((s, k) => {
    if (s.length < 2) return;
    for (const atEnd of [false, true]) {
      const E = atEnd ? s[s.length - 1] : s[0], F = atEnd ? s[s.length - 2] : s[1];
      const ax = Math.abs(E[0] - F[0]) > Math.abs(E[1] - F[1]) ? 0 : 1, ox = 1 - ax;
      const dir = Math.sign(E[ax] - F[ax]) || 1;
      let best = null;
      for (const q of segs) {
        if (q.k === k && (q.i === (atEnd ? s.length - 2 : 0))) continue;
        const qax = Math.abs(q.a[0] - q.b[0]) > Math.abs(q.a[1] - q.b[1]) ? 0 : 1;
        if (qax === ax) continue; // only lines that cross our path
        const lo = Math.min(q.a[ox], q.b[ox]) - w * 0.3, hi = Math.max(q.a[ox], q.b[ox]) + w * 0.3;
        if (E[ox] < lo || E[ox] > hi) continue;
        const t = (q.a[ax] - E[ax]) * dir;
        if (t > w * 0.45 && t <= reach * S && (!best || t < best)) best = t;
      }
      const edgeT = dir > 0 ? (ax === 0 ? r.x + r.w : r.y + r.h) - E[ax] : E[ax] - (ax === 0 ? r.x : r.y);
      if (best === null && edgeT > w * 0.3 && edgeT <= reach * S * 0.8) best = edgeT;
      if (best !== null) E[ax] += best * dir;
    }
  });
  return polys;
}

// ---- seal layout -----------------------------------------------------------

const COLS = { 1: [1], 2: [1, 1], 3: [1, 2], 4: [2, 2], 5: [1, 2, 2], 6: [2, 2, 2], 7: [3, 2, 2], 8: [3, 3, 2], 9: [3, 3, 3] };

// chars: [{ch, strokes}] (strokes null when missing). Returns geometry in px.
export function layoutSeal(chars, o) {
  const P = o.size, n = Math.max(1, Math.min(9, chars.length));
  const zhu = o.style !== 'bai';
  const prepared = chars.slice(0, n).map(c => c.strokes ? normalise(c.strokes.map(orthoStroke), o.fill) : null);
  const spec = COLS[n];
  const grid = zhu && o.grid;
  // How many line slots a character needs across (x) and down (y).
  const need = prepared.map(p => p ? { x: Math.max(1, p.nx - 1) + 1.2, y: Math.max(1, p.ny - 1) + 1.2 } : { x: 3, y: 3 });
  const share = (vals, total) => {
    // proportional to need, but never more than 1.6x apart
    const mx = Math.max(...vals), v = vals.map(x => Math.max(x, mx / 1.6));
    const sum = v.reduce((a, b) => a + b, 0);
    return v.map(x => total * x / sum);
  };
  const build = (S, w) => {
    const fw = zhu ? w * 1.25 : 0;
    const edge = zhu ? P * 0.035 + fw : P * 0.035; // paper margin (+ frame)
    // red gap between border and strokes = red gap between strokes
    const ix = edge + (S - w) + w / 2, inner = P - 2 * ix;
    const gut = grid ? S * 2 : S * 1.25;
    let k = 0;
    const colIdx = spec.map(rows => { const a = []; for (let r = 0; r < rows; r++) a.push(k++); return a; });
    const cws = share(colIdx.map(ids => Math.max(...ids.map(i => need[i].x))), inner - gut * (spec.length - 1));
    const cells = [];
    let xr = ix + inner;
    colIdx.forEach((ids, ci) => {
      const cw = cws[ci], x = xr - cw;
      const hs = share(ids.map(i => need[i].y), inner - gut * (ids.length - 1));
      let y = ix;
      ids.forEach((i, ri) => { cells.push({ x, y, w: cw, h: hs[ri], col: ci, row: ri }); y += hs[ri] + gut; });
      xr = x - gut;
    });
    return { cells, fw, edge, gut };
  };
  // First pass with a guess, then settle stroke weight from the line gaps.
  let S = P * 0.06, w = S * o.weight, geo;
  for (let pass = 0; pass < 3; pass++) {
    geo = build(S, w);
    const gaps = [];
    prepared.forEach((p, i) => {
      if (!p) return;
      const c = geo.cells[i];
      gaps.push(Math.min(p.gx * c.w, p.gy * c.h));
    });
    gaps.sort((a, b) => a - b);
    const med = gaps.length ? gaps[gaps.length >> 1] : P * 0.08;
    let s = gaps.length ? Math.max(gaps[0], med * 0.92) : med;
    const cellMin = Math.min(...geo.cells.map(c => Math.min(c.w, c.h)));
    s = Math.min(s, cellMin / 5.5, (cellMin * 0.15) / o.weight, (P * 0.86) / 13);
    S = s; w = S * o.weight;
  }
  geo = build(S, w);
  const rand = rng(o.seed || 1);
  const items = prepared.map((p, i) => {
    const r = geo.cells[i];
    if (!p) return { cell: r, polys: [], missing: true, ch: chars[i].ch };
    let polys = p.strokes.map(st => {
      let pts = tidy(st.pts.map(q => [r.x + q[0] * r.w, r.y + q[1] * r.h, q[2]]), 0.5);
      if (pts.length < 2) {
        const c = pts[0] || st.pts[0];
        const h = S * 0.45;
        pts = st.horiz ? [[Math.max(r.x, c[0] - h), c[1]], [Math.min(r.x + r.w, c[0] + h), c[1]]]
          : [[c[0], Math.max(r.y, c[1] - h)], [c[0], Math.min(r.y + r.h, c[1] + h)]];
      }
      return pts;
    });
    // Sparse characters get a little more room per line and heavier strokes,
    // as simple characters on Han seals are cut bolder.
    const own = Math.min(p.gx * r.w, p.gy * r.h);
    const Sc = Math.min(S * 1.3, Math.max(S, own * 0.85));
    const wc = Sc * o.weight;
    polys = polys.map(pl => cleanStubs(pl, Sc));
    if ((o.fill ?? 1) > 0.5) polys = reachEdges(polys, r, Sc);
    polys = foldChar(polys, r, Sc, o.folds, rand);
    polys = joinEnds(polys, r, Sc, wc, o.join ?? 1.6);
    return { cell: r, polys, ch: chars[i].ch, w: wc, S: Sc };
  });
  return { P, zhu, S, w, items, ...geo, grid, spec };
}

// ---- drawing ---------------------------------------------------------------

function roundedPoly(ctx, pts, rad, soft) {
  ctx.moveTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < pts.length - 1; i++) {
    const a = pts[i - 1], b = pts[i], c = pts[i + 1];
    const want = b[2] ? Math.max(rad, soft) : rad;
    const rr = Math.min(want, hyp(a, b) * (i === 1 ? 0.9 : 0.5), hyp(b, c) * (i === pts.length - 2 ? 0.9 : 0.5));
    ctx.arcTo(b[0], b[1], c[0], c[1], rr);
  }
  const z = pts[pts.length - 1];
  ctx.lineTo(z[0], z[1]);
}

function roundRect(ctx, x, y, w, h, r) {
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

// Centre line of a polyline with its corners turned into arcs, as dense points.
function densify(pts, rad, soft, step) {
  const out = [];
  let leg = 0;
  const line = (a, b) => {
    const n = Math.max(1, Math.ceil(hyp(a, b) / step));
    for (let k = out.length ? 1 : 0; k <= n; k++) out.push([a[0] + (b[0] - a[0]) * k / n, a[1] + (b[1] - a[1]) * k / n, leg]);
  };
  let cur = pts[0];
  for (let i = 1; i < pts.length - 1; i++) {
    leg = i - 1;
    const a = pts[i - 1], b = pts[i], c = pts[i + 1];
    const want = b[2] ? Math.max(rad, soft) : rad;
    const lab = hyp(a, b), lbc = hyp(b, c);
    const rr = Math.min(want, lab * (i === 1 ? 0.9 : 0.5), lbc * (i === pts.length - 2 ? 0.9 : 0.5));
    const t1 = [b[0] - (b[0] - a[0]) / lab * rr, b[1] - (b[1] - a[1]) / lab * rr];
    const t2 = [b[0] + (c[0] - b[0]) / lbc * rr, b[1] + (c[1] - b[1]) / lbc * rr];
    line(cur, t1);
    const n = Math.max(2, Math.ceil(rr * 1.6 / step));
    for (let k = 1; k <= n; k++) {
      const u = k / n, v = 1 - u;
      out.push([v * v * t1[0] + 2 * v * u * b[0] + u * u * t2[0], v * v * t1[1] + 2 * v * u * b[1] + u * u * t2[1], u < 0.5 ? i - 1 : i]);
    }
    cur = t2;
  }
  leg = pts.length - 2;
  line(cur, pts[pts.length - 1]);
  return out;
}

// Draws a path as a hand-cut line: the centre wanders a little and the
// width swells and thins, so long strokes are not ruler-straight.
function handLine(ctx, pts, w, hand, noise, key, S, base) {
  const n = pts.length;
  if (n < 2) return;
  let t = 0;
  const q = [], ws = [];
  for (let k = 0; k < n; k++) {
    if (k) t += hyp(pts[k - 1], pts[k]);
    const a = pts[Math.max(0, k - 1)], b = pts[Math.min(n - 1, k + 1)];
    const L = hyp(a, b) || 1, nx = -(b[1] - a[1]) / L, ny = (b[0] - a[0]) / L;
    const d = hand * w * (0.09 * noise(t / (2.2 * S) * 64, key) + 0.07 * noise(t / (6 * S) * 64, key + 50));
    q.push([pts[k][0] + nx * d, pts[k][1] + ny * d]);
    ws.push((base ? base[k] : w) * (1 + hand * 0.16 * noise(t / (1.4 * S) * 64, key + 100)));
  }
  for (let k = 1; k < n; k++) {
    ctx.beginPath();
    ctx.lineWidth = (ws[k - 1] + ws[k]) / 2;
    ctx.moveTo(q[k - 1][0], q[k - 1][1]);
    ctx.lineTo(q[k][0], q[k][1]);
    ctx.stroke();
  }
}

// Draws the ink (opaque black) of the seal onto ctx.
export function drawMask(ctx, L, o) {
  const { P, w, fw, edge, zhu } = L;
  ctx.clearRect(0, 0, P, P);
  ctx.lineCap = o.caps === 'round' ? 'round' : 'square';
  ctx.lineJoin = 'round';
  // corner radius measured on the stroke's centre line; at 1 a corner
  // turns in a full arc as wide as one line gap
  const rad = L.S * (0.15 + 0.95 * (o.round ?? 0.6));
  const hand = o.hand ?? 0.5, step = Math.max(2, w / 4);
  const noise = valueNoise((o.seed || 1) * 13 + 5, 64);
  let key = 0;
  // Every stroke as dense points, with all centre-line legs for spacing checks.
  const all = [];
  const legs = [];
  L.items.forEach((it, ii) => it.polys.forEach((s, si) => {
    if (s.length < 2) return;
    const iw = it.w || w, iS = it.S || L.S;
    const id = all.length;
    all.push({ pts: densify(s, rad * iS / L.S, iS * 1.8, step), w: iw, S: iS });
    for (let i = 0; i < s.length - 1; i++) legs.push({ id, i, a: s[i], b: s[i + 1], w: iw });
  }));
  // Strokes swell into the free space beside them, keeping the base gap,
  // as cut seals thicken lines where there is room.
  const swell = o.swell ?? 0.6;
  const fm = zhu ? edge - fw / 2 : P * 0.035;
  for (const st of all) {
    const id = all.indexOf(st), gap = st.S - st.w, maxW = st.w * (1 + 0.9 * swell);
    const raw = st.pts.map(p => {
      let h = maxW / 2;
      for (const q of legs) {
        if (q.id === id && Math.abs(q.i - p[2]) < 2) continue;
        const d = segDist(p, q.a, q.b);
        if (d < maxW * 1.5 + gap) h = Math.min(h, (d - gap) / 2);
      }
      const de = Math.min(p[0] - fm, p[1] - fm, P - fm - p[0], P - fm - p[1]);
      h = Math.min(h, de - (zhu ? fw / 2 : 0) - gap);
      return Math.max(st.w, Math.min(maxW, 2 * h));
    });
    const win = Math.max(1, Math.round(st.S * 1.0 / step));
    st.base = raw.map((_, k) => {
      let a = 0, n = 0;
      for (let j = Math.max(0, k - win); j <= Math.min(raw.length - 1, k + win); j++) { a += raw[j]; n++; }
      return Math.min(raw[k] * 1.08, a / n);
    }).map(v => swell > 0 ? v : st.w);
  }
  const strokes = () => {
    for (const st of all) handLine(ctx, st.pts, st.w, hand, noise, (key += 7.3), st.S, st.base);
  };
  const m = zhu ? edge - fw / 2 : P * 0.035;
  const loop = [[P / 2, m], [P - m, m], [P - m, P - m], [m, P - m], [m, m], [P / 2, m]];
  if (zhu) {
    ctx.strokeStyle = '#000';
    handLine(ctx, densify(loop, fw * 0.8, 0, step), fw, hand * 0.8, noise, 900, L.S * 1.5);
    if (L.grid) {
      ctx.lineWidth = w * 0.8;
      ctx.lineCap = 'butt';
      ctx.beginPath();
      const cells = L.items.map(it => it.cell);
      const cols = L.spec.length;
      for (let ci = 0; ci < cols - 1; ci++) {
        const c = cells.find(q => q.col === ci);
        const x = c.x - L.gut / 2;
        ctx.moveTo(x, m); ctx.lineTo(x, P - m);
      }
      for (const c of cells) if (c.row > 0) {
        const y = c.y - L.gut / 2;
        ctx.moveTo(c.x - L.gut / 2, y); ctx.lineTo(c.x + c.w + L.gut / 2, y);
      }
      ctx.stroke();
      ctx.lineCap = 'round';
    }
    strokes();
  } else {
    // the block's edge wanders a little too
    const edgePts = densify(loop, P * 0.012, 0, step);
    ctx.fillStyle = '#000';
    ctx.beginPath();
    edgePts.forEach((p, k) => {
      const c = P / 2, dx = p[0] - c, dy = p[1] - c, L2 = Math.hypot(dx, dy) || 1;
      const d = hand * w * 0.12 * noise(k * 0.9, 700);
      const x = p[0] + dx / L2 * d, y = p[1] + dy / L2 * d;
      if (k) ctx.lineTo(x, y); else ctx.moveTo(x, y);
    });
    ctx.closePath();
    ctx.fill();
    ctx.globalCompositeOperation = 'destination-out';
    ctx.strokeStyle = '#000';
    strokes();
    ctx.globalCompositeOperation = 'source-over';
  }
}

function valueNoise(seed, cell) {
  const R = rng(seed);
  const N = 256, tab = new Float32Array(N * N);
  for (let i = 0; i < tab.length; i++) tab[i] = R() * 2 - 1;
  return (x, y) => {
    x /= cell; y /= cell;
    const xi = Math.floor(x), yi = Math.floor(y);
    const fx = x - xi, fy = y - yi;
    const sx = fx * fx * (3 - 2 * fx), sy = fy * fy * (3 - 2 * fy);
    const i0 = xi & 255, j0 = yi & 255, i1 = (xi + 1) & 255, j1 = (yi + 1) & 255;
    const a = tab[j0 * N + i0], b = tab[j0 * N + i1], c = tab[j1 * N + i0], d = tab[j1 * N + i1];
    return a + (b - a) * sx + (c - a) * sy + (a - b - c + d) * sx * sy;
  };
}

function boxBlur(src, W, H, r) {
  if (r < 1) return src;
  const tmp = new Float32Array(W * H), out = new Float32Array(W * H), k = 2 * r + 1;
  for (let y = 0; y < H; y++) {
    let s = 0;
    const row = y * W;
    for (let x = -r; x <= r; x++) s += src[row + Math.min(W - 1, Math.max(0, x))];
    for (let x = 0; x < W; x++) {
      tmp[row + x] = s / k;
      s += src[row + Math.min(W - 1, x + r + 1)] - src[row + Math.max(0, x - r)];
    }
  }
  for (let x = 0; x < W; x++) {
    let s = 0;
    for (let y = -r; y <= r; y++) s += tmp[Math.min(H - 1, Math.max(0, y)) * W + x];
    for (let y = 0; y < H; y++) {
      out[y * W + x] = s / k;
      s += tmp[Math.min(H - 1, y + r + 1) * W + x] - tmp[Math.max(0, y - r) * W + x];
    }
  }
  return out;
}

// Turns the ink mask into a coloured, worn impression (in place on imageData).
export function weather(img, o) {
  const W = img.width, H = img.height, d = img.data;
  const a = new Float32Array(W * H);
  for (let i = 0; i < a.length; i++) a[i] = d[i * 4 + 3] / 255;
  const wear = o.wear;
  const r = Math.max(1, Math.round(W * (0.0012 + wear * 0.0035)));
  const b = boxBlur(boxBlur(a, W, H, r), W, H, r);
  const s = o.seed || 1;
  const n1 = valueNoise(s * 7 + 1, W / 9), n2 = valueNoise(s * 7 + 2, W / 40);
  const n3 = valueNoise(s * 7 + 3, W / 140), n4 = valueNoise(s * 7 + 4, W / 4);
  const n5 = valueNoise(s * 7 + 5, W / 320);
  const [cr, cg, cb] = o.color || [184, 36, 27];
  const soft = 0.05;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = y * W + x;
    const v = b[i];
    if (v < 0.02 && wear < 0.05) { d[i * 4 + 3] = 0; continue; }
    // closeness to the seal's outer edge, 1 at the edge
    const e = Math.min(x, y, W - 1 - x, H - 1 - y) / W;
    const bf = Math.max(0, 1 - e / 0.09);
    let t = 0.5;
    if (wear > 0) {
      t += wear * (0.16 * n1(x, y) + 0.12 * n2(x, y) + 0.08 * n3(x, y));
      t += wear * bf * bf * (0.55 * Math.max(0, n4(x, y) + 0.35));
      t += wear * 0.25 * Math.max(0, n5(x, y) - 0.55) * 4;
    }
    let al = (v - (t - soft)) / (2 * soft);
    al = al < 0 ? 0 : al > 1 ? 1 : al * al * (3 - 2 * al);
    const tex = 0.9 + 0.1 * n3(x + 999, y + 777);
    d[i * 4] = cr; d[i * 4 + 1] = cg; d[i * 4 + 2] = cb;
    d[i * 4 + 3] = Math.round(255 * al * tex);
  }
  return img;
}

// Full render into a canvas; makeCanvas(w,h) returns a scratch canvas.
export function renderSeal(canvas, chars, o, makeCanvas) {
  const P = o.size;
  canvas.width = P; canvas.height = P;
  const L = layoutSeal(chars, o);
  const m = makeCanvas(P, P);
  const mc = m.getContext('2d');
  drawMask(mc, L, o);
  const img = mc.getImageData(0, 0, P, P);
  weather(img, o);
  const ctx = canvas.getContext('2d');
  ctx.clearRect(0, 0, P, P);
  ctx.putImageData(img, 0, 0);
  return L;
}
