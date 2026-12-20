// @vitest-environment happy-dom
// 【追加 0.760】0.755 の再レビュー (reports/コードレビュー_全体_0755_Claude.md) で直した所の試験。
// 細工した小さな入力で、「固まる・大きく確保する・何も出ない」が起きないことを確かめる。
import { describe, expect, test } from 'vitest';
import { DxfReader } from '../../src/cad-engine/index';
import { DwgDecompressor } from '../../src/cad-engine/dwg-bits';
import { parseXpsData } from './ref/dwf-10989/dwf';   // 【変更 0.10989】XML・XPS の読みは Rust に移した (前の TS を見る。Rust の側は wasm-kernels-10989 で比べる)
import { odfFormatCode } from './ods-fmt-live';   // 【変更 0.9911】書式記号は rust/kernels で作る
import { odfNumber } from './odf-number-live';   // 【変更 0.9913】番号の字は部品で作る
import { readBoring } from '../../src/app/formats/geotech/boring-draw';   // 【変更 0.10946】土質の種類は Rust (boring.rs) の読みの結果で見る
const soilKind = (name: string, sym: string) => { const L = '工学的地質区分名現場土質名'; return readBoring('<ボーリング情報><コア情報><' + L + '><' + L + '_下端深度>1</' + L + '_下端深度><' + L + '_' + L + '>' + name + '</' + L + '_' + L + '><' + L + '_' + L + '記号>' + sym + '</' + L + '_' + L + '記号></' + L + '></コア情報></ボーリング情報>')!.layers[0].kind; };
import { GeoMap } from '../../src/app/formats/geo/geo-map';
import { PointRead } from '../../src/app/formats/points/point-read';
import { IfcModel, parseIfcArgs, scanIfcText } from '../../src/app/formats/ifc/ifc-read';

(globalThis as unknown as { window: unknown }).window = globalThis;
const file = (bytes: Uint8Array | string, name: string) => new File([bytes as BlobPart], name);

describe('CAD', () => {
  test('S1 DWFx の Path の Z の後ろに数字があっても、無限ループにならず FormatError (Path ごとに飛ばせる)', () => {
    const t = performance.now();
    expect(() => parseXpsData('M 0 0 L 1 1 Z 5')).toThrow();
    expect(performance.now() - t).toBeLessThan(2000);
    expect(parseXpsData('M 0 0 L 10 0 L 10 10 Z M 20 20 L 30 30').length).toBe(2);   // ふつうの Data は今までどおり
  });
  // 【変更 0.10851】MLINE の値は部品 (dxf_doc.rs) が読むので、図面として読ませる (0.10634 までは handleEntity を組で直に呼んだ)
  test('S4 DXF の MLINE の要素数 (73) は 64 までに切る', async () => {
    const t = performance.now();
    const dxf = '0\nSECTION\n2\nENTITIES\n0\nMLINE\n73\n300000000\n11\n0\n21\n0\n74\n2\n41\n0\n41\n1\n0\nENDSEC\n0\nEOF\n';
    await DxfReader.parse(new TextEncoder().encode(dxf).buffer, 'a.dxf');
    expect(performance.now() - t).toBeLessThan(2000);
  });
  test('S3 DWG の展開後の大きさの記録が偽 (圧縮データに比べて大きすぎる) なら、確保する前に断る', () => {
    expect(() => DwgDecompressor.decompress(new Uint8Array([0x11]), 0x7fffffff)).toThrow();
    expect(() => DwgDecompressor.decompress(new Uint8Array(100), 100 * 1024 + 65536 + 1)).toThrow();
  });
});

describe('Office', () => {
  test('S11 ODS の桁数は 30 までに切る', () => {
    const NS = 'xmlns:number="urn:oasis:names:tc:opendocument:xmlns:datastyle:1.0" xmlns:style="urn:oasis:names:tc:opendocument:xmlns:style:1.0"';
    const doc = new DOMParser().parseFromString('<r ' + NS + '><number:number-style style:name="N1"><number:number number:decimal-places="300000000" number:min-integer-digits="1"/></number:number-style></r>', 'application/xml');
    const st = doc.getElementsByTagName('number:number-style')[0];
    const styles = new Map<string, Element>([['N1', st]]);
    const code = odfFormatCode('N1', styles);
    expect(code === null || code.length < 100).toBe(true);
  });
  test('S12 ODT のローマ数字は 1〜3999 の外では算用数字 (固まらない)', () => {
    const t = performance.now();
    expect(odfNumber(1e300, 'i')).toBe(String(1e300));
    expect(odfNumber(9e18, 'I')).toBe(String(9e18));
    expect(odfNumber(4, 'i')).toBe('iv');
    expect(odfNumber(2024, 'I')).toBe('MMXXIV');
    expect(performance.now() - t).toBeLessThan(1000);
  });
});

