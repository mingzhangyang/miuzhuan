// glyphs.js: finds the glyph for a character.
//   data/seal/dNN.json  缪篆 glyphs (see scripts/sealdata/build.py for the format)
//   data/dNN.json       regular-script medians, only read when there is no seal form
import { kaishuGlyph } from './kaishu.js';

const file = (dir, ch) => `${dir}/d${String(ch.codePointAt(0) % 64).padStart(2, '0')}.json`;

function unpack(v) {
  const made = v[v.length - 1] === '+';
  const s = (made ? v.slice(2, -1) : v.slice(2)).map(f => {
    const p = [];
    for (let i = 0; i < f.length; i += 2) p.push([f[i] / 10, f[i + 1] / 10]);
    return p;
  });
  return { glyph: { w: v[0] / 10, h: v[1] / 10, s }, from: made ? 'made' : 'seal' };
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
    return { ch, glyph: kaishuGlyph(strokes), from: 'kai' };
  };
}
