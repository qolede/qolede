// 【追加 0.12183】TIFF を PDF に包む前に形だけを調べる (want)。使わないなら PDF を書かず、使うなら前と同じ PDF になること
import { describe, expect, test } from 'vitest';
import { wrapTiffPage } from '../../src/tiff/tiff-pdf';
import { TiffDecoder, jxlPagePixels } from '../../src/tiff/tiff-decoder';

/** 無圧縮の RGB (w×h、1 ストリップ) */
function tiff(w: number, h: number, comp = 1): ArrayBuffer {
  const px = new Uint8Array(w * h * 3).map((_, i) => i * 7);
  const tags = [[256, 3, 1, w], [257, 3, 1, h], [258, 3, 3, 8 + 2 + 10 * 12 + 4], [259, 3, 1, comp], [262, 3, 1, 2], [273, 4, 1, 200], [274, 3, 1, 6], [277, 3, 1, 3], [278, 3, 1, h], [279, 4, 1, px.length]];
  const b = new ArrayBuffer(200 + px.length), v = new DataView(b);
  v.setUint16(0, 0x4949, true); v.setUint16(2, 42, true); v.setUint32(4, 8, true); v.setUint16(8, tags.length, true);
  tags.forEach(([t, k, n, x], i) => { const p = 10 + i * 12; v.setUint16(p, t, true); v.setUint16(p + 2, k, true); v.setUint32(p + 4, n, true); if (k === 3 && n === 1) v.setUint16(p + 8, x, true); else v.setUint32(p + 8, x, true); });
  for (let i = 0; i < 3; i++) v.setUint16(134 + i * 2, 8, true);
  new Uint8Array(b).set(px, 200);
  return b;
}
const shape = (w: NonNullable<ReturnType<typeof wrapTiffPage>>) => ({ ...w, pdf: 0 });

describe('TIFF を PDF に包む前に形だけを調べる', () => {
  const b = tiff(40, 30);
  const all = wrapTiffPage(b, 0, { orient: true })!;
  test('want が偽なら PDF を書かず、形は包んだときと同じ', () => {
    let seen: unknown = null;
    const w = wrapTiffPage(b, 0, { orient: true, want: x => { seen = shape(x); return false; } })!;
    expect(w.pdf.length).toBe(0);
    expect(shape(w)).toEqual(shape(all));
    expect(seen).toEqual(shape(all));
    expect([w.width, w.height]).toEqual([30, 40]);   // 向き 6 で縦横が入れ替わる
  });
  test('want が真なら、want の無いときとバイトまで同じ PDF', () => {
    const w = wrapTiffPage(b, 0, { orient: true, want: () => true })!;
    expect(all.pdf.length).toBeGreaterThan(3600);
    expect(Buffer.from(w.pdf).equals(Buffer.from(all.pdf))).toBe(true);
  });
  test('ページの一覧は同じ buffer なら 1 度だけ読む。別の buffer は読み直す', () => {
    expect(TiffDecoder.listPages(b)).toBe(TiffDecoder.listPages(b));
    expect(TiffDecoder.listPages(b.slice(0))).not.toBe(TiffDecoder.listPages(b));
    expect(TiffDecoder.listPages(b.slice(0))).toEqual(TiffDecoder.listPages(b));
    expect(jxlPagePixels(b, 0)).toBe(0);
    expect(jxlPagePixels(tiff(4, 3, 50002), 0)).toBe(12);
  });
  test('TIFF でないもの・短すぎるものは包まない (null)', () => {
    expect(wrapTiffPage(new ArrayBuffer(0), 0, { want: () => true })).toBe(null);
    expect(wrapTiffPage(new Uint8Array(64).buffer, 0)).toBe(null);
  });
});