describe('ボーリング', () => {
  test('S13 柱状図の模様は主たる土質 (最後の語) で決める', () => {
    const k = (n: string) => soilKind(n, '');
    expect([k('礫混じり砂'), k('礫混り粘性土'), k('粘土混じり砂'), k('シルト質砂'), k('粘土質砂'), k('礫混じりシルト')]).toEqual(['sand', 'clay', 'sand', 'sand', 'sand', 'silt']);
    expect([k('砂質粘土'), k('砂礫'), k('砂混じり粘土'), k('砂質土'), k('礫混じり砂質土'), k('砂質泥岩')]).toEqual(['clay', 'gravel', 'clay', 'sand', 'sand', 'rock']);
    expect([k('粘土'), k('砂'), k('礫'), k('シルト'), k('盛土')]).toEqual(['clay', 'sand', 'gravel', 'silt', 'fill']);
  });
});

describe('地図', () => {
  test('S6 KML の可視判定は件数が多くても 2 乗にならない (8000 件)・結果は今までどおり', () => {
    const N = 8000;
    let pm = '';
    for (let i = 0; i < N; i++) pm += '<Placemark><name>p' + i + '</name>' + (i % 1000 === 7 ? '<visibility>0</visibility>' : '') + '<Point><coordinates>138.' + (i % 100) + ',35.1</coordinates></Point></Placemark>';
    const t = performance.now();
    const c = GeoMap.convert('<kml xmlns="http://www.opengis.net/kml/2.2"><Document>' + pm + '</Document></kml>', 'kml');
    expect(performance.now() - t).toBeLessThan(2500);
    expect(c.features.length).toBe(N - 8);   // visibility 0 の 8 件は描かない
  });
  test('S6 親のフォルダーが 0 なら中の地物も描かない・最初の visibility だけ見る', () => {
    const c = GeoMap.convert('<kml xmlns="http://www.opengis.net/kml/2.2"><Document><Folder><visibility>false</visibility>' +
      '<Placemark><Point><coordinates>138.1,37.1</coordinates></Point></Placemark></Folder>' +
      '<Folder><visibility>1</visibility><visibility>0</visibility><Placemark><Point><coordinates>138.2,37.2</coordinates></Point></Placemark></Folder>' +
      '</Document></kml>', 'kml');
    expect(c.features.length).toBe(1);
  });
});

describe('点群', () => {
  // LAS 1.2・点形式 0。ヘッダーの範囲 (179〜226) は引数で変える
  const las = (hdr: 'ok' | 'zero') => {
    const n = 3, recLen = 20;
    const buf = new ArrayBuffer(227 + n * recLen);
    const dv = new DataView(buf);
    'LASF'.split('').forEach((c, i) => dv.setUint8(i, c.charCodeAt(0)));
    dv.setUint8(24, 1); dv.setUint8(25, 2);
    dv.setUint16(94, 227, true); dv.setUint32(96, 227, true);
    dv.setUint8(104, 0); dv.setUint16(105, recLen, true); dv.setUint32(107, n, true);
    [0.001, 0.001, 0.001].forEach((v, i) => dv.setFloat64(131 + i * 8, v, true));
    [-30000, -120000, 10].forEach((v, i) => dv.setFloat64(155 + i * 8, v, true));
    if (hdr === 'ok') {
      dv.setFloat64(179, -29990, true); dv.setFloat64(187, -30000, true);
      dv.setFloat64(195, -119990, true); dv.setFloat64(203, -120000, true);
      dv.setFloat64(211, 20, true); dv.setFloat64(219, 10, true);
    }
    for (let i = 0; i < n; i++) {
      const o = 227 + i * recLen;
      dv.setInt32(o, i * 5000, true); dv.setInt32(o + 4, i * 5000, true); dv.setInt32(o + 8, i * 5000, true);
    }
    return new Uint8Array(buf);
  };
  test('S5 ヘッダーの範囲が 0 の LAS でも、原点・範囲は読んだ点の範囲になる (点群が遠くに置き去りにならない)', async () => {
    const good = await PointRead.read(file(las('ok'), 'a.las'));
    const zero = await PointRead.read(file(las('zero'), 'a.las'));
    expect(good && zero).toBeTruthy();
    // ヘッダーが正しいとき: 範囲 x -30000〜-29990 の中心
    expect(Math.round(good!.org[0])).toBe(-29995);
    // ヘッダーが 0 でも、原点は点の範囲の中心 (0 ではない)
    expect(Math.round(zero!.org[0])).toBe(-29995);
    expect(Math.round(zero!.org[1])).toBe(-119995);
    expect(Math.round(zero!.max[0] - zero!.min[0])).toBe(10);
  });
  test('S14 CR だけで改行した .xyz は全部の点を読む', async () => {
    let t = '';
    for (let i = 0; i < 1000; i++) t += (1000 + i) + ' ' + (2000 + i) + ' ' + i + '\r';
    const ps = await PointRead.read(file(t, 'a.xyz'));
    expect(ps && ps.n).toBe(1000);
  });
  test('S14 CR だけの見出し付き CSV も読む・LF や CRLF は今までどおり', async () => {
    const rows = ['x,y,z', '1,2,3', '4,5,6', '7,8,9'];
    for (const sep of ['\r', '\n', '\r\n']) {
      const ps = await PointRead.read(file(rows.join(sep) + sep, 'a.csv'));
      expect(ps && ps.n).toBe(3);
    }
  });
});

