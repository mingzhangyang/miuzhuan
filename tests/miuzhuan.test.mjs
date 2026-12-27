import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { carveSeal, contour, createLoader, simplify } from 'miuzhuan';

const file = (i) => fileURLToPath(new URL(`../data/seal/d${String(i).padStart(2, '0')}.json`, import.meta.url));
const loader = createLoader({ fetchChunk: (i) => JSON.parse(readFileSync(file(i), 'utf8')) });
const box = { x: 50, y: 50, w: 400, h: 400 };
const carve = async (text, o = {}) => carveSeal(await loader.loadMany(text), { box, seed: 7, ...o });

const loopsOf = (d) => d.split('Z').filter(Boolean).map(s => s.slice(1).split('L').map(p => p.split(' ').map(Number)));
const area = (l) => l.reduce((a, p, i) => { const q = l[(i + 1) % l.length]; return a + p[0] * q[1] - q[0] * p[1]; }, 0) / 2;

// Widths of the ink along a set of horizontal and vertical cuts.
function runs(g) {
  const loops = loopsOf(g.d), out = [];
  for (const ax of [0, 1]) for (let k = 1; k < 24; k++) {
    const at = (ax ? g.w : g.h) * (k / 24 - 0.5), hits = [];
    for (const l of loops) for (let i = 0; i < l.length; i++) {
      const p = l[i], q = l[(i + 1) % l.length], a = p[1 - ax], b = q[1 - ax];
      if ((a <= at) !== (b <= at)) hits.push(p[ax] + (at - a) / (b - a) * (q[ax] - p[ax]));
    }
    hits.sort((a, b) => a - b);
    assert.equal(hits.length % 2, 0, 'outlines are closed');
    for (let i = 0; i < hits.length; i += 2) out.push(hits[i + 1] - hits[i]);
  }
  return out;
}
// The usual line width: cuts along a stroke are long, so the lower quartile is across.
const width = (v) => v.slice().sort((a, b) => a - b)[v.length >> 2];

test('the loader says how a character is written', async () => {
  const got = await loader.loadMany('長东太她凹𠮷');
  assert.deepEqual(got.map(g => [g.ch, g.kind, g.as]), [
    ['長', 'own', null], ['东', 'alias', '東'], ['太', 'loan', '泰'], ['她', 'made', null], ['凹', null, null], ['𠮷', null, null],
  ]);
  assert.equal(got[4].glyph, null);
  assert.ok(got.slice(0, 4).every(g => g.glyph.s.length > 0));
  assert.equal((await loader.load('constructor')).kind, null);
});

test('a failed data file can be loaded again', async () => {
  let n = 0;
  const flaky = createLoader({ fetchChunk: (i) => { if (!n++) throw new Error('offline'); return JSON.parse(readFileSync(file(i), 'utf8')); } });
  await assert.rejects(flaky.load('長'), /offline/);
  assert.equal((await flaky.load('長')).kind, 'own');
});

test('fetches files below baseUrl', async () => {
  const seen = [], real = globalThis.fetch;
  globalThis.fetch = async (url) => { seen.push(url); return { ok: false, status: 404 }; };
  try { await assert.rejects(createLoader({ baseUrl: '/ink/' }).load('長'), /404/); } finally { globalThis.fetch = real; }
  assert.deepEqual(seen, [`/ink/d${String('長'.codePointAt(0) % 64).padStart(2, '0')}.json`]);
});

