// Renders seals to a PNG in Node, for checking changes without a browser.
// Usage: npm install, then
//   node tools/render.mjs 长乐未央 zhu out.png
//   node tools/render.mjs 长乐未央 bai out.png '{"wear":0.6,"paper":true,"size":1600}'
import { createCanvas } from '@napi-rs/canvas';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { renderSeal, drawPaper } from '../seal.js';
import { glyphLoader } from '../glyphs.js';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const glyphOf = glyphLoader(async (p) => JSON.parse(fs.readFileSync(path.join(root, p), 'utf8')));

const [text = '长乐未央', style = 'zhu', out = 'seal.png', extra = '{}'] = process.argv.slice(2);
const chars = await Promise.all([...text].filter(c => /\p{Script=Han}/u.test(c)).slice(0, 9).map(glyphOf));
const o = { size: 1200, style, seed: 7, weight: 0.62, folds: 0.3, round: 0.4, flow: 0.7, hand: 0.5, wear: 0.35, dry: 0.4, grid: false, paper: false, ...JSON.parse(extra) };
let canvas = createCanvas(10, 10);
renderSeal(canvas, chars, o);
if (o.paper) {
  const seal = canvas, pad = Math.round(o.size / 8);
  canvas = createCanvas(o.size + 2 * pad, o.size + 2 * pad);
  const x = canvas.getContext('2d');
  drawPaper(x, canvas.width, canvas.height);
  x.globalCompositeOperation = 'multiply';
  x.drawImage(seal, pad, pad);
}
fs.writeFileSync(out, canvas.toBuffer('image/png'));
const list = (f) => chars.filter(c => c.from === f).map(c => c.ch).join('');
console.log(`wrote ${out}`, `拼合: ${list('made') || '无'}`, `楷书: ${list('kai') || '无'}`, `缺: ${list(null) || '无'}`);
