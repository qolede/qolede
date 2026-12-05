// 【追加 0.1124】TIFF の埋め込みの ICC (InterColorProfile、34675) を PDF の [/ICCBased] にして PDFium に色を変換させる。
// 見本は試験の中で作る (無圧縮の小さな TIFF と、見出しだけの ICC)。PDFium で描いた色が ICC どおりになることは画面で確かめる
// (Ghostscript の SWOP の ICC を埋めた CMYK の TIFF で、Little CMS で sRGB に直した値と 2 以内)。
import { describe, expect, test } from 'vitest';
import { iccOf, wrapTiffPage } from '../../src/tiff/tiff-pdf';
import { ICC_TAG, listPages } from '../../src/tiff/tiff-decoder';

/** 見出し 128 バイト + タグ数 0 の ICC (大きさ n、色空間 space) */
function icc(space: string, n = 132, magic = 'acsp') {
  const b = new Uint8Array(n);
  new DataView(b.buffer).setUint32(0, n);
  for (let i = 0; i < 4; i++) { b[16 + i] = space.charCodeAt(i); b[36 + i] = magic.charCodeAt(i); b[20 + i] = 'XYZ '.charCodeAt(i); }
  return b;
}
/** 無圧縮・1 ストリップの TIFF (リトルエンディアン)。spp 3 = RGB、4 = CMYK。profile があれば 34675 に入れる */
function tiff(w: number, h: number, spp: number, profile?: Uint8Array) {
  const px = new Uint8Array(w * h * spp).fill(100);
  const entries: Array<[number, number, number, number[] | Uint8Array]> = [
    [256, 3, 1, [w]], [257, 3, 1, [h]], [258, 3, spp, Array(spp).fill(8)], [259, 3, 1, [1]], [262, 3, 1, [spp === 4 ? 5 : 2]],
    [273, 4, 1, [0]], [277, 3, 1, [spp]], [278, 3, 1, [h]], [279, 4, 1, [px.length]],
  ];
  if (profile) entries.push([ICC_TAG, 7, profile.length, profile]);
  const ifdAt = 8, ifdLen = 2 + entries.length * 12 + 4;
  let extra = ifdAt + ifdLen;
  const blobs: Array<[number, Uint8Array]> = [];
  const dv = (n: number) => new DataView(new ArrayBuffer(n));
  const head = dv(8); head.setUint16(0, 0x4949); head.setUint16(2, 42, true); head.setUint32(4, ifdAt, true);
  const ifd = dv(ifdLen); ifd.setUint16(0, entries.length, true);
  const size: Record<number, number> = { 3: 2, 4: 4, 7: 1 };
  let stripAt = 0;
  entries.forEach(([tag, type, n, vals], i) => {
    const e = 2 + i * 12;
    ifd.setUint16(e, tag, true); ifd.setUint16(e + 2, type, true); ifd.setUint32(e + 4, n, true);
    const bytes = size[type] * n;
    const raw = new Uint8Array(bytes);
    const rv = new DataView(raw.buffer);
    if (vals instanceof Uint8Array) raw.set(vals);
    else vals.forEach((v, k) => type === 3 ? rv.setUint16(2 * k, v, true) : rv.setUint32(4 * k, v, true));
    if (tag === 273) { stripAt = e + 8; return; }
    if (bytes <= 4) new Uint8Array(ifd.buffer).set(raw, e + 8);
    else { ifd.setUint32(e + 8, extra, true); blobs.push([extra, raw]); extra += bytes + (bytes & 1); }
  });
  ifd.setUint32(stripAt, extra, true);
  blobs.push([extra, px]);
  const total = extra + px.length;
  const file = new Uint8Array(total);
  file.set(new Uint8Array(head.buffer), 0); file.set(new Uint8Array(ifd.buffer), ifdAt);
  for (const [at, b] of blobs) file.set(b, at);
  return file.buffer;
}
const text = (u8: Uint8Array) => Buffer.from(u8).toString('latin1');

describe('ICC の位置を覚える', () => {
  test('値は読まず [位置, バイト数] (値の数の上限より大きくても切れない)', () => {
    const p = icc('CMYK', 300000);
    const buf = tiff(4, 2, 4, p);
    const pg = listPages(buf)[0];
    expect(pg.tags[ICC_TAG][1]).toBe(300000);
    const at = pg.tags[ICC_TAG][0];
    expect(new Uint8Array(buf, at + 36, 4)).toEqual(new Uint8Array([0x61, 0x63, 0x73, 0x70]));
    expect(iccOf(new Uint8Array(buf), pg.tags, 4)!.length).toBe(300000);
  });
});

describe('PDF の色空間', () => {
  test('CMYK に CMYK の ICC があれば [/ICCBased] (/N 4、代わりは /DeviceCMYK)', () => {
    const w = wrapTiffPage(tiff(4, 2, 4, icc('CMYK')), 0)!;
    const s = text(w.pdf);
    expect(w.icc).toBe(true);
    expect(s).toMatch(/\/ColorSpace \[\/ICCBased 6 0 R\]/);
    expect(s).toMatch(/6 0 obj\n<< \/N 4 \/Alternate \/DeviceCMYK \/Length 132 >>\nstream\n/);
    expect(s).toMatch(/xref\n0 7\n/);
  });
  test('RGB に RGB の ICC があれば /N 3', () => {
    const w = wrapTiffPage(tiff(4, 2, 3, icc('RGB ')), 0)!;
    expect(text(w.pdf)).toMatch(/<< \/N 3 \/Alternate \/DeviceRGB/);
  });
  test('色空間が合わない・印が無い・ICC が無いときは今までどおり', () => {
    for (const [spp, p] of [[4, icc('RGB ')], [3, icc('CMYK')], [4, icc('CMYK', 132, 'xxxx')], [4, undefined]] as const) {
      const w = wrapTiffPage(tiff(4, 2, spp, p), 0)!;
      expect(w.icc).toBe(false);
      expect(text(w.pdf)).not.toMatch(/ICCBased/);
      expect(text(w.pdf)).toMatch(spp === 4 ? /\/ColorSpace \/DeviceCMYK/ : /\/ColorSpace \/DeviceRGB/);
    }
  });
  test('見出しの大きさが欄より大きい・ファイルの外を指す ICC は使わない', () => {
    const p = icc('CMYK', 140);
    new DataView(p.buffer).setUint32(0, 9999);
    expect(wrapTiffPage(tiff(4, 2, 4, p), 0)!.icc).toBe(false);
    const buf = tiff(4, 2, 4, icc('CMYK'));
    const pg = listPages(buf)[0];
    expect(iccOf(new Uint8Array(buf), { ...pg.tags, [ICC_TAG]: [buf.byteLength - 10, 132] }, 4)).toBeNull();
  });
});
