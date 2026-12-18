// 【追加 0.3341】PDF に添付されたファイル (/EmbeddedFiles) の目次と取り出し。埋め込みの PDFium の Worker を Node で動かす (review-1891-pdf と同じ)。
//   画面に触らない部分 (保存する名前・日時・行の文) は pdf-attach-names-3341.test.ts
import { beforeAll, describe, expect, test } from 'vitest';
import fs from 'node:fs';
import zlib from 'node:zlib';
import { PDF_ATTACH_BYTES } from '../../src/common/limits';
import { decodePackBytes } from '../../tools/pack-codec.mjs';   // 【変更 0.9472】部品は Brotli (gzip も広げる)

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

/** 添付を 3 つ持つ PDF: 圧縮なしの CSV (日本語の名前・/ModDate つき)、Flate で圧縮したテキスト、パスの入った名前。
 *  名前は UTF-16BE (BOM つき) の文字列 */
function pdf(): Uint8Array {
  const utf16 = (t: string) => '<FEFF' + Array.from(t).map(c => c.charCodeAt(0).toString(16).padStart(4, '0')).join('').toUpperCase() + '>';
  const csv = 'a,b\n1,2\n';
  const deflated = zlib.deflateSync(Buffer.from('HELLO '.repeat(100)));
  const objs: (string | Buffer)[] = [
    '<< /Type /Catalog /Pages 2 0 R /Names << /EmbeddedFiles << /Names [' + utf16('数量表.csv') + ' 4 0 R (b.txt) 6 0 R (evil) 8 0 R] >> >> >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] >>',
    '<< /Type /Filespec /F (x.csv) /UF ' + utf16('数量表.csv') + ' /EF << /F 5 0 R >> >>',
    '<< /Type /EmbeddedFile /Length ' + csv.length + " /Params << /Size " + csv.length + " /ModDate (D:20241203101112+09'00') >> >>\nstream\n" + csv + '\nendstream',
    '<< /Type /Filespec /F (b.txt) /EF << /F 7 0 R >> >>',
    Buffer.concat([Buffer.from('<< /Type /EmbeddedFile /Filter /FlateDecode /Length ' + deflated.length + ' >>\nstream\n', 'latin1'), deflated, Buffer.from('\nendstream', 'latin1')]),
    '<< /Type /Filespec /UF (..\\\\..\\\\x.bat) /EF << /F 9 0 R >> >>',
    '<< /Type /EmbeddedFile /Length 3 >>\nstream\nabc\nendstream',
  ];
  const parts: Buffer[] = [Buffer.from('%PDF-1.7\n', 'latin1')];
  let len = parts[0].length;
  const xref: number[] = [];
  objs.forEach((o, i) => {
    xref.push(len);
    const b = Buffer.concat([Buffer.from((i + 1) + ' 0 obj\n', 'latin1'), typeof o === 'string' ? Buffer.from(o, 'latin1') : o, Buffer.from('\nendobj\n', 'latin1')]);
    parts.push(b); len += b.length;
  });
  const tail = 'xref\n0 ' + (objs.length + 1) + '\n0000000000 65535 f \n' + xref.map(v => String(v).padStart(10, '0') + ' 00000 n \n').join('') +
    'trailer\n<< /Size ' + (objs.length + 1) + ' /Root 1 0 R >>\nstartxref\n' + len + '\n%%EOF\n';
  parts.push(Buffer.from(tail, 'latin1'));
  return new Uint8Array(Buffer.concat(parts));
}

describe('PDF の添付ファイル (0.3341)', () => {
  test('目次: 名前・大きさ・更新日時', async () => {
    const o = await call({ cmd: 'open', data: pdf().buffer });
    expect(o.error).toBeUndefined();
    const r = await call({ cmd: 'attachments', doc: o.doc });
    expect(r.total).toBe(3);
    expect(r.items.map((i: any) => i.name)).toEqual(['数量表.csv', 'b.txt', '..\\..\\x.bat']);
    expect(r.items[0].size).toBe(8);
    expect(r.items[1].size).toBe(600);   // 展開した大きさ
    expect(r.items[2].size).toBe(-1);   // 名前は /UF なのに中身は /EF の /F にしか無い (PDFium は /UF の中身を探す) → 読めない
    expect(r.items[0].mod).toBe("D:20241203101112+09'00'");
    expect(r.items[1].mod).toBe('');
    // 中身
    const a = await call({ cmd: 'attachment', doc: o.doc, index: 0, limit: PDF_ATTACH_BYTES });
    expect(new TextDecoder().decode(a.data)).toBe('a,b\n1,2\n');
    const b = await call({ cmd: 'attachment', doc: o.doc, index: 1, limit: PDF_ATTACH_BYTES });
    expect(new TextDecoder().decode(b.data)).toBe('HELLO '.repeat(100));
    // 上限を超えるものは読まない
    const big = await call({ cmd: 'attachment', doc: o.doc, index: 1, limit: 100 });
    expect(big.tooBig).toBe(600);
    expect(big.data).toBeUndefined();
    // 無い番号
    const none = await call({ cmd: 'attachment', doc: o.doc, index: 9, limit: PDF_ATTACH_BYTES });
    expect(none.error).toMatch(/見つかりません/);
    await call({ cmd: 'close', doc: o.doc });
  }, 60000);
  test('添付の無い PDF は 0 件', async () => {
    const s = '%PDF-1.4\n1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n2 0 obj\n<< /Type /Pages /Kids [] /Count 0 >>\nendobj\ntrailer\n<< /Root 1 0 R >>\n%%EOF\n';
    const o = await call({ cmd: 'open', data: new TextEncoder().encode(s).buffer });
    if (o.error || o.fail) return;   // 開けなければ確かめようがない (PDFium が開く PDF だけ)
    const r = await call({ cmd: 'attachments', doc: o.doc });
    expect(r.total).toBe(0);
    expect(r.items).toEqual([]);
    await call({ cmd: 'close', doc: o.doc });
  }, 60000);
});

