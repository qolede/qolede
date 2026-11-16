// 【追加 0.448】リポジトリの中に置く、試験用の小さな見本を作る (tests/fixtures/)。
//   node tests/fixtures/make.mjs     (作り直す。中身はいつも同じになる)
// どれもこの試験のために書いたもので、外の見本 (電子成果品CADsample・一太郎の sample など) は使っていない。
// tests/unit/fixtures.test.ts が読む。見本が無ければ試験は失敗にする (外の見本のように飛ばさない)。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { crc32, deflateRawSync } from 'node:zlib';

const here = path.dirname(fileURLToPath(import.meta.url));
const put = (name, data) => { fs.writeFileSync(path.join(here, name), data); console.log(name, data.length, 'バイト'); };
const enc = (s) => Buffer.from(s.replace(/\r?\n/g, '\r\n'), 'utf8');

// ZIP (名前は UTF-8、日時は 0 にして、いつも同じ中身にする)
function makeZip(files) {
  const locals = [], centrals = [];
  let off = 0;
  for (const [name, text] of files) {
    const nm = Buffer.from(name, 'utf8'), data = Buffer.from(text, 'utf8'), body = deflateRawSync(data);
    const lh = Buffer.alloc(30); lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(20, 4); lh.writeUInt16LE(0x800, 6); lh.writeUInt16LE(8, 8);
    lh.writeUInt32LE(crc32(data), 14);   // 【追加 0.819】本当の CRC-32 を書く (0.818 までは 0 のまま)
    lh.writeUInt32LE(body.length, 18); lh.writeUInt32LE(data.length, 22); lh.writeUInt16LE(nm.length, 26);
    const ch = Buffer.alloc(46); ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt16LE(20, 4); ch.writeUInt16LE(20, 6); ch.writeUInt16LE(0x800, 8); ch.writeUInt16LE(8, 10);
    ch.writeUInt32LE(crc32(data), 16);   // 【追加 0.819】
    ch.writeUInt32LE(body.length, 20); ch.writeUInt32LE(data.length, 24); ch.writeUInt16LE(nm.length, 28); ch.writeUInt32LE(off, 42);
    locals.push(lh, nm, body); centrals.push(ch, nm); off += 30 + nm.length + body.length;
  }
  const cd = Buffer.concat(centrals), eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0); eocd.writeUInt16LE(files.length, 8); eocd.writeUInt16LE(files.length, 10); eocd.writeUInt32LE(cd.length, 12); eocd.writeUInt32LE(off, 16);
  return Buffer.concat([...locals, cd, eocd]);
}

// DXF (R12 の形): 線 2・円 1・円弧 1・文字 1。レイヤは 0 と 壁
const dxf = [
  '0', 'SECTION', '2', 'HEADER', '9', '$ACADVER', '1', 'AC1009', '0', 'ENDSEC',
  '0', 'SECTION', '2', 'TABLES', '0', 'TABLE', '2', 'LAYER', '70', '2',
  '0', 'LAYER', '2', '0', '70', '0', '62', '7', '6', 'CONTINUOUS',
  '0', 'LAYER', '2', 'WALL', '70', '0', '62', '1', '6', 'CONTINUOUS',
  '0', 'ENDTAB', '0', 'ENDSEC',
  '0', 'SECTION', '2', 'ENTITIES',
  '0', 'LINE', '8', 'WALL', '10', '0', '20', '0', '30', '0', '11', '100', '21', '0', '31', '0',
  '0', 'LINE', '8', 'WALL', '10', '100', '20', '0', '30', '0', '11', '100', '21', '50', '31', '0',
  '0', 'CIRCLE', '8', '0', '10', '50', '20', '25', '30', '0', '40', '10',
  '0', 'ARC', '8', '0', '10', '0', '20', '50', '30', '0', '40', '20', '50', '0', '51', '90',
  '0', 'TEXT', '8', '0', '10', '10', '20', '60', '30', '0', '40', '5', '1', 'PLAN-1',
  '0', 'ENDSEC', '0', 'EOF', ''].join('\n');
put('min.dxf', enc(dxf));

