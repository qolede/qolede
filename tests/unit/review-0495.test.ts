// @vitest-environment happy-dom
// 【追加 0.506】全体のコードレビュー (reports/コードレビュー_全体_0495_Claude.md) の直しの単体試験。地図の吹き出しの XSS は画面の試験で確かめた (報告の 2 節)。
import { describe, expect, test } from 'vitest';
import { LandXmlDraw } from '../../src/app/formats/landxml/landxml-draw';
import { PlaneCoords } from '../../src/app/formats/geo/plane-coords';
import { GeoMap } from '../../src/app/formats/geo/geo-map';
import { TiffDecoder } from '../../src/tiff/tiff-decoder';
import { OfficeCore } from '../../src/office-core/index';

const parse = (xml: string) => new DOMParser().parseFromString('<LandXML xmlns="http://www.landxml.org/schema/LandXML-1.2" version="1.2">' + xml + '</LandXML>', 'application/xml');
const fake = (text: string) => {
  const bytes = new TextEncoder().encode(text);
  return { size: bytes.length, stream: () => new ReadableStream<Uint8Array>({ start(c) { c.enqueue(bytes); c.close(); } }) } as unknown as File;
};

describe('座標系の見分け (PlaneCoords.info)', () => {
  test('測地系の欄が空で、名前や説明に Tokyo・旧日本測地系とあれば旧日本測地系', () => {
    expect(PlaneCoords.info({ name: 'Tokyo / Japan Plane Rectangular CS IX' }).datum).toBe('tokyo');
    expect(PlaneCoords.info({ desc: '旧日本測地系 第 9 系' }).datum).toBe('tokyo');
  });
  test('日本測地系 2000・2011 は JGD で、旧日本測地系と取り違えない', () => {
    expect(PlaneCoords.info({ horizontalDatum: '日本測地系2011' }).datum).toBe('jgd');
    expect(PlaneCoords.info({ horizontalDatum: '日本測地系 2000' }).datum).toBe('jgd');
    expect(PlaneCoords.info({ horizontalDatum: '日本測地系' }).datum).toBe('tokyo');
    expect(PlaneCoords.info({ horizontalDatum: 'TD' }).datum).toBe('tokyo');
    expect(PlaneCoords.info({ name: 'JGD2011 Tokyo office' }).datum).toBe('jgd');
  });
  test('系の番号は、名前・説明・系の名前のどれからでも、全角やローマ数字でも読む', () => {
    expect(PlaneCoords.info({ horizontalCoordinateSystemName: 'IX(X,Y)' }).zone).toBe(9);
    expect(PlaneCoords.info({ horizontalCoordinateSystemName: '9(X,Y)' }).zone).toBe(9);
    expect(PlaneCoords.info({ horizontalCoordinateSystemName: '第９系' }).zone).toBe(9);
    expect(PlaneCoords.info({ desc: '第 7 座標系' }).zone).toBe(7);
    expect(PlaneCoords.info({ name: '第IX系' }).zone).toBe(9);
    expect(PlaneCoords.info({ name: '平面直角座標系 Ⅸ' }).zone).toBe(9);
    expect(PlaneCoords.info({ horizontalCoordinateSystemName: 'Japan Plane Rectangular CS XIII' }).zone).toBe(13);
    expect(PlaneCoords.info({ name: 'なにか' }).zone).toBeNull();
  });
});

describe('LandXML の読み取り', () => {
  test('前後で長さの違う縦断曲線 (UnsymParaCurve) の変化点を落とさない', () => {
    const m = LandXmlDraw.read(parse('<Alignments><Alignment name="a"><Profile><ProfAlign name="p"><PVI>0 10</PVI><UnsymParaCurve lengthIn="20" lengthOut="40">100 20</UnsymParaCurve><PVI>200 10</PVI></ProfAlign></Profile></Alignment></Alignments>'));
    const pts = m.aligns[0].profs[0].pts;
    expect(pts.length).toBe(19);
    expect(pts[1][0]).toBeCloseTo(80, 6);       // 曲線の始まり = 100 - lengthIn
    expect(pts[17][0]).toBeCloseTo(140, 6);     // 曲線の終わり = 100 + lengthOut
  });
  test('座標点が多くても読める (Math.min の引数の上限を超えない)', () => {
    const m = LandXmlDraw.read({ getElementsByTagName: () => {
      const a: unknown[] = [];
      for (let i = 0; i < 200000; i++) a.push({ localName: 'CgPoint', textContent: i + ' ' + i + ' ' + (i + 5), getAttribute: () => null, children: [] });
      return a;
    } } as unknown as Document);
    expect(m.cg.length).toBe(200000);
    expect(m.zBase).toBe(5);
  });
});

