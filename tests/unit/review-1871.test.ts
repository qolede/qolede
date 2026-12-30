// @vitest-environment happy-dom
// 【追加 0.1871】33 回目のコード全体レビューの直し (R1 3DS の短い塊・R2 接頭辞つきの Excel・R3 Word のテキストボックスと PowerPoint の空の段落・RF1 Office の書庫を 1 回だけ開く)
import { describe, expect, test } from 'vitest';
import { read3ds } from '../../src/mesh/tds';
import { docxParagraphs, xlsxCells, xlsxSharedStrings, xlsxSheets } from '../../src/common/delivery/office-diff';
import { pptxSlideText, xmlParagraphs } from '../../src/common/delivery/fulltext';
import { docxText, officeParts, pptxText, xlsxBook } from '../../src/common/delivery/office-text';
import { ZipReader } from '../../src/common/archive/zip';

/** 3DS の塊 (id・長さ・中身) */
const chunk = (id: number, ...parts: Uint8Array[]): Uint8Array => {
  const n = 6 + parts.reduce((s, p) => s + p.length, 0);
  const out = new Uint8Array(n), dv = new DataView(out.buffer);
  dv.setUint16(0, id, true); dv.setUint32(2, n, true);
  let o = 6; for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
};
const u16 = (...v: number[]) => { const b = new Uint8Array(v.length * 2), dv = new DataView(b.buffer); v.forEach((x, i) => dv.setUint16(i * 2, x, true)); return b; };
const f32 = (...v: number[]) => { const b = new Uint8Array(v.length * 4), dv = new DataView(b.buffer); v.forEach((x, i) => dv.setFloat32(i * 4, x, true)); return b; };
const cs = (s: string, nul = true) => new Uint8Array([...s].map(c => c.charCodeAt(0)).concat(nul ? [0] : []));

/** 三角形 1 つの 3DS。matGroup は 0x4130 の中身、node は 0xb010 の中身 */
function tri3ds(matGroup: Uint8Array, node: Uint8Array): Uint8Array {
  const verts = chunk(0x4110, u16(3), f32(0, 0, 0, 1, 0, 0, 0, 1, 0));
  const faces = chunk(0x4120, u16(1), u16(0, 1, 2, 0), chunk(0x4130, matGroup));
  const obj = chunk(0x4000, cs('Box'), chunk(0x4100, verts, faces));
  const kf = chunk(0xb000, chunk(0xb002, chunk(0xb010, node)));
  return chunk(0x4d4d, chunk(0x0002, new Uint8Array([3, 0, 0, 0])), chunk(0x3d3d, obj), kf);
}

describe('R1 3DS の名前だけの材料の割り当て・節の塊で止まらない', () => {
  test('正しい形なら警告なし', async () => {
    const r = await read3ds(tri3ds(new Uint8Array([...cs('M'), ...u16(1, 0)]), new Uint8Array([...cs('Box'), ...u16(0, 0, 0xffff)])));
    expect(r.geometry.warnings.join()).not.toContain('壊れた塊');
  });
  test('0x4130 の名前が塊の終わりまで続く (面の数が無い) と、読み飛ばして警告にする', async () => {
    const r = await read3ds(tri3ds(cs('MATERIAL', false), cs('Box')));
    expect(r.geometry.warnings.join()).toContain('壊れた塊 1 個');
  });
  test('0xb010 の名前の後が短くても読める', async () => {
    await expect(read3ds(tri3ds(new Uint8Array([...cs('M'), ...u16(1, 0)]), cs('Box', false)))).resolves.toBeTruthy();
  });
});

describe('R2 接頭辞 (x:) つきの Excel の XML も読む (Open XML SDK などが書く形)', () => {
  const NS = 'xmlns:x="http://schemas.openxmlformats.org/spreadsheetml/2006/main"';
  test('共有文字列', () => {
    expect(xlsxSharedStrings(`<x:sst ${NS}><x:si><x:t>延長</x:t></x:si><x:si><x:r><x:t>側</x:t></x:r></x:si></x:sst>`)).toEqual(['延長', '側']);
  });
  test('シートの一覧と関係', () => {
    const wb = `<x:workbook ${NS} xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><x:sheets><x:sheet name="出来形" sheetId="1" r:id="rId1"/></x:sheets></x:workbook>`;
    const rels = '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="…/worksheet" Target="worksheets/sheet1.xml"/></Relationships>';
    expect(xlsxSheets(wb, rels)).toEqual([{ name: '出来形', path: 'xl/worksheets/sheet1.xml' }]);
  });
  test('セル (共有・数・その場の文字)', () => {
    const sh = `<x:worksheet ${NS}><x:sheetData><x:row r="1"><x:c r="A1" t="s"><x:v>1</x:v></x:c><x:c r="B1"><x:v>450</x:v></x:c><x:c r="C1" t="inlineStr"><x:is><x:t>m</x:t></x:is></x:c></x:row></x:sheetData></x:worksheet>`;
    expect([...xlsxCells(sh, ['延長', '側'])]).toEqual([['A1', '側'], ['B1', '450'], ['C1', 'm']]);
  });
  test('接頭辞なしは今までどおり', () => {
    expect(xlsxSharedStrings('<sst><si><t>a</t></si></sst>')).toEqual(['a']);
    expect([...xlsxCells('<sheetData><row r="1"><c r="A1"><v>2</v></c></row></sheetData>', [])]).toEqual([['A1', '2']]);
  });
});

