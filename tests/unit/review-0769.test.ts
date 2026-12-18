// @vitest-environment happy-dom
// 【追加 0.769】未対策事項統合 (reports/コードレビュー結果_未対策事項統合_20261115.md) から採った指摘の直しを確かめる
import { describe, expect, test } from 'vitest';
import { NumFmt } from '../../src/office-core/numfmt';
import { odfDateSerial, odfFormulaText } from './ref/ods-ts';   // 【変更 0.9102】ods.ts から rust/kernels に移した (凍結した TS と突き合わせる: wasm-kernels-9102)
import { odfFormatCode } from './ods-fmt-live';
import { flatOdfKind } from '../../src/office-core/odt';
import { oemText } from '../../src/office-core/rtf';
import { parseDelimited } from '../../src/office-core/office-open';
import { countLines } from '../../src/app/formats/text/text-view';
import { dataValueText } from '../../src/app/formats/data/data-show';
import { DataRead } from '../../src/app/formats/data/data-read';
import { PointRead, PointSet, splitQuoted } from '../../src/app/formats/points/point-read';
import { pointUnit, wktRootEpsg } from '../../src/app/formats/points/point-view';
import { readStepHead } from '../../src/app/formats/step/step-read';
import { IfcModel, IfcScanner } from '../../src/app/formats/ifc/ifc-read';

const fmt = (v: number, code: string) => NumFmt.format(v, code).text;
const NS = 'xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:style="urn:oasis:names:tc:opendocument:xmlns:style:1.0" ' +
  'xmlns:number="urn:oasis:names:tc:opendocument:xmlns:datastyle:1.0"';
const styles = (xml: string) => {
  const doc = new DOMParser().parseFromString('<r ' + NS + '>' + xml + '</r>', 'application/xml');
  const map = new Map<string, Element>();
  for (const e of Array.from(doc.documentElement.children)) {
    const n = Array.from(e.attributes).find(a => /name$/.test(a.name))?.value;
    if (n) map.set(n, e);
  }
  return map;
};
const pts = (ps: PointSet | null) => {
  const out: number[][] = [];
  if (!ps) return out;
  for (let i = 0; i < ps.n; i++) out.push([0, 1, 2].map(k => Math.round((ps.org[k] + ps.pos[i * 3 + k]) * 1000) / 1000));
  return out;
};

describe('分数の書式', () => {
  test('0 を含む固定の分母 (?/10・?/100) は 10・100 で読む', () => {
    expect(fmt(0.5, '?/10')).toBe('5/10');
    expect(fmt(1.25, '# ?/100')).toBe('1 25/100');
    expect(fmt(0.5, '?/16')).toBe('8/16');
  });
  test('前後の文字 (単位) を残す', () => {
    expect(fmt(1.5, '"約"# ?/2" mm"')).toBe('約1 1/2 mm');
    expect(fmt(2, '# ?/4" in"')).toBe('2     in');   // 【変更 0.1391】分数が 0 のときは分数の幅の空白 (Excel と同じ)
  });
});