describe('大きな LandXML の流し読み', () => {
  test('高さの無い面 (2 次元) でも、頂点が有限になる', async () => {
    const r = await LandXmlDraw.scan(fake('<LandXML><Pnts><P id="1">0 0</P><P id="2">0 1</P><P id="3">1 0</P></Pnts><Faces><F>1 2 3</F></Faces></LandXML>'), () => true, () => {});
    if (!r) throw new Error('読めない');
    expect([r.zmin, r.zmax]).toEqual([0, 0]);
    const g = LandXmlDraw.toGl(r.tins[0], [0, 0], r.zmin);
    if (!g) throw new Error('作れない');
    expect(Array.from(g.pos).every(Number.isFinite)).toBe(true);
    expect([g.zmin, g.zmax]).toEqual([0, 0]);
  });
  test('一部の点だけ高さが無いときは、最低の高さとして扱う', async () => {
    const r = await LandXmlDraw.scan(fake('<LandXML><Pnts><P id="1">0 0 100</P><P id="2">0 1</P><P id="3">1 0 110</P></Pnts><Faces><F>1 2 3</F></Faces></LandXML>'), () => true, () => {});
    if (!r) throw new Error('読めない');
    const g = LandXmlDraw.toGl(r.tins[0], [0, 0], r.zmin);
    if (!g) throw new Error('作れない');
    expect([g.pos[2], g.pos[5], g.pos[8]]).toEqual([0, 0, 10]);
  });
  test("単一引用符の id と i、uuid の属性を見分ける", async () => {
    const r = await LandXmlDraw.scan(fake("<LandXML><Pnts><P id='a'>0 0 1</P><P uuid=\"zz\" id='b'>0 1 2</P><P id='c'>1 0 3</P></Pnts><Faces><F>c b a</F><F i='1'>a b c</F></Faces></LandXML>"), () => true, () => {});
    if (!r) throw new Error('読めない');
    expect(r.tins[0].faces.n).toBe(3);
    expect(r.tins[0].skipped).toBe(0);
    const g = LandXmlDraw.toGl(r.tins[0], [0, 0], r.zmin);
    expect(Array.from(g ? g.idx : [])).toEqual([2, 1, 0]);
  });
});

describe('目盛りのループ', () => {
  test('間隔が座標の桁に埋もれても終わる', () => {
    const axes = document.createElementNS('http://www.w3.org/2000/svg', 'g');
    const st = { k: 8e8, axes, view: () => ({ x0: 1e18, x1: 1e18 + 4096, y0: -1e18 - 4096, y1: -1e18 }) };
    LandXmlDraw.grid(st as unknown as Parameters<typeof LandXmlDraw.grid>[0], 1, String, String);
    expect(axes.children.length).toBeLessThanOrEqual(2400);
  });
});

describe('地図 (GeoMap)', () => {
  test('座標の無い図形があっても clean は投げない', () => {
    const c = GeoMap.convert(JSON.stringify({ type: 'FeatureCollection', features: [
      { type: 'Feature', properties: {}, geometry: { type: 'Point' } },
      { type: 'Feature', properties: {}, geometry: { type: 'LineString' } },
      { type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: 1 } },
      { type: 'Feature', properties: {}, geometry: { type: 'GeometryCollection' } },
      { type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: [139, 35] } }
    ] }), 'geojson');
    expect(GeoMap.clean(c).length).toBe(1);
  });
  test('GML の srsDimension が負でも終わる', () => {
    const c = GeoMap.convert('<a xmlns:gml="http://www.opengis.net/gml"><gml:LineString srsDimension="-1"><gml:posList>35 139 36 140</gml:posList></gml:LineString></a>', 'gml');
    expect(c.features.length).toBe(1);
  });
});

describe('Excel の時間の丸め', () => {
  const f = (v: number, fmt: string) => OfficeCore.NumFmt.format(v, fmt).text;
  const at = (h: number, m: number, s: number) => (h * 3600 + m * 60 + s) / 86400;
  test('経過時間は秒へ丸めてから分ける', () => {
    expect(f(at(1, 59, 59.6), '[h]:mm:ss')).toBe('2:00:00');
    expect(f(at(0, 0, 59.6), '[mm]:ss')).toBe('01:00');
    expect(f(at(0, 0, 59.4), '[mm]:ss')).toBe('00:59');
    expect(f(at(25, 0, 0), '[h]:mm')).toBe('25:00');
  });
  test('秒の小数は出す桁で四捨五入する', () => {
    expect(f(at(0, 1, 2.26), 'mm:ss.0')).toBe('01:02.3');
    expect(f(at(0, 0, 59.96), 'mm:ss.0')).toBe('01:00.0');
  });
});

describe('TIFF', () => {
  test('途中で切れた Deflate は読めた分を返す', async () => {
    const src = new Uint8Array(1 << 20);
    for (let i = 0, x = 1; i < src.length; i++) { x = (x * 1103515245 + 12345) >>> 0; src[i] = x >>> 24; }
    const ds = new CompressionStream('deflate');
    const w = ds.writable.getWriter();
    void w.write(src);
    void w.close();
    const whole = new Uint8Array(await new Response(ds.readable).arrayBuffer());
    const cut = whole.subarray(0, whole.length >> 1);
    const out = await TiffDecoder._internal.inflate(cut, src.length);
    expect(out.length).toBeGreaterThan(1000);
    expect(Array.from(out.subarray(0, 100))).toEqual(Array.from(src.subarray(0, 100)));
  });
  test('JPEG の寸法を読む', () => {
    const j = new Uint8Array([0xFF, 0xD8, 0xFF, 0xE0, 0, 4, 0, 0, 0xFF, 0xDB, 0, 3, 0, 0xFF, 0xC0, 0, 11, 8, 0x12, 0x34, 0x56, 0x78, 1, 1, 0x11, 0, 0, 0, 0]);
    expect(TiffDecoder._internal.jpegSize(j)).toEqual({ h: 0x1234, w: 0x5678 });
    expect(TiffDecoder._internal.jpegSize(new Uint8Array([0xFF, 0xD8, 0xFF, 0xDA, 0, 2, 0, 0, 0, 0, 0, 0]))).toBeNull();
  });
});
