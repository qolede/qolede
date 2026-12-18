// 【追加 0.1111】PDF のフォームの欄を描く (FPDF_FFLDraw)。埋め込みの PDFium の Worker を Node で動かし、見本の PDF を描いて画素を数える
import { beforeAll, describe, expect, test } from 'vitest';
import fs from 'node:fs';
import { formPdf } from '../fixtures/pdf-form-make.mjs';
import { decodePackBytes } from '../../tools/pack-codec.mjs';   // 【変更 0.9712】部品は Brotli (gzip も広げる)

type Msg = { id: number; [k: string]: any };
const msgs: Msg[] = [];
let nextId = 0;
function call(m: Record<string, unknown>): Promise<Msg> {
  const id = ++nextId;
  return new Promise((res) => {
    const t = setInterval(() => { const r = msgs.find(x => x.id === id); if (r) { clearInterval(t); res(r); } }, 5);
    (globalThis as any).self.onmessage({ data: Object.assign({ id }, m) });
  });
}

beforeAll(async () => {
  const u8 = decodePackBytes(Buffer.from(fs.readFileSync('src/vendor/packs/qd-pdfium-pack.b64', 'utf8').trim(), 'base64'));
  const hl = u8.readUInt32LE(0);
  const head = JSON.parse(u8.subarray(4, 4 + hl).toString('utf8'));
  const part = (n: string) => u8.subarray(4 + hl + head[n].o, 4 + hl + head[n].o + head[n].n);
  const self = { location: { href: 'file:///pdfium-worker.js' }, postMessage: (m: Msg) => { msgs.push(m); }, onmessage: null as any };
  Object.assign(globalThis, { self, location: self.location, importScripts: () => {}, WorkerGlobalScope: function WorkerGlobalScope() {} });   // 【変更 0.1130】3.x の glue は WorkerGlobalScope で Worker と見分ける
  // 【変更 0.1130】3.x の glue は Node を見つけると止まる (Worker 用の作り)。process を隠して読む
  (0, eval)('(function (process) {\n' + part('pdfium-worker.js').toString('utf8') + '\n})();');
  const wasm = part('pdfium.wasm');
  const r = await call({ cmd: 'init', wasm: wasm.buffer.slice(wasm.byteOffset, wasm.byteOffset + wasm.length) });
  expect(r.error).toBeUndefined();
}, 60000);

// 描いた画素の中の、四角 (pt。PDF の下からの座標) の中の青い字・灰色の画素の数
async function draw(opts: { need?: boolean; ap?: boolean }, region = false) {
  const pdf = formPdf(opts);
  const o = await call({ cmd: 'open', data: pdf.buffer });
  const r = region
    ? await call({ cmd: 'region', doc: o.doc, index: 0, x: 0, y: 0, width: 300, height: 200, pageWidth: 300, pageHeight: 200, rotate: 0 })
    : await call({ cmd: 'render', doc: o.doc, index: 0, width: 300, height: 200 });
  await call({ cmd: 'close', doc: o.doc });
  const px = new Uint8Array(r.rgba);
  const count = (x0: number, y0: number, x1: number, y1: number, f: (r: number, g: number, b: number) => boolean) => {
    let n = 0;
    for (let y = 200 - y1; y < 200 - y0; y++) for (let x = x0; x < x1; x++) { const i = (y * 300 + x) * 4; if (f(px[i], px[i + 1], px[i + 2])) n++; }
    return n;
  };
  const blue = (r: number, g: number, b: number) => b > 150 && r < 100 && g < 100;
  const dark = (r: number, g: number, b: number) => r < 100 && g < 100 && b < 100;
  const gray = (r: number, g: number, b: number) => Math.abs(r - 128) < 12 && Math.abs(g - 128) < 12 && Math.abs(b - 128) < 12;
  return {
    form: o.form,
    nameBlue: count(20, 120, 280, 160, blue),
    numDark: count(20, 40, 280, 90, dark),
    numGray: count(20, 40, 280, 90, gray),
    numBlue: count(20, 40, 280, 90, blue),
  };
}

describe('フォームの欄', () => {
  test('外観の無い欄の値を描く (これまでは空欄だった)', async () => {
    const d = await draw({});
    expect(d.form).toBe(true);
    expect(d.nameBlue).toBeGreaterThan(300);
    expect(d.numDark).toBeGreaterThan(200);
  });
  test('外観のある欄は外観で描く (二重に描かない)', async () => {
    const d = await draw({ ap: true });
    expect(d.numGray).toBeGreaterThan(4000);
    expect(d.numBlue).toBeGreaterThan(100);
  });
  test('NeedAppearances true なら値で描き直す (Acrobat と同じ)', async () => {
    const d = await draw({ ap: true, need: true });
    expect(d.numGray).toBeLessThan(100);   // 【変更 0.1130】字の縁のぼかしの灰色 (2.15.1 は 36、3.6 は 51)。外観の灰色の四角なら 5,946
    expect(d.numDark).toBeGreaterThan(200);
  });
  test('一部だけ描く region でも欄を描く', async () => {
    const d = await draw({}, true);
    expect(d.nameBlue).toBeGreaterThan(300);
  });
});
