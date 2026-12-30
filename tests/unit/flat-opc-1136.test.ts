// @vitest-environment happy-dom
// 【追加 0.1136】Word・PowerPoint・Excel のフラット XML (<pkg:package>) を ZIP に入れ直して開く (src/office-core/flat-opc.ts)。
// 見本はここで組み立てる (Word の「XML 文書」と同じ形)。
import { describe, expect, it } from 'vitest';
import { flatOpcKind, flatOpcKindOf, flatOpcParts, flatOpcToZip } from '../../src/office-core/ooxml/flat-opc';
import { openOfficeFile, sniffOfficeFile } from '../../src/office-core/office-open';

const PKG = 'http://schemas.microsoft.com/office/2006/xmlPackage';
const W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
const RELS = 'http://schemas.openxmlformats.org/package/2006/relationships';
const flatDoc = (progid = 'Word.Document', text = '試験の本文 &amp; 記号') =>
  '<?xml version="1.0" standalone="yes"?>\r\n<?mso-application progid="' + progid + '"?>\r\n' +
  '<pkg:package xmlns:pkg="' + PKG + '">' +
  '<pkg:part pkg:name="/_rels/.rels" pkg:contentType="application/vnd.openxmlformats-package.relationships+xml" pkg:padding="512"><pkg:xmlData>' +
  '<Relationships xmlns="' + RELS + '"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>' +
  '</pkg:xmlData></pkg:part>' +
  '<pkg:part pkg:name="/word/document.xml" pkg:contentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"><pkg:xmlData>' +
  '<w:document xmlns:w="' + W + '"><w:body><w:p><w:r><w:t>' + text + '</w:t></w:r></w:p></w:body></w:document>' +
  '</pkg:xmlData></pkg:part>' +
  '<pkg:part pkg:name="/word/media/image1.png" pkg:contentType="image/png" pkg:compression="store"><pkg:binaryData>iVBORw0K\r\nGgo=</pkg:binaryData></pkg:part>' +
  '<pkg:part pkg:name="/../evil.xml" pkg:contentType="application/xml"><pkg:xmlData><a/></pkg:xmlData></pkg:part>' +
  '</pkg:package>';
const enc = (s: string) => new TextEncoder().encode(s);
const utf16le = (s: string) => {
  const u = new Uint8Array(2 + s.length * 2);
  u[0] = 0xFF; u[1] = 0xFE;
  for (let i = 0; i < s.length; i++) { u[2 + i * 2] = s.charCodeAt(i) & 255; u[3 + i * 2] = s.charCodeAt(i) >> 8; }
  return u;
};

describe('フラット XML の Office 文書 (0.1136)', () => {
  it('progid と部品の名前で種類を見分け、ほかの XML は null', () => {
    expect(flatOpcKind(flatDoc())).toBe('docx');
    expect(flatOpcKind(flatDoc('PowerPoint.Show'))).toBe('pptx');
    expect(flatOpcKind(flatDoc('Excel.Sheet'))).toBe('xlsx');
    expect(flatOpcKind(flatDoc().replace(/<\?mso-application[^>]*>/, ''))).toBe('docx');
    expect(flatOpcKind('<?xml version="1.0"?><INDEX><X/></INDEX>')).toBeNull();
    // Excel 2003 の XML スプレッドシート (pkg:package でない) はここでは見分けない
    expect(flatOpcKind('<?mso-application progid="Excel.Sheet"?><Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet"/>')).toBeNull();
    expect(flatOpcKindOf(utf16le('﻿'.slice(1) + flatDoc()))).toBe('docx');
  });
  it('部品を取り出す (xmlData は文字のまま、binaryData は base64 を戻す、.. を含む名前は捨てる)', () => {
    const parts = flatOpcParts(flatDoc());
    expect(parts.map(p => p.name)).toEqual(['_rels/.rels', 'word/document.xml', 'word/media/image1.png']);
    const doc = new TextDecoder().decode(parts[1].data);
    expect(doc.startsWith('<?xml')).toBe(true);
    expect(doc).toContain('<w:t>試験の本文 &amp; 記号</w:t>');
    expect(Array.from(parts[2].data)).toEqual([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]);
    expect(() => flatOpcParts('<pkg:package xmlns:pkg="' + PKG + '"></pkg:package>')).toThrow();
  });
  it('ZIP に入れ直すと docx として開ける', async () => {
    const fz = flatOpcToZip(enc(flatDoc()));
    expect(fz && fz.kind).toBe('docx');
    const buf = fz!.zip.slice().buffer as ArrayBuffer;
    const sn = await sniffOfficeFile(buf);
    expect(sn.zip).toBe(true);
    expect((sn as { kind: string | null }).kind).toBe('docx');
    const doc = await openOfficeFile(new File([buf], 'a.xml'), buf);
    expect(doc.kind).toBe('word');
    expect(doc.format).toBe('docx');
    doc.destroy();
    expect(flatOpcToZip(enc('<?xml version="1.0"?><a/>'))).toBeNull();
  });
});
