// 【追加 0.1891】34 回目のレビューの R1: PDF の本文で探した所の印の四角 (textRects) を、画面に出すページ (/Rotate で回し、/CropBox で切ったもの) の
// 座標で返す。埋め込みの PDFium の Worker を Node で動かし (pdf-form-1111 と同じ)、四角の中に描いた字の画素があるかを数える
import { beforeAll, describe, expect, test } from 'vitest';
import fs from 'node:fs';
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
  Object.assign(globalThis, { self, location: self.location, importScripts: () => {}, WorkerGlobalScope: function WorkerGlobalScope() {} });
  (0, eval)('(function (process) {\n' + part('pdfium-worker.js').toString('utf8') + '\n})();');
  const wasm = part('pdfium.wasm');
  const r = await call({ cmd: 'init', wasm: wasm.buffer.slice(wasm.byteOffset, wasm.byteOffset + wasm.length) });
  expect(r.error).toBeUndefined();
}, 60000);

/** 同じ中身 (左上寄りに HELLO) のページを 4 枚: 普通・/Rotate 90・/CropBox の左下が 0,0 でない・その両方 (/Rotate 270) */
function pdf(): Uint8Array {
  const content = 'BT /F1 40 Tf 100 650 Td (HELLO) Tj ET';
  const page = (extra: string) => '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] ' + extra + ' /Resources << /Font << /F1 4 0 R >> >> /Contents 3 0 R >>';
  const objs = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [5 0 R 6 0 R 7 0 R 8 0 R] /Count 4 >>',
    '<< /Length ' + content.length + ' >>\nstream\n' + content + '\nendstream',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    page(''), page('/Rotate 90'), page('/CropBox [50 100 562 792]'), page('/CropBox [50 100 562 792] /Rotate 270'),
  ];
  let s = '%PDF-1.5\n';
  const xref: number[] = [];
  objs.forEach((o, i) => { xref.push(s.length); s += (i + 1) + ' 0 obj\n' + o + '\nendobj\n'; });
  const xa = s.length;
  s += 'xref\n0 ' + (objs.length + 1) + '\n0000000000 65535 f \n' + xref.map(v => String(v).padStart(10, '0') + ' 00000 n \n').join('');
  s += 'trailer\n<< /Size ' + (objs.length + 1) + ' /Root 1 0 R >>\nstartxref\n' + xa + '\n%%EOF\n';
  return new TextEncoder().encode(s);
}

describe('PDF の本文で探した所の印 (R1)', () => {
  test('回したページ・切ったページでも、印の四角が描いた字の上にある', async () => {
    const o = await call({ cmd: 'open', data: pdf().buffer });
    for (let index = 0; index < 4; index++) {
      const size = await call({ cmd: 'page', doc: o.doc, index });
      const W = Math.round(size.width), H = Math.round(size.height);
      const t = await call({ cmd: 'text', doc: o.doc, index });
      const at = String(t.text).indexOf('HELLO');
      expect(at).toBeGreaterThanOrEqual(0);
      const rr = await call({ cmd: 'textRects', doc: o.doc, index, ranges: [[at, 5]] });
      const rects: number[][] = rr.rects[0];
      expect(rects.length).toBeGreaterThan(0);
      // 1 pt = 1 画素で描いて、字の画素 (黒) を四角の中と外で数える
      const img = await call({ cmd: 'render', doc: o.doc, index, width: W, height: H });
      const px = new Uint8Array(img.rgba);
      let inside = 0, all = 0;
      const box = rects.map(([l, t2, r, b]) => [Math.floor(l) - 1, Math.floor(H - t2) - 1, Math.ceil(r) + 1, Math.ceil(H - b) + 1]);
      for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
        const i = (y * W + x) * 4;
        if (px[i] < 100 && px[i + 1] < 100 && px[i + 2] < 100) {
          all++;
          if (box.some(([x0, y0, x1, y1]) => x >= x0 && x < x1 && y >= y0 && y < y1)) inside++;
        }
      }
      // 四角は [左, 上, 右, 下] の順 (上 > 下)、ページの中
      for (const [l, t2, r, b] of rects) { expect(l).toBeLessThan(r); expect(b).toBeLessThan(t2); expect(l).toBeGreaterThanOrEqual(0); expect(r).toBeLessThanOrEqual(W + 1); expect(b).toBeGreaterThanOrEqual(-1); expect(t2).toBeLessThanOrEqual(H + 1); }
      expect(all).toBeGreaterThan(200);
      expect(inside / all).toBeGreaterThan(0.95);
    }
    await call({ cmd: 'close', doc: o.doc });
  }, 60000);
});
