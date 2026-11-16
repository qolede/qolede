// 【追加 0.843】PDF の簡易な確かめ (PdfFacts.scan)。文字を探すだけなので、手で組んだ文字列で試す
import { describe, expect, it } from 'vitest';
import { PdfFacts } from '../../src/app/15-pdf-facts';

describe('PdfFacts.scan', () => {
  it('PDF/A の申告 (属性の形)・版・フォント・外の参照を拾う', () => {
    const s = '%PDF-1.7\n<x:xmpmeta><rdf:Description pdfaid:part="2" pdfaid:conformance="b"/></x:xmpmeta>\n' +
      '1 0 obj <</Type /Font /FontFile2 5 0 R>> 2 0 obj <</S /URI /URI (https://example.jp)>>';
    const f = PdfFacts.scan(s, true);
    expect(f.version).toBe('1.7');
    expect(f.pdfa).toBe('PDF/A-2B');
    expect(f.encrypted).toBe(false);
    expect(f.fontFiles).toBe(1);
    expect(f.fonts).toBe(1);
    expect(f.external).toEqual(['URI']);
  });
  it('要素の形の申告と暗号化を拾う。無ければ空', () => {
    expect(PdfFacts.scan('%PDF-1.4\n<pdfaid:part>1</pdfaid:part><pdfaid:conformance>A</pdfaid:conformance>', true).pdfa).toBe('PDF/A-1A');
    expect(PdfFacts.scan('%PDF-1.4\ntrailer <</Encrypt 9 0 R /Root 1 0 R>>', true).encrypted).toBe(true);
    const n = PdfFacts.scan('%PDF-1.5\n3 0 obj <</Type /ObjStm>>', false);
    expect(n.pdfa).toBe('');
    expect(n.compressed).toBe(true);
    expect(PdfFacts.rows(n).find(r => r[0] === 'PDF/A の申告')?.[1]).toContain('先頭と末尾だけ');
  });
});
