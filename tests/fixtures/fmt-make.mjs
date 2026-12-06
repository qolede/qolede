// 【追加 0.575】平面直角の GML・KMZ・SAF・ラスタ付きの図面・3D 注釈付きの PDF の小さな見本を作る。
//   node tests/fixtures/fmt-make.mjs     (作り直す。中身はいつも同じになる)
// どれも試験のために書いたもので、実物の写しではない。tests/unit/fmt575.test.ts と tests/regress/fmt-smoke.mjs が読む。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildZip } from './zip-make.mjs';

const here = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fmt');
fs.mkdirSync(here, { recursive: true });
const put = (name, data) => { fs.writeFileSync(path.join(here, name), data); console.log(name, data.length, 'バイト'); };
const B = s => Buffer.from(s, 'utf8');

// GML の本体 (第 9 系の皇居のあたり: X -35000 m、Y -6000 m)
const gml = (srs) => `<?xml version="1.0" encoding="UTF-8"?>
<gml:FeatureCollection xmlns:gml="http://www.opengis.net/gml/3.2" xmlns:f="urn:fixture">
<gml:featureMember><f:P><f:name>点</f:name><f:loc><gml:Point${srs ? ` srsName="${srs}"` : ''}><gml:pos>-35000 -6000</gml:pos></gml:Point></f:loc></f:P></gml:featureMember>
<gml:featureMember><f:L><f:loc><gml:LineString${srs ? ` srsName="${srs}"` : ''}><gml:posList>-35000 -6000 -35100 -6100</gml:posList></gml:LineString></f:loc></f:L></gml:featureMember>
</gml:FeatureCollection>
`;
put('plane-epsg.gml', B(gml('EPSG:6677')));          // 系が分かる
put('CL01B3001.XML', B(gml('fguid:jgd2011.pr.9')));  // 拡張子が .xml の JPGIS の形
put('plane-nosrs.gml', B(gml('')));                  // 系を選ぶ

put('min.kmz', buildZip([
  { name: 'files/note.txt', data: B('添付') },
  { name: 'doc.kml', data: B('<kml xmlns="http://www.opengis.net/kml/2.2"><Document><Placemark><name>起点</name><Point><coordinates>139.75,35.68,0</coordinates></Point></Placemark></Document></kml>') }
]));

// SAF (附属書 属性付加機構編 3 の形)。図形 100 が画像
const saf = `<?xml version="1.0" encoding="UTF-8"?>
<SxfAttributeXML version="3.1" date="2026-11-01" sxfFile="raster.p21" application="fixture">
<AttributeSet name="フィーチャ定義属性セット" version="1.0" designedBy="SCADEC">1</AttributeSet>
<AttributeSet name="計画設計" version="2.1" designedBy="試験">2</AttributeSet>
<Figure id="100" name="図面の写し"><AttrSetRef id="1"><Attr name="画像">R0002.TIF</Attr></AttrSetRef></Figure>
<Figure id="200" name="断面"><AttrSetRef id="2"><AttrGroup name="測点情報"><Attr name="現地盤高" type="LEN" unit="m">12.5</Attr></AttrGroup></AttrSetRef></Figure>
</SxfAttributeXML>
`;
put('raster.saf', B(saf));

