// 【追加 0.594】版の HTML を file:// で開き、CAD 解析の Worker で inflate の WASM が動くことと、TypeScript の版と図面が同じことを確かめる。
//   node tests/regress/inflate-wasm-smoke.mjs <HTML> [DWF・DGN のファイル ...]
// 見本を渡さなければ ../samples の DGN V8・DWF を使う。出すのは Worker に渡してから結果が届くまでの時間 (7 回の中央値)。
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';

const [html, ...rest] = process.argv.slice(2);
const files = rest.length ? rest : ['dgn/House_Model.dgn', 'dgn/Microstation2DSamples9.dgn', 'dwf/l-flr1.dwf', 'dwf/int1.dwf'].map(f => path.resolve('..', 'samples', f));
const browser = await chromium.launch(process.env.QD_BROWSER ? { executablePath: process.env.QD_BROWSER } : { channel: 'msedge' });
const page = await browser.newPage();
const errors = [];
page.on('pageerror', e => errors.push(String(e)));
await page.goto(pathToFileURL(path.resolve(html)).href);
await page.waitForFunction(() => window.QdCadWorker);
const packLen = await page.evaluate(() => (document.getElementById('qd-inflate-pack')?.textContent || '').trim().length);
if (!packLen) { console.error('qd-inflate-pack がありません'); process.exit(1); }
let ng = 0;
for (const file of files) {
  const r = await page.evaluate(async ({ b64, name }) => {
    const bin = Uint8Array.from(atob(b64), c => c.charCodeAt(0));
    const pack = document.getElementById('qd-inflate-pack').textContent.replace(/\s+/g, '');
    const ext = name.split('.').pop().toLowerCase();
    const once = usePack => new Promise((resolve, reject) => {
      const w = new window.QdCadWorker(), t0 = performance.now();
      w.onmessage = e => { const ms = performance.now() - t0; w.terminate(); e.data.success ? resolve({ ms, doc: e.data }) : reject(new Error(e.data.error)); };
      w.onerror = e => { w.terminate(); reject(new Error(e.message)); };
      const buffer = bin.buffer.slice(0);
      w.postMessage({ buffer, fileName: name, ext, inflatePack: usePack ? pack : undefined }, [buffer]);
    });
    const med = a => a.sort((x, y) => x - y)[a.length >> 1];
    const ts = [], ws = [];
    let same = true, a, b;
    for (let i = 0; i < 7; i++) {
      a = await once(false); ts.push(a.ms);
      b = await once(true); ws.push(b.ms);
      same &&= JSON.stringify(a.doc) === JSON.stringify(b.doc);
    }
    return { ts: med(ts), wasm: med(ws), same };
  }, { b64: fs.readFileSync(file).toString('base64'), name: path.basename(file) });
  if (!r.same) ng++;
  console.log(`${path.basename(file)}: TS ${r.ts.toFixed(0)} ms / WASM ${r.wasm.toFixed(0)} ms / 図面 ${r.same ? '同じ' : '違う'}`);
}
const warm = await page.evaluate(async () => {
  const pack = document.getElementById('qd-inflate-pack').textContent.replace(/\s+/g, '');
  const src = `onmessage=async e=>{const t=performance.now();const gz=Uint8Array.from(atob(e.data),c=>c.charCodeAt(0));const w=await new Response(new Blob([gz]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();await WebAssembly.instantiate(w);postMessage(performance.now()-t)}`;
  const worker = new Worker(URL.createObjectURL(new Blob([src])));
  return new Promise(res => { worker.onmessage = e => res(e.data); worker.postMessage(pack); });
});
console.log(`pack の展開と起動 (新しい Worker で 1 回): ${warm.toFixed(1)} ms`);
await browser.close();
if (errors.length || ng) { console.error('NG', errors); process.exit(1); }
console.log('エラーなし');