for (const [name, o] of Object.entries({
  square: {}, 'tall box': { box: { x: 130, y: 50, w: 240, h: 400 } }, 'wide box': { box: { x: 50, y: 130, w: 400, h: 240 } },
  白文: { style: 'bai' }, 'left to right': { order: 'ltr' }, grid: { grid: true, style: 'bai' }, 'round 0': { round: 0 },
})) test(`ink stays inside the box: ${name}`, async () => {
  for (const text of ['一', '李白', '王小明', '長樂未央', '漢委奴國王', '千秋萬歲長毋相忘', '日利千金萬世昌樂富']) {
    const r = await carve(text, o), b = o.box ?? box;
    assert.equal(r.glyphs.map(g => g.ch).join(''), text);
    assert.deepEqual(r.rows.flat(), Array.from(text, (_, i) => i));
    r.glyphs.forEach((g, i) => {
      assert.ok(g.d && loopsOf(g.d).length);
      assert.ok(g.cx - g.w / 2 > b.x && g.cx + g.w / 2 < b.x + b.w && g.cy - g.h / 2 > b.y && g.cy + g.h / 2 < b.y + b.h, `${text} ${g.ch}`);
      // boxes of two characters may touch only by a hair, however the strokes sway
      for (const q of r.glyphs.slice(i + 1)) {
        const dx = Math.abs(g.cx - q.cx) - (g.w + q.w) / 2, dy = Math.abs(g.cy - q.cy) - (g.h + q.h) / 2;
        assert.ok(Math.max(dx, dy) > -r.spacing * 0.5, `${text}: ${g.ch} ${q.ch}`);
      }
    });
  }
});

test('line widths stay together all over the face', async () => {
  for (const text of ['長樂未央', '天下泰平', '大吉']) {
    // open characters are cut bolder, by a quarter at most
    const flat = await carve(text, { hand: 0, flow: 0, swell: 0 }), m = flat.glyphs.map(g => width(runs(g)) / flat.stroke);
    assert.ok(Math.min(...m) > 0.9 && Math.max(...m) < 1.27, `${text}: ${m.map(v => v.toFixed(2))}`);
    // and strokes with room beside them another 35% (朱文)
    const r = await carve(text, { hand: 0, flow: 0 });
    for (const g of r.glyphs) { const v = width(runs(g)) / r.stroke; assert.ok(v > 0.85 && v < 1.25 * 1.35 + 0.02, `${text} ${g.ch}: ${v}`); }
  }
});

test('free ends close in half an oval, not square', async () => {
  for (const style of ['zhu', 'bai']) {
    const g = (await carve('一', { style, hand: 0, flow: 0, folds: 0 })).glyphs[0], loops = loopsOf(g.d), half = g.h / 2;
    assert.equal(loops.length, 1);
    // height of the ink `d` half-heights in from either tip
    const tall = (d, side) => {
      const at = side * (g.w / 2 - d * half), ys = [], l = loops[0];
      l.forEach((p, i) => { const q = l[(i + 1) % l.length]; if ((p[0] <= at) !== (q[0] <= at)) ys.push(p[1] + (at - p[0]) / (q[0] - p[0]) * (q[1] - p[1])); });
      return (Math.max(...ys) - Math.min(...ys)) / g.h;
    };
    for (const side of [-1, 1]) {
      const v = [0.1, 0.3, 0.6, 1, 1.5].map(d => tall(d, side));
      assert.ok(v[0] < 0.5 && v[1] < 0.75 && v[2] < 0.93 && v[4] > 0.97, `${style}: ${v.map(n => n.toFixed(2))}`);
    }
  }
});

test('turns are round outside and whole, even at round 0', async () => {
  for (const style of ['zhu', 'bai']) {
    const r = await carve('日', { style, round: 0, hand: 0, flow: 0 }), g = r.glyphs[0], ink = loopsOf(g.d).flat();
    for (const x of [-g.w / 2, g.w / 2]) for (const y of [-g.h / 2, g.h / 2]) {
      // from where the outer sides would meet: 0 for a sharp corner, over half a stroke for a notch
      const d = Math.min(...ink.map(p => Math.hypot(p[0] - x, p[1] - y))) / r.stroke;
      assert.ok(d > 0.15 && d < 0.4, `${style}: ${d.toFixed(2)}`);
    }
  }
});