describe('R3 Word のテキストボックス・PowerPoint の空の段落', () => {
  test('テキストボックスの後の本文を落とさない・代わりの絵 (mc:Fallback) を二重に数えない', () => {
    const box = '<w:txbxContent><w:p><w:r><w:t>箱の中</w:t></w:r></w:p></w:txbxContent>';
    const xml = '<w:body><w:p><w:r><w:t>外の</w:t></w:r><w:r><mc:AlternateContent><mc:Choice>' + box + '</mc:Choice><mc:Fallback>' + box + '</mc:Fallback></mc:AlternateContent></w:r><w:r><w:t>本文</w:t></w:r></w:p>'
      + '<w:p><w:r><w:t>次</w:t><w:tab/><w:t>段</w:t></w:r></w:p></w:body>';
    expect(docxParagraphs(xml)).toEqual(['外の本文', '箱の中', '次\t段']);
  });
  test('<a:p/> は次の段落とつながない・属性つきの <a:t> も拾う', () => {
    expect(pptxSlideText('<p:sp><a:p><a:r><a:t>一</a:t></a:r></a:p><a:p/><a:p><a:r><a:t xml:space="preserve">二</a:t></a:r></a:p></p:sp>')).toBe('一\n二');
  });
  test('閉じていない段落も終わりで閉じる', () => {
    expect(xmlParagraphs('<a:p><a:t>途中</a:t>', 'a', false)).toEqual(['途中']);
  });
});

/** 無圧縮の ZIP */
function storeZip(files: Record<string, string>): Blob {
  const crcT = new Uint32Array(256).map((_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  const crc = (b: Uint8Array) => { let c = 0xffffffff; for (const x of b) c = crcT[(c ^ x) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const enc = new TextEncoder(), loc: Uint8Array[] = [], cen: Uint8Array[] = [];
  let off = 0;
  for (const [name, text] of Object.entries(files)) {
    const nb = enc.encode(name), db = enc.encode(text), c = crc(db);
    const lh = new Uint8Array(30 + nb.length), lv = new DataView(lh.buffer);
    lv.setUint32(0, 0x04034b50, true); lv.setUint16(4, 20, true); lv.setUint16(6, 0x800, true); lv.setUint32(14, c, true); lv.setUint32(18, db.length, true); lv.setUint32(22, db.length, true); lv.setUint16(26, nb.length, true); lh.set(nb, 30);
    const ch = new Uint8Array(46 + nb.length), cv = new DataView(ch.buffer);
    cv.setUint32(0, 0x02014b50, true); cv.setUint16(4, 20, true); cv.setUint16(6, 20, true); cv.setUint16(8, 0x800, true); cv.setUint32(16, c, true); cv.setUint32(20, db.length, true); cv.setUint32(24, db.length, true); cv.setUint16(28, nb.length, true); cv.setUint32(42, off, true); ch.set(nb, 46);
    loc.push(lh, db); cen.push(ch); off += lh.length + db.length;
  }
  const cl = cen.reduce((s, b) => s + b.length, 0), eo = new Uint8Array(22), ev = new DataView(eo.buffer);
  ev.setUint32(0, 0x06054b50, true); ev.setUint16(8, cen.length, true); ev.setUint16(10, cen.length, true); ev.setUint32(12, cl, true); ev.setUint32(16, off, true);
  return new Blob([...loc, ...cen, eo] as BlobPart[]);
}

describe('RF1 Office の書庫は目録を 1 回だけ読み、本文で探す・比べ合わせが同じ読み方をする', () => {
  test('docx・xlsx・pptx', async () => {
    let lists = 0;
    const orig = ZipReader.listEntriesOfBlob;
    ZipReader.listEntriesOfBlob = (async (b: Blob) => { lists++; return orig.call(ZipReader, b); }) as typeof orig;
    try {
      const docx = await officeParts(storeZip({ 'word/document.xml': '<w:body><w:p><w:r><w:t>工事</w:t></w:r></w:p></w:body>' }), 1 << 20);
      expect(await docxText(docx.read)).toEqual(['工事']);
      const xlsx = await officeParts(storeZip({
        'xl/workbook.xml': '<workbook><sheets><sheet name="表" sheetId="1" r:id="rId1"/></sheets></workbook>',
        'xl/_rels/workbook.xml.rels': '<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>',
        'xl/sharedStrings.xml': '<sst><si><t>幅</t></si></sst>',
        'xl/worksheets/sheet1.xml': '<sheetData><row r="1"><c r="A1" t="s"><v>0</v></c></row></sheetData>',
      }), 1 << 20);
      const book = await xlsxBook(xlsx.read);
      expect(book?.map(s => [s.name, [...s.cells]])).toEqual([['表', [['A1', '幅']]]]);
      const pptx = await officeParts(storeZip({ 'ppt/slides/slide2.xml': '<a:p><a:t>二</a:t></a:p>', 'ppt/slides/slide1.xml': '<a:p><a:t>一</a:t></a:p>' }), 1 << 20);
      expect(await pptxText(pptx.read, pptx.names)).toEqual(['一', '二']);
      expect(lists).toBe(3);
      expect(await docxText(pptx.read)).toBeNull();
    } finally { ZipReader.listEntriesOfBlob = orig; }
  });
});
