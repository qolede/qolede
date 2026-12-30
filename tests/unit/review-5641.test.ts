// @vitest-environment happy-dom
// 【追加 0.5641】速さのレビュー 14 巡目の 2 回目 (128 回目)
//   R1 本文の大きな docx の縮小画像を表示用ライブラリに渡さない (表示と同じく内蔵の読み取り。8 MB を超えればアイコン)
import { describe, expect, test } from 'vitest';
import { OfficeThumb } from '../../src/app/shell/thumbnails';
import { OfficeCore } from '../../src/office-core/office-open';
import { storedZip } from '../../src/office-core/ooxml/flat-opc';
import { DOCX_THUMB_LIB_MAIN_BYTES, OFFICE_THUMB_XML_BYTES } from '../../src/common/limits';

const enc = (s: string) => new TextEncoder().encode(s);
function docx(bodyBytes: number) {
  const para = '<w:p><w:r><w:t>本工事は道路改良工事である。</w:t></w:r></w:p>';
  const n = Math.ceil(bodyBytes / enc(para).length);
  const doc = '<?xml version="1.0" encoding="UTF-8"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>' + para.repeat(n) + '</w:body></w:document>';
  return storedZip([
    { name: '[Content_Types].xml', data: enc('<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>') },
    { name: '_rels/.rels', data: enc('<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>') },
    { name: 'word/document.xml', data: enc(doc) },
  ]);
}

describe('R1 本文の大きな docx の縮小画像', () => {
  test('本文の大きさで分ける (128 KB 以下はライブラリ、128 KB〜8 MB は内蔵の読み取り、8 MB 超はアイコン)', () => {
    expect(OfficeThumb.libTooBig({ kind: 'docx', mainSize: DOCX_THUMB_LIB_MAIN_BYTES })).toBe(false);
    expect(OfficeThumb.libTooBig({ kind: 'docx', mainSize: DOCX_THUMB_LIB_MAIN_BYTES + 1 })).toBe(true);
    expect(OfficeThumb.bigDocx({ kind: 'docx', mainSize: OFFICE_THUMB_XML_BYTES })).toBe(false);
    expect(OfficeThumb.bigDocx({ kind: 'docx', mainSize: OFFICE_THUMB_XML_BYTES + 1 })).toBe(true);
  });
  test('docx でなければ (xlsx・pptx・odt・分からない) 当てはめない', () => {
    for (const kind of ['xlsx', 'pptx', 'odt', null]) {
      expect(OfficeThumb.libTooBig({ kind, mainSize: 50e6 })).toBe(false);
      expect(OfficeThumb.bigDocx({ kind, mainSize: 50e6 })).toBe(false);
    }
    expect(OfficeThumb.libTooBig(null)).toBe(false);
  });
  test('sniff の mainSize (document.xml を展開した大きさ) で見分けられる', async () => {
    const small = await OfficeCore.sniff(docx(100_000).slice().buffer);
    const big = await OfficeCore.sniff(docx(DOCX_THUMB_LIB_MAIN_BYTES + 100_000).slice().buffer);
    expect(small.kind).toBe('docx');
    expect(OfficeThumb.libTooBig(small)).toBe(false);
    expect(big.kind).toBe('docx');
    expect(OfficeThumb.libTooBig(big)).toBe(true);
    expect(OfficeThumb.bigDocx(big)).toBe(false);
  });
});