describe('FODS の表示形式', () => {
  const code = (xml: string) => odfFormatCode('S', styles(xml));
  test('100 などの表示用の除数は書式にできないので null (書かれた表示の文字)', () => {
    expect(code('<number:number-style style:name="S"><number:number number:decimal-places="0" number:display-factor="100"/></number:number-style>')).toBeNull();
    expect(code('<number:number-style style:name="S"><number:number number:decimal-places="0" number:display-factor="1000"/></number:number-style>')).toBe('0,');
  });
  test('数字の間に置く文字は位置どおり', () => {
    const c = code('<number:number-style style:name="S"><number:number number:min-integer-digits="4"><number:embedded-text number:position="3">-</number:embedded-text></number:number></number:number-style>');
    expect(c).toBe('0"-"000');
    expect(fmt(1234, c!)).toBe('1-234');
  });
  test('時の無い経過時間の分は積む。分だけの書式は null', () => {
    const over = code('<number:time-style style:name="S" number:truncate-on-overflow="false"><number:minutes number:style="long"/><number:text>:</number:text><number:seconds number:style="long"/></number:time-style>');
    expect(over).toBe('[mm]":"ss');
    expect(fmt(90 / 1440, over!)).toBe('90:00');
    expect(code('<number:time-style style:name="S"><number:minutes/></number:time-style>')).toBeNull();
  });
  test('指数の間隔と符号', () => {
    const c = code('<number:number-style style:name="S"><number:scientific-number number:decimal-places="1" number:min-exponent-digits="1" number:exponent-interval="3" number:forced-exponent-sign="false"/></number:number-style>');
    expect(c).toBe('##0.0E-0');
    expect(fmt(12345, c!)).toBe('12.3E3');
  });
  test('分母の上限は 9・99… なら桁数、ほかは null', () => {
    expect(code('<number:number-style style:name="S"><number:fraction number:max-denominator-value="99"/></number:number-style>')).toBe('?/??');
    expect(code('<number:number-style style:name="S"><number:fraction number:max-denominator-value="4"/></number:number-style>')).toBeNull();
  });
  test('「0 より大きい」の条件と、符号の無い元の書式は null。「0 以上」で - を持つものは区画', () => {
    const pos = '<number:number-style style:name="P"><number:number/><number:text> 正</number:text></number:number-style>';
    expect(odfFormatCode('S', styles(pos + '<number:number-style style:name="S"><number:number/><number:text> 非正</number:text><style:map style:condition="value()&gt;0" style:apply-style-name="P"/></number:number-style>'))).toBeNull();
    expect(odfFormatCode('S', styles(pos + '<number:number-style style:name="S"><number:text>-</number:text><number:number/><style:map style:condition="value()&gt;=0" style:apply-style-name="P"/></number:number-style>'))).toBe('0" 正";"-"0');
  });
  test('西暦 0〜99 年は 1900 年代にしない', () => {
    expect(odfDateSerial('0099-01-01')).toBeLessThan(0);
    expect(odfDateSerial('1999-01-01')).toBe(36161);
  });
  test('数式の文字列定数は書き換えない', () => {
    expect(odfFormulaText('of:=IF([.A1]="[x];y";1;2)')).toBe('=IF(A1="[x];y",1,2)');
  });
  test('fodt の種類は接頭辞・引用符によらず読む', () => {
    expect(flatOdfKind("<o:document xmlns:o='urn:oasis:names:tc:opendocument:xmlns:office:1.0' o:mimetype = 'application/vnd.oasis.opendocument.text'>")).toBe('odt');
    expect(flatOdfKind('<office:document office:mimetype="application/vnd.oasis.opendocument.spreadsheet">')).toBe('ods');
  });
});

describe('文字・表', () => {
  test('RTF の 437・850 は DOS の符号で読む', () => {
    expect(oemText('cp437', [0x82, 0xC4])).toBe('é─');
    expect(oemText('cp850', [0x9B, 0xB5])).toBe('øÁ');
  });
  test('CSV の閉じていない引用符の行を返す', () => {
    expect(parseDelimited('a,b\n"x,y\nz', ',', 100).unclosed).toBe(2);
    expect(parseDelimited('a,"b"\n', ',', 100).unclosed).toBeUndefined();
  });
  test('行の数は CR・LF・CRLF を数える', () => {
    expect(countLines('a\rb\rc')).toBe(3);
    expect(countLines('a\r\nb\r\n')).toBe(2);
    expect(countLines('a\nb\rc\r\nd')).toBe(4);
    expect(countLines('')).toBe(0);
  });
  test('値のコピー: 無限大・NaN は YAML の書き方、循環は null', () => {
    expect(dataValueText(Infinity)).toBe('.inf');
    expect(dataValueText({ a: -Infinity, b: [NaN, 1] })).toBe('{\n  "a": -.inf,\n  "b": [\n    .nan,\n    1\n  ]\n}');
    const o: Record<string, unknown> = {};
    o.self = o;
    expect(dataValueText(o)).toBeNull();
  });
  test('深い JSON の字下げは増え方に上限', () => {
    const deep = '['.repeat(5000) + ']'.repeat(5000);
    expect(DataRead.reindentJson(deep)).toBeNull();
    expect(DataRead.reindentJson('{"a":[1,2]}')).toBe('{\n  "a": [\n    1,\n    2\n  ]\n}');
  });
});