// SXF (SFC、フィーチャモード): 用紙 1・レイヤ 2・線 3
const sfc = `ISO-10303-21;
HEADER;
FILE_DESCRIPTION(('SCADEC level2 feature_mode'),
        '2;1');
FILE_NAME('min.sfc',
        '2026-10-24T0:0:0',
        (''),
        (''),
        'SCADEC_API_Ver3.30',
        'qolede tests',
        '');
FILE_SCHEMA(('ASSOCIATIVE_DRAUGHTING'));
ENDSEC;
DATA;

/*SXF
#10 = pre_defined_colour_feature(\\'black\\')
SXF*/

/*SXF
#20 = width_feature('0.250000')
SXF*/

/*SXF
#30 = layer_feature(\\'kabe\\','1')
SXF*/

/*SXF
#40 = layer_feature(\\'hojo\\','1')
SXF*/

/*SXF
#50 = drawing_sheet_feature(\\'sheet\\','3','1','420','297')
SXF*/

/*SXF
#60 = line_feature('1','1','1','1','0.000000','0.000000','100.000000','0.000000')
SXF*/

/*SXF
#70 = line_feature('1','1','1','1','100.000000','0.000000','100.000000','50.000000')
SXF*/

/*SXF
#80 = line_feature('2','1','1','1','0.000000','0.000000','0.000000','50.000000')
SXF*/
ENDSEC;
END-ISO-10303-21;
`;
put('min.sfc', enc(sfc));
put('min.sfz', makeZip([['min.sfc', sfc.replace(/\r?\n/g, '\r\n')]]));

// RTF: 日本語 (Shift_JIS の \\'xx)・太字・2 つの段落
const rtf = '{\\rtf1\\ansi\\ansicpg932\\deff0{\\fonttbl{\\f0\\fcharset128 MS Mincho;}}\n' +
  '\\pard\\f0\\fs21 \\b \\\'93\\\'64\\\'8e\\\'71\\b0  seika\\par\n' +   // 「電子」(Shift_JIS 0x93 0x64 0x8E 0x71)
  '\\pard second line\\par\n}';
put('min.rtf', Buffer.from(rtf, 'latin1'));

// docx・xlsx: 最小の部品だけ
const CT = (main) => `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
  `<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>${main}</Types>`;
const RELS = (target) => `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
  `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="${target}"/></Relationships>`;
put('min.docx', makeZip([
  ['[Content_Types].xml', CT('<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>')],
  ['_rels/.rels', RELS('word/document.xml')],
  ['word/document.xml', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">' +
    '<w:body><w:p><w:r><w:t>電子成果品</w:t></w:r></w:p></w:body></w:document>'],
]));
put('min.xlsx', makeZip([
  ['[Content_Types].xml', CT('<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>')],
  ['_rels/.rels', RELS('xl/workbook.xml')],
  ['xl/workbook.xml', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" ' +
    'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="写真" sheetId="1" r:id="rId1"/>' +
    '<sheet name="隠し" sheetId="2" state="hidden" r:id="rId2"/></sheets></workbook>'],
]));

// 【追加 0.557】打合せ簿の管理ファイル: 1 つの記録にオリジナルファイルが 2 つ (2 つ目は日本語名が空。〇〇BP成果品の形)
put('MEET.XML', Buffer.from(`<?xml version="1.0" encoding="UTF-8"?>
<meetdata DTD_version="04">
<打合せ簿情報>
<シリアル番号>1</シリアル番号><打合せ簿種類>提出</打合せ簿種類><打合せ簿名称>休工届の提出</打合せ簿名称>
<オリジナルファイル情報><打合せ簿オリジナルファイル名>M0001_01.PDF</打合せ簿オリジナルファイル名><打合せ簿オリジナルファイル日本語名>休工届の提出</打合せ簿オリジナルファイル日本語名><オリジナルファイル内容>鏡</オリジナルファイル内容></オリジナルファイル情報>
<オリジナルファイル情報><打合せ簿オリジナルファイル名>M0001_02.PDF</打合せ簿オリジナルファイル名><打合せ簿オリジナルファイル日本語名></打合せ簿オリジナルファイル日本語名><オリジナルファイル内容>休工の届出書</オリジナルファイル内容></オリジナルファイル情報>
</打合せ簿情報>
</meetdata>
`));

// 写真管理ファイル (PHOTO.XML の形を小さくしたもの): 写真 2 枚
put('PHOTO.XML', Buffer.from(`<?xml version="1.0" encoding="UTF-8"?>
<photodata DTD_version="05">
<写真情報>
<写真ファイル情報><シリアル番号>1</シリアル番号><写真ファイル名>P0000001.JPG</写真ファイル名><写真ファイル日本語名></写真ファイル日本語名></写真ファイル情報>
<撮影工種区分><写真-大分類>工事</写真-大分類><写真区分>施工状況写真</写真区分><工種>土工</工種></撮影工種区分>
<付加情報><参考図ファイル名>D0000001.JPG</参考図ファイル名></付加情報>
</写真情報>
<写真情報>
<写真ファイル情報><シリアル番号>2</シリアル番号><写真ファイル名>P0000002.JPG</写真ファイル名></写真ファイル情報>
<撮影工種区分><写真-大分類>工事</写真-大分類><写真区分>出来形管理写真</写真区分></撮影工種区分>
</写真情報>
</photodata>
`, 'utf8'));
