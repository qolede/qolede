// @vitest-environment happy-dom
// 57 回目のコード全体レビュー 0.3621 (速さ 8/10: 画面) の試験
import { describe, it, expect } from 'vitest';
import { FormatId } from '../../src/app/delivery/format-id';

const pad = (head: number[] | string, n = 100_000) => {
  const h = typeof head === 'string' ? Array.from(head, c => c.charCodeAt(0)) : head;
  const u = new Uint8Array(n); for (let i = 0; i < n; i++) u[i] = (i * 31 + 7) & 0x7f; u.set(h); return u;
};
const le = (v: number) => [v & 255, (v >> 8) & 255, (v >> 16) & 255, (v >>> 24) & 255];
const CASES: [string, Uint8Array][] = [
  ['a.jpg', pad([0xFF, 0xD8, 0xFF, 0xE0])], ['a.png', pad('\x89PNG\r\n\x1a\n')], ['a.gif', pad('GIF89a')], ['a.tif', pad('II*\0')],
  ['a.jp2', pad([0, 0, 0, 12, ...Array.from('jP  \r\n\x87\n', c => c.charCodeAt(0))])], ['a.webp', pad('RIFF\0\0\0\0WEBP')], ['a.wav', pad('RIFF\0\0\0\0WAVE')],
  ['a.bmp', pad([0x42, 0x4D, 0, 0, 0, 0, 0, 0, 0, 0, 54, 0, 0, 0, ...le(40)])], ['a.pdf', pad('%PDF-1.7\n')], ['b.pdf', pad('junk\n%PDF-2.0\n')],
  ['a.xdw', pad([0x60, 0x81, 0x00, 0x82])], ['a.txt', pad([0xFF, 0xD8, 0xFF, 0xE0])],   // 拡張子と違う JPEG
  ['a.xml', pad('<?xml version="1.0"?><pkg:package xmlns:pkg="http://schemas.microsoft.com/office/2006/xmlPackage"><pkg:part pkg:name="/word/document.xml">')],
  ['a.p21', pad('ISO-10303-21;\nHEADER;\nFILE_SCHEMA((\'ASSOCIATIVE_DRAFT\'));')], ['a.ts', (() => { const u = pad([]); for (let o = 0; o < u.length; o += 188) u[o] = 0x47; return u; })()],
  ['a.mpg', pad([0, 0, 1, 0xBA, 0x44])], ['a.csv', pad('BM1,35.1,139.2\n')], ['a.bin', pad([])], ['tiny.jpg', new Uint8Array([0xFF, 0xD8, 0xFF])],
];
const detect = async (name: string, u: Uint8Array, headKeys?: Set<string>) => {
  const keep = FormatId.HEAD_KEYS;
  if (headKeys) (FormatId as { HEAD_KEYS: Set<string> }).HEAD_KEYS = headKeys;
  try { const f = new File([u as BlobPart], name); return await FormatId.detect({ name, file: f } as never, { light: true }); }
  finally { (FormatId as { HEAD_KEYS: Set<string> }).HEAD_KEYS = keep; }
};

describe('R1 形式の判定は頭の 4 KB を先に読む', () => {
  it('頭で決まる形式も、64 KB が要る形式も、いつも 64 KB を読んだときと同じ結果', async () => {
    for (const [name, u] of CASES) expect(await detect(name, u), name).toEqual(await detect(name, u, new Set()));
  });
  it('JPEG は 4 KB だけ、頭で決まらないものは 64 KB も読む', async () => {
    const sizes: number[] = [];
    const orig = Blob.prototype.slice;
    Blob.prototype.slice = function (this: Blob, a?: number, b?: number, t?: string) { const r = orig.call(this, a, b, t); sizes.push(r.size); return r; };
    try {
      await detect('x.jpg', CASES[0][1]);
      expect(sizes).toEqual([4096]);
      sizes.length = 0;
      await detect('x.p21', CASES[13][1]);
      expect(sizes).toEqual([4096, 65536]);
    } finally { Blob.prototype.slice = orig; }
  });
});
