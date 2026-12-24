// Renders a seal to a PNG in Node, for checking changes without a browser.
// Usage: npm install, then: node tools/render.mjs 长乐未央 zhu out.png
import { createCanvas } from '@napi-rs/canvas';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { renderSeal } from '../seal.js';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const cache = {};
const strokesOf = (ch) => {
  const k = ch.codePointAt(0) % 64;
  cache[k] ??= JSON.parse(fs.readFileSync(path.join(root, 'data', `d${String(k).padStart(2, '0')}.json`), 'utf8'));
  const s = cache[k][ch];
  return s ? s.map(st => { const p = []; for (let i = 0; i < st.length; i += 2) p.push([st[i], st[i + 1]]); return p; }) : null;
};

const [text = '长乐未央', style = 'zhu', out = 'seal.png'] = process.argv.slice(2);
const chars = [...text].filter(c => /\p{Script=Han}/u.test(c)).slice(0, 9).map(ch => ({ ch, strokes: strokesOf(ch) }));
const opts = { size: 1200, style, seed: 7, fill: 0.9, weight: 0.7, folds: 0.6, wear: 0.35, round: 0.7, hand: 0.6, grid: false };
const canvas = createCanvas(10, 10);
renderSeal(canvas, chars, opts, (w, h) => createCanvas(w, h));
fs.writeFileSync(out, canvas.toBuffer('image/png'));
console.log(`wrote ${out}`, chars.filter(c => !c.strokes).map(c => c.ch).join('') ? '(missing: ' + chars.filter(c => !c.strokes).map(c => c.ch).join('') + ')' : '');