describe('点群', () => {
  test('引用符の中のコンマで列を分けない', async () => {
    expect(splitQuoted('"Bench, North",7,100', ',')).toEqual(['Bench, North', '7', '100']);
    const ps = await PointRead.read(new File(['label,id,x,y,z\n"Bench, North",7,100,200,300\nB,8,1,2,3\n'], 'a.csv'), { cap: 100 });
    expect(pts(ps)).toEqual([[100, 200, 300], [1, 2, 3]]);
  });
  test('tsv も点群として読む', async () => {
    const ps = await PointRead.read(new File(['1\t2\t3\n4\t5\t6\n'], 'a.tsv'), { cap: 100 });
    expect(pts(ps)).toEqual([[1, 2, 3], [4, 5, 6]]);
  });
  test('0〜1 の小数の色は 255 倍', async () => {
    const ps = await PointRead.read(new File(['x y z r g b\n1 2 3 0.5 1 0\n'], 'a.txt'), { cap: 100 });
    expect(ps && ps.col && Array.from(ps.col)).toEqual([128, 255, 0]);
  });
  test('PCD のバイナリの先頭が 0A でも座標を読む', async () => {
    const head = 'VERSION 0.7\nFIELDS x y z\nSIZE 4 4 4\nTYPE F F F\nCOUNT 1 1 1\nWIDTH 1\nHEIGHT 1\nPOINTS 1\nDATA binary\n';
    const body = new Float32Array([1.0000001, 2, 3]);
    const u8 = new Uint8Array(body.buffer);
    u8[0] = 0x0A;   // 先頭のバイトを 0A にする
    const want = new DataView(u8.buffer).getFloat32(0, true);
    const ps = await PointRead.read(new File([head, u8], 'a.pcd'), { cap: 100 });
    expect(pts(ps)[0][1]).toBe(2);
    expect(pts(ps)[0][0]).toBeCloseTo(want, 2);
  });
  test('PTX の途中で終わると知らせる', async () => {
    const hdr = '2\n1\n0 0 0\n1 0 0\n0 1 0\n0 0 1\n1 0 0 0\n0 1 0 0\n0 0 1 0\n0 0 0 1\n';
    const ps = await PointRead.read(new File([hdr + '1 2 3 0.5\n'], 'a.ptx'), { cap: 100 });
    expect(ps && ps.notes.join()).toMatch(/1 行足りない/);
  });
  test('バイナリ PLY の欠けは知らせる', async () => {
    const head = 'ply\nformat binary_little_endian 1.0\nelement vertex 3\nproperty float x\nproperty float y\nproperty float z\nend_header\n';
    const ps = await PointRead.read(new File([head, new Float32Array([1, 2, 3, 4, 5, 6]).buffer], 'a.ply'), { cap: 100 });
    expect(pts(ps)).toEqual([[1, 2, 3], [4, 5, 6]]);
    expect(ps && ps.notes.join()).toMatch(/2 点分しかありません/);
  });
  test('WKT の一番外の EPSG と単位', () => {
    const wkt = 'PROJCS["JGD2011 / Japan Plane Rectangular CS IX",GEOGCS["JGD2011",DATUM["Japanese_Geodetic_Datum_2011",SPHEROID["GRS 1980",6378137,298.257222101,AUTHORITY["EPSG","7019"]],AUTHORITY["EPSG","1128"]],AUTHORITY["EPSG","6668"]],UNIT["metre",1,AUTHORITY["EPSG","9001"]],AUTHORITY["EPSG","6677"]]';
    expect(wktRootEpsg(wkt)).toBe('6677');
    expect(pointUnit(wkt)).toBe('m');
    expect(pointUnit('PROJCS["x",UNIT["US survey foot",0.3048006096012192]]')).toBe('ft');
  });
});