// ラスタ付きの図面 (フィーチャの形)。ATRU の 1 枚と ATRF の 1 枚と、線 1 本
// 存在範囲の折線は、共通属性セット編 3-4 のとおり左下から用紙の上で時計回りの 5 点
// 【変更 0.1131】属性付加機構の複合図形は作図グループ (種別 3)。0.1130 までは種別 2 (測地座標系の部分図) と書いていて、
//   0.1098 で測地の部分図の X と Y を入れ替えるようになってから、ラスタが斜めの対角で折り返した所に出ていた
const drawing = (kind) => {
  const lines = [
    `#1 = drawing_sheet_feature('sheet','3','1','0','0')`,
    `#2 = layer_feature('kabe','1')`,
    `#3 = line_feature('1','1','1','1','10.0','10.0','200.0','150.0')`,
    `#10 = polyline_feature('1','1','1','1','5','(20.0,20.0,100.0,100.0,20.0)','(20.0,80.0,80.0,20.0,20.0)')`,
    `#11 = sfig_org_feature('$$ATRU$$50$$写し$$画像$$R0001.TIF$$STR','3')`,
    `#12 = sfig_locate_feature('1','$$ATRU$$50$$写し$$画像$$R0001.TIF$$STR','0.0','0.0','0.0','1.0','1.0')`,
    `#20 = polyline_feature('1','1','1','1','5','(120.0,120.0,190.0,190.0,120.0)','(20.0,80.0,80.0,20.0,20.0)')`,
    `#21 = sfig_org_feature('$$ATRF$$100','3')`,
    `#22 = sfig_locate_feature('1','$$ATRF$$100','0.0','0.0','0.0','1.0','1.0')`
  ];
  const body = lines.map(l => `/*SXF3.1\n${l}\nSXF3.1*/`).join('\n');
  if (kind === 'p21') return `ISO-10303-21;\nHEADER;\nFILE_DESCRIPTION(('SCADEC level2 feature_mode'),'2;1');\nFILE_NAME('raster.p21','2026-11-01T00:00:00',('fixture'),('fixture'),'fixture','fixture','');\nFILE_SCHEMA(('ASSOCIATIVE_DRAUGHTING'));\nENDSEC;\nDATA;\n${body}\nENDSEC;\nEND-ISO-10303-21;\n`;
  return `ISO-10303-21;\nHEADER;\nFILE_NAME('raster.sfc');\nENDSEC;\nDATA;\n${body}\nENDSEC;\nEND-ISO-10303-21;\n`;
};
put('raster.p21', B(drawing('p21')));
// SFC の文字は Shift_JIS (附属書 SFC 編)
const sjis = s => { const m = { 写: [0x8E, 0xCA], し: [0x82, 0xB5], 画: [0x89, 0xE6], 像: [0x91, 0x9C] }; return Buffer.from([...s].flatMap(c => m[c] || [c.charCodeAt(0)])); };
put('raster.sfc', sjis(drawing('sfc')));

// 【追加 0.576】G4 の TIFF (16×16。4〜11 行目の 4〜11 列が黒い四角、WhiteIsZero)。図 raster.p21 の R0001.TIF
{
  const bits = [];
  const row = s => bits.push(...s);
  for (let y = 0; y < 16; y++) {
    if (y === 4) row('001' + '1011' + '000101' + '1');          // 水平モード: 白 4・黒 8、残りは V0
    else if (y > 4 && y < 12) row('111');                       // 上の行と同じ
    else if (y === 12) row('0001' + '1');                       // パスモードで黒を飛ばす
    else row('1');                                              // 全部白
  }
  row('000000000001000000000001');                              // EOFB
  while (bits.length % 8) bits.push('0');
  const g4 = Buffer.alloc(bits.length / 8);
  bits.forEach((b, i) => { if (b === '1') g4[i >> 3] |= 0x80 >> (i & 7); });
  const tags = [[256, 3, 16], [257, 3, 16], [258, 3, 1], [259, 3, 4], [262, 3, 0], [273, 4, 8 + 2 + 9 * 12 + 4], [277, 3, 1], [278, 3, 16], [279, 4, g4.length]];
  const ifd = Buffer.alloc(2 + tags.length * 12 + 4);
  ifd.writeUInt16LE(tags.length, 0);
  tags.forEach(([t, ty, v], i) => { const p = 2 + i * 12; ifd.writeUInt16LE(t, p); ifd.writeUInt16LE(ty, p + 2); ifd.writeUInt32LE(1, p + 4); if (ty === 3) ifd.writeUInt16LE(v, p + 8); else ifd.writeUInt32LE(v, p + 8); });
  const hd = Buffer.from([0x49, 0x49, 0x2A, 0, 8, 0, 0, 0]);
  put('R0001.TIF', Buffer.concat([hd, ifd, g4]));
}

