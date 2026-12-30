// @vitest-environment happy-dom
// 【追加 0.1138】Word 2003 の XML 文書を docx に組み直す (src/office-core/wordml.ts)。見本はここで組み立てる。
import { describe, expect, it } from 'vitest';
import { wordMlParts, wordMlToZip } from '../../src/office-core/ooxml/wordml';
import { isWordMl2003, officeXmlKindOf } from '../../src/office-core/ooxml/flat-opc';
import { openOfficeFile } from '../../src/office-core/office-open';

const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
const DOC = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<?mso-application progid="Word.Document"?>
<w:wordDocument xmlns:w="http://schemas.microsoft.com/office/word/2003/wordml" xmlns:wx="http://schemas.microsoft.com/office/word/2003/auxHint"
 xmlns:v="urn:schemas-microsoft-com:vml" xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:aml="http://schemas.microsoft.com/aml/2001/core">
 <o:DocumentProperties><o:Title>表題 &amp; 試験</o:Title><o:Author>作成者</o:Author></o:DocumentProperties>
 <w:fonts><w:defaultFonts w:ascii="Century" w:fareast="ＭＳ 明朝" w:h-ansi="Century" w:cs="Times New Roman"/></w:fonts>
 <w:lists>
  <w:listDef w:listDefId="0"><w:lsid w:val="1A2B3C4D"/><w:plt w:val="HybridMultilevel"/>
   <w:lvl w:ilvl="0"><w:start w:val="1"/><w:nfc w:val="23"/><w:lvlText w:val="・"/><w:lvlJc w:val="left"/></w:lvl></w:listDef>
  <w:list w:ilfo="1"><w:ilst w:val="0"/></w:list>
 </w:lists>
 <w:styles><w:versionOfBuiltInStylenames w:val="7"/><w:latentStyles w:defLockedState="off"/>
  <w:style w:type="paragraph" w:default="on" w:styleId="a"><w:name w:val="Normal"/><wx:uiName wx:val="標準"/><w:rPr><w:sz w:val="21"/><w:sz-cs w:val="24"/><w:lang w:val="EN-US" w:fareast="JA"/></w:rPr></w:style>
 </w:styles>
 <w:docPr><w:footnotePr><w:footnote w:type="separator"><w:p><w:r><w:separator/></w:r></w:p></w:footnote></w:footnotePr></w:docPr>
 <w:body><wx:sect>
  <w:p><w:pPr><w:listPr><w:ilvl w:val="0"/><w:ilfo w:val="1"/><wx:t wx:val="・"/><wx:font wx:val="ＭＳ 明朝"/></w:listPr><w:spacing w:line="360" w:line-rule="auto"/></w:pPr>
   <w:r><w:rPr><w:rFonts w:ascii="Arial" w:fareast="ＭＳ ゴシック" w:h-ansi="Arial"/></w:rPr><w:t> 先頭 </w:t></w:r>
   <w:r><w:t>本文</w:t><w:footnote><w:p><w:r><w:t>脚注の文</w:t></w:r></w:p></w:footnote></w:r>
   <w:hlink w:dest="https://example.com/a?b=1&amp;c=2"><w:r><w:t>リンク</w:t></w:r></w:hlink>
   <aml:annotation aml:id="0" w:type="Word.Insertion"><aml:content><w:r><w:t>挿入</w:t></w:r></aml:content></aml:annotation>
   <aml:annotation aml:id="1" w:type="Word.Deletion"><aml:content><w:r><w:delText>削除</w:delText></w:r></aml:content></aml:annotation>
  </w:p>
  <w:tbl><w:tr><w:tc><w:tcPr><w:vmerge w:val="restart"/></w:tcPr><w:p><w:r><w:t>表</w:t></w:r></w:p></w:tc></w:tr></w:tbl>
  <w:p><w:r><w:pict><v:shape style="width:10pt;height:10pt"><v:imagedata src="wordml://03000001.png" o:title=""/></v:shape><w:binData w:name="wordml://03000001.png">${PNG}</w:binData></w:pict></w:r></w:p>
  <wx:sub-section><w:p><w:r><w:t>続き</w:t></w:r></w:p></wx:sub-section>
  <w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:hdr w:type="odd"><w:p><w:r><w:t>ヘッダーの文</w:t></w:r></w:p></w:hdr><w:ftr w:type="odd"><w:p><w:r><w:t>フッター</w:t></w:r></w:p></w:ftr></w:sectPr>
 </wx:sect></w:body>
