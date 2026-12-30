// 0.3951 (誤り・安定 10): 埋め込んだフォントと埋め込んでいないフォントが混ざった PDF を簡易整合確認で見逃していた
import { describe, it, expect } from 'vitest';
import { scanPdfFacts } from '../../src/app/formats/pdf/pdf-facts-scan';
import { pdfFindings } from '../../src/common/delivery/spec-check';

const pdf = (...objs: string[]) => '%PDF-1.4\n' + objs.map((o, i) => (i + 1) + ' 0 obj\n' + o + '\nendobj\n').join('') + 'trailer\n<< /Root 1 0 R >>\n%%EOF';
const ttf = '<< /Type /Font /Subtype /TrueType /BaseFont /AAAAAA+DejaVuSans /FontDescriptor 2 0 R >>';
const ttfDesc = '<< /Type /FontDescriptor /FontName /AAAAAA+DejaVuSans /FontFile2 9 0 R >>';
const helv = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>';
const cid = ['<< /Type /Font /Subtype /Type0 /BaseFont /MS-Mincho /Encoding /UniJIS-UCS2-H /DescendantFonts [6 0 R] >>',
  '<< /Type /Font /Subtype /CIDFontType2 /BaseFont /MS-Mincho /FontDescriptor 7 0 R >>',
  '<< /Type /FontDescriptor /FontName /MS-Mincho /Flags 4 >>'];
const findings = (s: string) => {
  const f = scanPdfFacts(s, true);
  return { missing: f.fontsMissing, msgs: pdfFindings([{ path: 'A.PDF', encrypted: false, fonts: f.fonts, fontFiles: f.fontFiles, fontsMissing: f.fontsMissing, outlines: false, compressed: f.compressed }]).map(x => x.msg) };
};

describe('埋め込まれていないフォントの数', () => {
  it('埋め込んだ TrueType と、名前だけの Helvetica・埋め込んでいない明朝 (Type0) が混ざったもの', () => {
    // 1・2 = 埋め込み済み、3 = Helvetica、4〜6 = 明朝 (Type0・CID フォント・記述子)
    expect(findings(pdf(ttf, ttfDesc, helv, ...cid))).toEqual({ missing: 2, msgs: ['PDF のフォントが埋め込まれていません (2 個。ほかは埋め込み済み)'] });
  });
  it('どれも埋め込んでいなければ今までどおり。数は Type0 と中の CID フォントを 1 つと数える', () => {
    expect(findings(pdf(helv, ...cid))).toEqual({ missing: 2, msgs: ['PDF のフォントが埋め込まれていません (2 個)'] });
  });
  it('全部埋め込み済みなら言わない', () => {
    expect(findings(pdf(ttf, ttfDesc))).toEqual({ missing: 0, msgs: [] });
  });
  it('Type3 (字の形を中に持つ) と、その記述子 (LibreOffice が絵文字に付ける) は数えない', () => {
    const t3 = '<< /Type /Font /Subtype /Type3 /FontDescriptor 4 0 R /CharProcs 5 0 R >>';
    const t3desc = '<< /Type /FontDescriptor /FontName /EAAAAA+NotoColorEmoji /Flags 5 >>';
    expect(findings(pdf(ttf, ttfDesc, t3, t3desc))).toEqual({ missing: 0, msgs: [] });
  });
  it('圧縮された部分 (オブジェクトストリーム) がある PDF は、見えない所があるので言わない (今までどおり)', () => {
    const f = scanPdfFacts(pdf(ttf, ttfDesc, helv, '<< /Type /ObjStm /N 3 /First 20 >>'), true);
    expect(f.fontsMissing).toBe(1);
    expect(pdfFindings([{ path: 'A.PDF', encrypted: false, fonts: f.fonts, fontFiles: f.fontFiles, fontsMissing: f.fontsMissing, outlines: false, compressed: f.compressed }])).toEqual([]);
  });
});
