// 【追加 0.10751】.ppt の予備の読み取りを自前の Rust (rust/ppt) に替えるときの物差し。
//   node tools/ppt-yardstick.mjs <.ppt の一覧 (1 行に 1 つのパス)> <出力の JSON>
// 0.10757 までの 2 つの予備 (@file-viewer/ppt・@web-ppt/core。【変更 0.10758】今は devDependencies の node_modules から) で各ファイルを開き、開けたか・スライドの数・大きさ・
// スライドごとの文字 (描いた SVG の文字) と時間を書く。試験 tests/unit/wasm-ppt-10751.test.ts が QD_PPT_YARD で読み、
// 自前の読み取りが「2 つのどちらかが開けるものは全部開ける」かを比べる。見本はリポジトリに入れない
// (Apache POI の test-data/slideshow と LibreOffice の sd/qa/unit/data を手元に取ってきて使った。2026-12-19 は 220 個)。
// 文字の幅は測らない (canvas が無い。部品は字数から見積もる)。
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { root } from './assemble.mjs';

const [listFile, out] = process.argv.slice(2);
if (!listFile || !out) { console.error('使い方: node tools/ppt-yardstick.mjs <一覧> <出力の JSON>'); process.exit(1); }
// 【変更 0.10758】2 つの部品は同梱をやめた (src/vendor から外した) ので、devDependencies の node_modules から読む
globalThis.document = { createElement: () => ({ getContext: () => null }) };
const pj = await import(pathToFileURL(path.join(root, 'node_modules', '@file-viewer', 'ppt', 'dist', 'pptjs.mjs')).href);
const wp = await import('@web-ppt/core');
const txt = (s) => s.replace(/<style[\s\S]*?<\/style>/g, '').replace(/<[^>]*>/g, ' ').replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll('&quot;', '"').replaceAll('&#39;', "'").replaceAll('&amp;', '&').replace(/\s+/g, ' ').trim();   // HTML から文字だけを取り出す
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
const ok = (x) => x && !x.err && x.slides > 0;   // 読めてスライドがあるか
console.log('ファイル ' + res.length + '、@file-viewer/ppt ' + res.filter(r => ok(r.a)).length + '、@web-ppt/core ' + res.filter(r => ok(r.b)).length + '、どちらか ' + res.filter(r => ok(r.a) || ok(r.b)).length);
