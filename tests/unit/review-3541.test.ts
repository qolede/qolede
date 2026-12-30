// 【追加 0.3541】0.418 の全体レビューの P4 の残り (reports/コードレビュー_全体_0418_P4の今_Claude.md) の直しの試験。
import { describe, expect, test } from 'vitest';
import { NumFmt } from '../../src/office-core/common/numfmt';
import { listPages } from '../../src/tiff/tiff-decoder';
import { withHuffman } from '../../src/app/formats/media/avi';
// @ts-ignore 組み立ての道具 (.mjs)
import { scriptCloseProblems } from '../../tools/script-close.mjs';

describe('S1 出すときの検査', () => {
  test('JS の文字列の中の「</script」でスクリプトが途中で閉じているのを見つける', () => {
    expect(scriptCloseProblems('<html><script>var s="</SCRIPT>"; foo();</script>\n<p>x</p></html>').length).toBe(1);
    expect(scriptCloseProblems('<html><script>var s="<\\/script>";</script>\n<p>x</p><script src="a.js"></script></html>')).toEqual([]);
    // スクリプトの外の注釈の中の <script は見ない
    expect(scriptCloseProblems('<!-- <script>x</script> y --><script>1</script>')).toEqual([]);
  });
});

describe('O8 1904 年基準の日付の上限', () => {
  test('1904 年基準では 2957003 (9999/12/31) を超えると #### にする', () => {
    expect(NumFmt.format(2957003, 'yyyy/m/d', { date1904: true }).text).toBe('9999/12/31');
    expect(NumFmt.format(2958000, 'yyyy/m/d', { date1904: true }).text).toMatch(/^#+$/);
    expect(NumFmt.format(2958000, 'yyyy/m/d').text).not.toMatch(/^#+$/);   // 1900 年基準は今までどおり
  });
});

describe('T5 TIFF の縮小版だけのとき', () => {
  // IFD を 2 つ: 1 つ目は 0×0、2 つ目は 2×2 (どちらも NewSubfileType = 1 の縮小版)
  const tiff = () => {
    const ifd = (n: number, w: number, h: number, next: number) => {
      const b = new Uint8Array(2 + n * 12 + 4);
      const dv = new DataView(b.buffer);
      dv.setUint16(0, n, true);
      const ent = (i: number, tag: number, v: number) => { const o = 2 + i * 12; dv.setUint16(o, tag, true); dv.setUint16(o + 2, 4, true); dv.setUint32(o + 4, 1, true); dv.setUint32(o + 8, v, true); };
      ent(0, 254, 1); ent(1, 256, w); ent(2, 257, h);
      dv.setUint32(2 + n * 12, next, true);
      return b;
    };
    const head = new Uint8Array([0x49, 0x49, 42, 0, 8, 0, 0, 0]);
    const a = ifd(3, 0, 0, 8 + 42), b = ifd(3, 2, 2, 0);
    const out = new Uint8Array(head.length + a.length + b.length);
    out.set(head); out.set(a, 8); out.set(b, 8 + a.length);
    return out.buffer;
  };
  test('寸法 0 の IFD は除き、正しい縮小版を返す', () => {
    const pages = listPages(tiff()) as { width: number; height: number }[];
    expect(pages.map(p => [p.width, p.height])).toEqual([[2, 2]]);
  });
});

describe('U8 JPEG の埋め草の FF', () => {
  test('区画の前の埋め草 (FF FF) を飛ばして、ハフマン表を入れる場所を見つける', () => {
    const j = new Uint8Array([0xFF, 0xD8, 0xFF, 0xFF, 0xE0, 0x00, 0x04, 0x00, 0x00, 0xFF, 0xDA, 0x00, 0x02]);
    const out = withHuffman(j);
    expect(out.length).toBeGreaterThan(j.length);   // 表を足した (0.3540 までは埋め草で外れ、足さなかった)
  });
});
