// glyphs.js: finds the glyph for a character.
//   data/seal/dNN.json  缪篆 glyphs (see scripts/sealdata/build.py for the format)
//   data/dNN.json       regular-script medians, only read when there is no seal form
import { kaishuGlyph } from './kaishu.js';

const file = (dir, ch) => `${dir}/d${String(ch.codePointAt(0) % 64).padStart(2, '0')}.json`;

// Gentle bends for strokes that come without any: a bar between two legs
// arches, a cup sags, and legs that end in the open splay a little.
function natural(s, all) {
  const n = s.length - 1, shut = n > 3 && Math.hypot(s[0][0] - s[n][0], s[0][1] - s[n][1]) < 0.05;
  if (n < 2) return null;
  const near = (p, a, b) => Math.hypot(Math.max(Math.min(a[0], b[0]) - p[0], 0, p[0] - Math.max(a[0], b[0])), Math.max(Math.min(a[1], b[1]) - p[1], 0, p[1] - Math.max(a[1], b[1]))) < 0.5;
  const open = (p) => !all.some(t => t !== s && t.some((q, i) => i && near(p, t[i - 1], q)));
  return Array.from({ length: n }, (_, i) => {
    const a = s[i], b = s[i + 1], o = Math.abs(a[0] - b[0]) > Math.abs(a[1] - b[1]) ? 1 : 0;
    const prev = s[i - 1] || (shut ? s[n - 1] : null), next = s[i + 2] || (shut ? s[1] : null);
    const p = prev ? Math.sign(prev[o] - a[o]) : 0, q = next ? Math.sign(next[o] - b[o]) : 0;
    if (p && p === q) return [0.1, -0.05, -0.1, -0.05, 0.1].map(v => v * p);
    if (p && !next && open(b)) return [0.05, 0, -0.06, -0.14, -0.24].map(v => v * p);
    if (q && !prev && open(a)) return [-0.24, -0.14, -0.06, 0, 0.05].map(v => v * q);
    return [0, 0, 0];
  });
}

function unpack(v) {
  const made = v[v.length - 1] === '+';
  const s = (made ? v.slice(2, -1) : v.slice(2)).map(f => {
    const p = [], way = typeof f[f.length - 1] === 'string' ? f[f.length - 1] : '', n = f.length - (way ? 1 : 0);
    for (let i = 0; i < n; i += 2) p.push([f[i] / 10, f[i + 1] / 10]);
    if (way) {
      // offsets of each run from dead straight, in slots
      p.sway = [];
      for (let i = 0, k = 0; i + 3 < n; i += 2) {
        const m = Math.max(Math.abs(f[i + 2] - f[i]), Math.abs(f[i + 3] - f[i + 1])) > 14 ? 5 : 3;
        p.sway.push(Array.from(way.slice(k, k += m), c => (c.charCodeAt(0) - 77) * 0.06));
      }
    }
    return p;
  });
  for (const p of s) p.sway ??= natural(p, s);
  return { glyph: { w: v[0] / 10, h: v[1] / 10, s }, from: made ? 'made' : 'seal' };
}

// Which data file (0..63) holds a character.
export const chunkOf = (ch) => ch.codePointAt(0) % 64;

// For other projects: says what the data has for a character and leaves the
// decision to them. baseUrl is the folder with the files of data/seal/;
// fetchChunk(i) replaces fetch. load(ch) resolves to {ch, kind, as, glyph}:
//   'own'    the 《说文》 form            'made'  put together from components
//   'alias'  written with `as`, another form of the same character (东 → 東)
//   'loan'   written with `as`, a customary loan (太 → 泰)
//   null     not in the data
// For 'alias' and 'loan', `made` tells whether `as` itself was put together.
export function createLoader({ baseUrl = 'data/seal/', fetchChunk } = {}) {
  const cache = new Map();
  const chunk = (ch) => {
    const i = chunkOf(ch);
    if (!cache.has(i)) {
      const got = Promise.resolve(fetchChunk ? fetchChunk(i) : fetch(`${baseUrl}d${String(i).padStart(2, '0')}.json`).then(r => {
        if (!r.ok) throw new Error(`glyph data ${i}: HTTP ${r.status}`);
        return r.json();
      }));
      cache.set(i, got);
      got.catch(() => cache.delete(i));
    }
    return cache.get(i);
  };
  const find = async (ch) => { const d = await chunk(ch); return Object.hasOwn(d, ch) ? d[ch] : undefined; };
  const load = async (ch) => {
    const v = await find(ch);
    if (!v) return { ch, kind: null, as: null, made: false, glyph: null };
    if (typeof v !== 'string') { const { glyph, from } = unpack(v); return { ch, kind: from === 'made' ? 'made' : 'own', as: null, made: from === 'made', glyph }; }
    const as = v[0] === '=' ? v.slice(1) : v, { glyph, from } = unpack(await find(as));
    return { ch, kind: v[0] === '=' ? 'loan' : 'alias', as, made: from === 'made', glyph };
  };
  return { load, loadMany: (text) => Promise.all(Array.from(text, load)) };
}

// getJSON(path) -> Promise. Returns ch -> Promise<{ch, glyph, from}>, where
// from is 'seal', 'made' (put together from components), 'kai' or null; `as`
// names the loan character used instead, if any (其 is written 箕).
export function glyphLoader(getJSON, root = 'data') {
  const cache = new Map();
  const load = (path) => {
    if (!cache.has(path)) cache.set(path, getJSON(path).catch(e => { cache.delete(path); throw e; }));
    return cache.get(path);
  };
  return async (ch) => {
    let v = (await load(file(root + '/seal', ch)))[ch];
    let as = null;
    if (typeof v === 'string') {
      if (v[0] === '=') { v = v.slice(1); as = v; }
      v = (await load(file(root + '/seal', v)))[v];
    }
    if (v) return { ch, ...unpack(v), as };
    const k = (await load(file(root, ch)))[ch];
    if (!k) return { ch, glyph: null, from: null };
    const strokes = k.map(st => { const p = []; for (let i = 0; i < st.length; i += 2) p.push([st[i], st[i + 1]]); return p; });
    const glyph = kaishuGlyph(strokes);
    for (const s of glyph.s) s.sway = natural(s, glyph.s);
    return { ch, glyph, from: 'kai' };
  };
}