// 【追加 0.578】図面表題を持つ図面。SFC は drawing_attribute_feature (Shift_JIS)、P21 は AP202 の形
{
  const sj = (...w) => Buffer.from(w.flatMap(v => [v >> 8, v & 255]));
  const a = s => Buffer.from(s, 'latin1');
  put('title.sfc', Buffer.concat([
    a(`ISO-10303-21;\nHEADER;\nFILE_NAME('title.sfc');\nENDSEC;\nDATA;\n/*SXF3.1\n#1 = drawing_sheet_feature('sheet','3','1','0','0')\nSXF3.1*/\n/*SXF3.1\n#2 = layer_feature('kabe','1')\nSXF3.1*/\n/*SXF3.1\n#3 = line_feature('1','1','1','1','10.0','10.0','200.0','150.0')\nSXF3.1*/\n/*SXF3.1\n#4 = drawing_attribute_feature('ROAD','`),
    sj(0x8BB4, 0x8D48, 0x8E96), a(`','TYPE-A','`), sj(0x95BD, 0x96CA, 0x907D),   // 橋工事・平面図
    a(`','3$$5','PLAN','1:500','2024','12','25','KOU','OTSU')\nSXF3.1*/\nENDSEC;\nEND-ISO-10303-21;\n`)
  ]));
  put('title.p21', B(`ISO-10303-21;\nHEADER;\nFILE_DESCRIPTION(('SCADEC level2 AP202_mode'),'2;1');\nFILE_NAME('title.p21','2026-11-01T00:00:00',(''),(''),'fixture','fixture','');\nFILE_SCHEMA(('ASSOCIATIVE_DRAUGHTING'));\nENDSEC;\nDATA;\n` + [
    `#1=DRAUGHTING_DRAWING_REVISION('01',#9,'1:500');`,
    `#2=DRAUGHTING_TITLE((#1),'JAPANESE','\\X2\\5E73976256F3\\X0\\');`,
    `#3=CONTRACT_TYPE('\\X2\\5DE54E8B\\X0\\');`,
    `#4=CONTRACT('\\X2\\6A4B5DE54E8B\\X0\\','\\X2\\90538DEF\\X0\\',#3);`,
    `#5=CALENDAR_DATE(2024,25,12);`,
    `#6=ORGANIZATION_ROLE('creator');`,
    `#7=ORGANIZATION($,'\\X2\\7532793E\\X0\\','');`,
    `#8=DRAUGHTING_ORGANIZATION_ASSIGNMENT(#7,#6,(#1));`,
    `#10=ORGANIZATION_ROLE('owner');`,
    `#11=ORGANIZATION($,'\\X2\\4E594E8B52D96240\\X0\\','');`,
    `#12=DRAUGHTING_ORGANIZATION_ASSIGNMENT(#11,#10,(#1));`
  ].join('\n') + `\nENDSEC;\nEND-ISO-10303-21;\n`));
}

// 【追加 0.579】小さな 2 値のラスタだけの図面。16 画素を 160 mm に大きく拡大して描く
put('crisp.p21', B(drawing('p21').split('\n').filter(l => !/^(#3 |#2\d )/.test(l)).join('\n').replace(/\/\*SXF3\.1\nSXF3\.1\*\/\n/g, '').replace(/\(20\.0,20\.0,100\.0,100\.0,20\.0\)/, '(10.0,10.0,170.0,170.0,10.0)').replace(/\(20\.0,80\.0,80\.0,20\.0,20\.0\)/, '(10.0,170.0,170.0,10.0,10.0)')));

// 3D 注釈付きの PDF (1 ページ。注釈の中身のデータは空)
const pdf = (annot) => {
  const objs = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200]' + (annot ? ' /Annots [4 0 R]' : '') + ' >>'
  ];
  if (annot) objs.push('<< /Type /Annot /Subtype /3D /Rect [10 10 190 190] /3DD 5 0 R >>', '<< /Type /3D /Subtype /U3D /Length 0 >>\nstream\n\nendstream');
  let s = '%PDF-1.7\n';
  const off = [];
  objs.forEach((o, i) => { off.push(s.length); s += `${i + 1} 0 obj\n${o}\nendobj\n`; });
  const x = s.length;
  s += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n` + off.map(v => String(v).padStart(10, '0') + ' 00000 n \n').join('');
  s += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${x}\n%%EOF\n`;
  return Buffer.from(s, 'latin1');
};
put('model3d.pdf', pdf(true));
put('plain.pdf', pdf(false));