</w:wordDocument>`;
const txt = (parts: ReturnType<typeof wordMlParts>, name: string) => new TextDecoder().decode(parts.find(p => p.name === name)!.data);

describe('Word 2003 の XML 文書 (0.1138)', () => {
  it('見分ける', () => {
    expect(isWordMl2003(DOC)).toBe(true);
    expect(officeXmlKindOf(new TextEncoder().encode(DOC))).toBe('wordml');
    expect(isWordMl2003('<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"/>')).toBe(false);
  });
  it('docx の部品に組み直す', () => {
    const parts = wordMlParts(DOC);
    const names = parts.map(p => p.name);
    for (const n of ['word/document.xml', 'word/styles.xml', 'word/numbering.xml', 'word/footnotes.xml', 'word/header1.xml', 'word/footer2.xml',
      'word/_rels/document.xml.rels', 'word/media/image1.png', 'docProps/core.xml', '_rels/.rels']) expect(names).toContain(n);
    const d = txt(parts, 'word/document.xml');
    expect(d).toContain('xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"');
    expect(d).not.toContain('2003/wordml');
    expect(d).not.toContain('wx:');
    expect(d).toContain('<w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr>');
    expect(d).toContain('w:lineRule="auto"');
    expect(d).toContain('<w:rFonts w:ascii="Arial" w:eastAsia="ＭＳ ゴシック" w:hAnsi="Arial"/>');
    expect(d).toContain('<w:t xml:space="preserve"> 先頭 </w:t>');
    expect(d).toContain('<w:footnoteReference w:id="1"/>');
    expect(d).toMatch(/<w:hyperlink r:id="(rIdL\d+)"><w:r><w:t xml:space="preserve">リンク<\/w:t><\/w:r><\/w:hyperlink>/);
    expect(d).toContain('挿入');
    expect(d).not.toContain('削除');
    expect(d).toContain('<w:vMerge w:val="restart"/>');
    expect(d).toMatch(/<v:imagedata o:title="" r:id="rIdM\d+"\/>/);
    expect(d).not.toContain('binData');
    expect(d).toMatch(/<w:sectPr><w:headerReference w:type="odd" r:id="rIdH\d+"\/><w:footerReference w:type="odd" r:id="rIdH\d+"\/><w:pgSz/);
    expect(d).toContain('続き');
    const rels = txt(parts, 'word/_rels/document.xml.rels');
    expect(rels).toContain('Target="https://example.com/a?b=1&amp;c=2" TargetMode="External"');
    expect(rels).toContain('Target="media/image1.png"');
    expect(rels).toContain('Target="footnotes.xml"');
    expect(rels).toContain('Target="header1.xml"');
    const st = txt(parts, 'word/styles.xml');
    expect(st).toContain('<w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Century" w:eastAsia="ＭＳ 明朝" w:hAnsi="Century" w:cs="Times New Roman"/>');
    expect(st).toContain('<w:szCs w:val="24"/>');
    expect(st).not.toContain('latentStyles');
    const nb = txt(parts, 'word/numbering.xml');
    expect(nb).toContain('<w:abstractNum w:abstractNumId="0"><w:nsid w:val="1A2B3C4D"/><w:multiLevelType w:val="hybridMultilevel"/>');
    expect(nb).toContain('<w:numFmt w:val="bullet"/>');
    expect(nb).toContain('<w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num>');
    const fn = txt(parts, 'word/footnotes.xml');
    expect(fn).toContain('<w:footnote w:id="1"><w:p><w:r><w:t xml:space="preserve">脚注の文</w:t></w:r></w:p></w:footnote>');
    expect(fn.match(/<w:footnote /g)!.length).toBe(3);   // 区切り 2 つと本文の 1 つ (docPr の区切りの定義は捨てる)
    expect(txt(parts, 'word/header1.xml')).toContain('ヘッダーの文');
    expect(txt(parts, 'docProps/core.xml')).toContain('<dc:title>表題 &amp; 試験</dc:title>');
    expect(Array.from(parts.find(p => p.name === 'word/media/image1.png')!.data.slice(0, 4))).toEqual([0x89, 0x50, 0x4E, 0x47]);
    // 組み直した部品は、どれも XML として読める
    for (const p of parts.filter(x => /\.(xml|rels)$/.test(x.name))) {
      const dd = new DOMParser().parseFromString(new TextDecoder().decode(p.data), 'application/xml');
      expect(dd.getElementsByTagName('parsererror').length, p.name).toBe(0);
    }
  });
  it('内蔵の読み取りで docx として開ける', async () => {
    const zip = wordMlToZip(new TextEncoder().encode(DOC));
    const buf = zip.slice().buffer as ArrayBuffer;
    const doc = await openOfficeFile(new File([buf], 'a.xml'), buf);
    expect(doc.kind).toBe('word');
    expect(doc.format).toBe('docx');
    doc.destroy();
  });
});