test('inner corners are rounded, straight edges stay put', async () => {
  for (const style of ['zhu', 'bai']) {
    const r = await carve('日', { style, hand: 0, flow: 0 }), loops = loopsOf(r.glyphs[0].d).sort((a, b) => Math.abs(area(b)) - Math.abs(area(a)));
    const hole = loops.find(l => area(l) * area(loops[0]) < 0), xs = hole.map(p => p[0]), ys = hole.map(p => p[1]);
    for (const x of [Math.min(...xs), Math.max(...xs)]) for (const y of [Math.min(...ys), Math.max(...ys)]) {
      const d = Math.min(...hole.map(p => Math.hypot(p[0] - x, p[1] - y))) / r.stroke;
      assert.ok(d > 0.07 && d < 0.2, `${style}: ${d.toFixed(2)}`);
    }
    // the ground lost to the four arcs, and nothing along the sides
    const full = (Math.max(...xs) - Math.min(...xs)) * (Math.max(...ys) - Math.min(...ys)), lost = (full - Math.abs(area(hole))) / r.stroke ** 2;
    assert.ok(lost > 0.02 && lost < 0.25, `${style}: ${lost.toFixed(3)}`);
  }
});

test('columns read from the right, rows from the left', async () => {
  const side = (r) => r.glyphs.map(g => (g.cx > 250 ? 'r' : 'l') + (g.cy > 250 ? 'b' : 't')).join(' ');
  assert.equal(side(await carve('長樂未央')), 'rt rb lt lb');
  assert.equal(side(await carve('長樂未央', { order: 'ltr' })), 'lt rt lb rb');
  const name = await carve('王小明');
  assert.deepEqual(name.rows, [[0], [1, 2]]);
});

test('the same seed carves the same seal, another seed another one', async () => {
  const [a, b, c] = [await carve('長樂'), await carve('長樂'), await carve('長樂', { seed: 8 })];
  assert.deepEqual(a, b);
  assert.notEqual(a.glyphs[0].d, c.glyphs[0].d);
});

test('results scale with the box', async () => {
  const a = await carve('長樂'), b = await carve('長樂', { box: { x: 0, y: 0, w: 40, h: 40 } });
  a.glyphs.forEach((g, i) => assert.ok(Math.abs((g.cx - 50) / 10 - b.glyphs[i].cx) < 0.02 && Math.abs(g.w / 10 - b.glyphs[i].w) < 0.02));
});

test('a missing character keeps its place, empty', async () => {
  const r = await carve('長凹');
  assert.equal(r.glyphs.length, 2);
  assert.equal(r.glyphs[1].d, '');
  assert.ok(r.glyphs[1].cell.w > 0);
  assert.deepEqual(carveSeal([], { box }).glyphs, []);
});

test('grid lines separate the characters', async () => {
  for (const order of ['rtl', 'ltr']) {
    const r = await carve('千秋萬歲長毋相忘', { grid: true, order });
    assert.equal(r.guides.length, 7);
    for (const l of r.guides) for (const g of r.glyphs) {
      const x = [g.cx - g.w / 2, g.cx + g.w / 2], y = [g.cy - g.h / 2, g.cy + g.h / 2];
      const over = l.x1 === l.x2 ? l.x1 > x[0] && l.x1 < x[1] && Math.min(l.y1, l.y2) < y[1] && Math.max(l.y1, l.y2) > y[0]
        : l.y1 > y[0] && l.y1 < y[1] && Math.min(l.x1, l.x2) < x[1] && Math.max(l.x1, l.x2) > x[0];
      assert.ok(!over, `${order} ${g.ch}`);
    }
  }
});

test('contour closes every outline and runs holes the other way', () => {
  const w = 40, F = Array.from({ length: w * w }, (_, k) => { const r = Math.hypot(k % w - 20, (k / w | 0) - 20); return Math.min(15 - r, r - 7); });
  const loops = contour(F, w, w), rings = loops.map(l => area(Array.from({ length: l.length / 2 }, (_, i) => [l[2 * i], l[2 * i + 1]]))).sort((a, b) => b - a);
  assert.equal(rings.length, 2);
  assert.ok(Math.abs(rings[0] - Math.PI * 225) < 8 && Math.abs(rings[1] + Math.PI * 49) < 5, String(rings));
  assert.ok(simplify(loops[0], 0.2).length < loops[0].length / 2);
  // ink that runs off the samples is still closed
  assert.equal(contour(new Array(100).fill(1), 10, 10).length, 1);
});
