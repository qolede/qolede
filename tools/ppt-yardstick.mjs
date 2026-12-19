// 【追加 0.10751】.ppt の予備の読み取りを自前の Rust (rust/ppt) に替えるときの物差し。
//   node tools/ppt-yardstick.mjs <.ppt の一覧 (1 行に 1 つのパス)> <出力の JSON>
// 今の 2 つの予備 (@file-viewer/ppt・@web-ppt/core、src/vendor の部品) で各ファイルを開き、開けたか・スライドの数・大きさ・
// スライドごとの文字 (描いた SVG の文字) と時間を書く。試験 tests/unit/wasm-ppt-10751.test.ts が QD_PPT_YARD で読み、
// 自前の読み取りが「2 つのどちらかが開けるものは全部開ける」かを比べる。見本はリポジトリに入れない
// (Apache POI の test-data/slideshow と LibreOffice の sd/qa/unit/data を手元に取ってきて使った。2026-12-19 は 220 個)。
// 文字の幅は測らない (canvas が無い。部品は字数から見積もる)。
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { root } from './assemble.mjs';
import { decodePack } from './pack-codec.mjs';

const [listFile, out] = process.argv.slice(2);
if (!listFile || !out) { console.error('使い方: node tools/ppt-yardstick.mjs <一覧> <出力の JSON>'); process.exit(1); }
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ppt-yard-'));
const load = async (name, pack) => {
  const f = path.join(tmp, name + '.mjs');
  fs.writeFileSync(f, decodePack(fs.readFileSync(path.join(root, 'src', 'vendor', pack), 'utf8')));
  return import(pathToFileURL(f).href);
};
globalThis.document = { createElement: () => ({ getContext: () => null }) };
const pj = await load('pptjs', 'pptjs/pptjs.mjs.br.b64.txt');
const wp = await load('webppt', 'webppt/webppt.mjs.br.b64.txt');
const txt = (s) => s.replace(/<style[\s\S]*?<\/style>/g, '').replace(/<[^>]*>/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();
const res = [];
for (const f of fs.readFileSync(listFile, 'utf8').split('\n').map(s => s.trim()).filter(Boolean)) {
  const b = fs.readFileSync(f);
  const r = { file: f, sha: crypto.createHash('sha256').update(b).digest('hex').slice(0, 16), size: b.length };
  let t = performance.now();
  try {
    const d = pj.parsePpt(new Uint8Array(b));
    r.a = { slides: d.slides.length, w: d.size.width, h: d.size.height, text: [], fail: 0 };
    for (let k = 0; k < d.slides.length; k++) {
      try { r.a.text.push(txt(pj.renderSlide(d, k, { mediaControls: false, fieldLocale: 'ja-JP' }).html)); } catch { r.a.fail++; r.a.text.push(null); }
    }
  } catch (e) { r.a = { err: String(e?.code || e?.message || e).slice(0, 120) }; }
  r.a.ms = Math.round(performance.now() - t);
  t = performance.now();
  try {
    const p = await wp.parse(new Uint8Array(b));
    r.b = { slides: p.slides.length, w: p.width, h: p.height, text: [], fail: 0 };
    for (const s of p.slides) { try { r.b.text.push(txt(await wp.slideToSvgFile(p, s))); } catch { r.b.fail++; r.b.text.push(null); } }
    p.dispose?.();
  } catch (e) { r.b = { err: String(e?.name + ': ' + e?.message).slice(0, 120) }; }
  r.b.ms = Math.round(performance.now() - t);
  res.push(r);
}
fs.writeFileSync(out, JSON.stringify(res));
fs.rmSync(tmp, { recursive: true, force: true });
const ok = (x) => x && !x.err && x.slides > 0;
console.log('ファイル ' + res.length + '、@file-viewer/ppt ' + res.filter(r => ok(r.a)).length + '、@web-ppt/core ' + res.filter(r => ok(r.b)).length + '、どちらか ' + res.filter(r => ok(r.a) || ok(r.b)).length);