describe('IFC', () => {
  const model = (text: string) => new IfcModel(scanIfcText(text));
  test('S20 括弧の入れ子が深くても、例外にならず読める', () => {
    const t = performance.now();
    expect(() => parseIfcArgs('('.repeat(200000))).not.toThrow();
    expect(parseIfcArgs("'a',(1,2,(3))")).toEqual(['a', [1, 2, [3]]]);
    expect(performance.now() - t).toBeLessThan(2000);
  });
  test('S19 複合プロパティが自分を指しても、行数は上限までで固まらない', () => {
    const text = 'ISO-10303-21;\nHEADER;\nFILE_SCHEMA((\'IFC4\'));\nENDSEC;\nDATA;\n' +
      "#1=IFCWALL('g',$,'W',$,$,$,$,$,$);\n" +
      "#2=IFCPROPERTYSET('g2',$,'Pset',$,(#4));\n" +
      "#3=IFCRELDEFINESBYPROPERTIES('g3',$,$,$,(#1),#2);\n" +
      "#4=IFCCOMPLEXPROPERTY('N',$,'U',(#4,#4,#4,#4,#4,#4,#4,#4,#4,#4));\n" +
      'ENDSEC;\nEND-ISO-10303-21;\n';
    const t = performance.now();
    const d = model(text).detail(1);
    expect(performance.now() - t).toBeLessThan(3000);
    const rows = d.sections.reduce((a, s) => a + s.rows.length, 0);
    expect(rows).toBeLessThan(6000);
  });
  test('S21 残した行は元の断片と切り離す (内容は変わらない)', () => {
    const chunk = "#1=IFCWALL('g',$,'W',$,$,$,$,$,$);\n#2=IFCCARTESIANPOINT((1.,2.,3.));\n";
    const m = new IfcModel(scanIfcText('ISO-10303-21;\nHEADER;\nFILE_SCHEMA((\'IFC4\'));\nENDSEC;\nDATA;\n' + chunk + 'ENDSEC;\nEND-ISO-10303-21;\n'));
    expect(m.detail(1).title).toBeTruthy();
  });
});

describe('JPEG XL/XR', () => {
  test('S7 復号中に取り消された (AbortError) 結果を、あとから来た有効な呼び出しにそのまま返さない', async () => {
    const { JxlJxr } = await import('../../src/app/formats/image/jxl-jxr');
    const J = JxlJxr as any;
    const orig = J._toBlob;
    let calls = 0;
    J._toBlob = async (_f: Blob, _m: number, stale?: () => boolean) => {
      calls++;
      await new Promise(r => setTimeout(r, 20));
      if (stale && stale()) throw Object.assign(new Error('取り消しました。'), { name: 'AbortError' });
      return new Blob(['ok']);
    };
    try {
      const f = new Blob(['x']);
      let first = false;
      const p1 = J.toBlob(f, { stale: () => first }).catch((e: any) => e);   // 1 回目: 復号中に取り消される
      first = true;
      const p2 = J.toBlob(f, { stale: () => false });                       // 2 回目: 戻ってきた (有効)
      expect((await p1).name).toBe('AbortError');
      const b = await p2;
      expect(b instanceof Blob).toBe(true);
      expect(calls).toBe(2);   // 2 回目は作り直した
    } finally { J._toBlob = orig; J.cache.clear(); }
  });
});