describe('STEP の見出し', () => {
  test('文字列の中の ENDSEC; と ); 、注釈の中の HEADER を見分ける', () => {
    const t = "ISO-10303-21;\n/* HEADER; FILE_SCHEMA(('FAKE')); ENDSEC; */\nHEADER;\nFILE_DESCRIPTION(('has ENDSEC; inside'),'2;1');\n" +
      "FILE_NAME('a);b.stp','2026-01-01',(''),(''),'','','');\nFILE_SCHEMA(('AUTOMOTIVE_DESIGN'));\nENDSEC;\nDATA;\n";
    const h = readStepHead(t)!;
    expect(h.schema).toBe('AUTOMOTIVE_DESIGN');
    expect(h.name[0]).toBe('a);b.stp');
    expect(h.complete).toBe(true);
    expect(readStepHead("ISO-10303-21;\nHEADER;\nFILE_DESCRIPTION(('x'")!.complete).toBe(false);
  });
});

describe('IFC の単位・属性', () => {
  const ifc = [
    "ISO-10303-21;", "HEADER;", "FILE_SCHEMA(('IFC4'));", "ENDSEC;", "DATA;",
    "#1=IFCPROJECT('0YvctVUKr0kugbFTf53O9L',$,'P',$,$,$,$,$,#10);",
    "#9=IFCUNITASSIGNMENT((#12));",
    "#10=IFCUNITASSIGNMENT((#11,#13,#14));",
    "#11=IFCSIUNIT(*,.LENGTHUNIT.,.HECTO.,.METRE.);",
    "#12=IFCSIUNIT(*,.LENGTHUNIT.,.MILLI.,.METRE.);",
    "#13=IFCSIUNIT(*,.PRESSUREUNIT.,.KILO.,.PASCAL.);",
    "#14=IFCSIUNIT(*,.TIMEUNIT.,$,.SECOND.);",
    "#20=IFCWALL('1YvctVUKr0kugbFTf53O9L',$,'W',$,$,$,$,$,$);",
    "#21=IFCPROPERTYSINGLEVALUE('Pr',$,IFCPRESSUREMEASURE(5.),$);",
    "#22=IFCPROPERTYBOUNDEDVALUE('B',$,$,IFCLENGTHMEASURE(1.),$,IFCLENGTHMEASURE(2.));",
    "#23=IFCPROPERTYSET('2YvctVUKr0kugbFTf53O9L',$,'PsetA',$,(#21,#22));",
    "#24=IFCRELDEFINESBYPROPERTIES('3YvctVUKr0kugbFTf53O9L',$,$,$,(#20),IFCPROPERTYSETDEFINITIONSET((#23)));",
    "#25=IFCQUANTITYTIME('T',$,$,3.,$);",
    "#26=IFCPHYSICALCOMPLEXQUANTITY('C',$,(#25),'x',$,$);",
    "#27=IFCELEMENTQUANTITY('4YvctVUKr0kugbFTf53O9L',$,'Q',$,$,(#26));",
    "#28=IFCRELDEFINESBYPROPERTIES('5YvctVUKr0kugbFTf53O9L',$,$,$,(#20),#27);",
    "ENDSEC;", "END-ISO-10303-21;"
  ].join('\n');
  test('プロジェクトの単位の集まり・接頭辞・集合・複合数量・範囲の設定値', () => {
    const s = new IfcScanner();
    s.feed(ifc + '\n');
    const m = new IfcModel(s);
    expect(m.unitOf('LENGTHUNIT')).toBe('hm');
    const d = m.detail(20);
    const pset = d.sections.find(x => x.title.startsWith('PsetA'))!;
    expect(pset.rows.find(r => r.name === 'Pr')!.unit).toBe('kPa');
    const b = pset.rows.find(r => r.name === 'B')!;
    expect(b.value).toBe('1 〜  (設定値 2)');
    expect(b.unit).toBe('hm');
    const q = d.sections.find(x => x.title.startsWith('Q'))!;
    expect(q.rows.map(r => [r.name.trim(), r.value, r.unit || ''])).toEqual([['C', '', ''], ['T', '3', 's']]);
  });
});
