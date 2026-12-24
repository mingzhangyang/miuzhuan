// kaishu.js: fallback shapes for characters that have no seal form and cannot
// be put together from seal components. Regular-script stroke medians are
// straightened into level and upright runs and spread evenly.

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
function orthoStroke(raw) {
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

function normalise(ortho, fill) {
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

// Stroke medians -> glyph in the slot units used by seal.js.
export function kaishuGlyph(strokes) {
  const n = normalise(strokes.map(orthoStroke), 0.95);
  const w = Math.max(1, n.nx - 1), h = Math.max(1, n.ny - 1);
  const s = n.strokes.map(st => {
    let pts = tidy(st.pts.map(p => [p[0] * w, p[1] * h]), 0.02);
    if (pts.length < 2) {
      const [x, y] = pts[0];
      pts = st.horiz ? [[Math.max(0, x - 0.45), y], [Math.min(w, x + 0.45), y]] : [[x, Math.max(0, y - 0.45)], [x, Math.min(h, y + 0.45)]];
    }
    return pts;
  });
  return { w, h, s };
}
