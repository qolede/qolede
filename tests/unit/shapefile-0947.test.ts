// @vitest-environment happy-dom
// 【追加 0.947】ESRI Shapefile: 図形 (.shp) の読み取り、属性 (.dbf)・文字コード (.cpg・言語ドライバ ID・推定)・座標系 (.prj)、地物の選び方
import { describe, expect, test } from 'vitest';
import { CadPoint, CadPolyline, ParseWarn, ShpReader, shpBaseType } from '../../src/cad-engine/index';
import { Dbf, Prj, ShpEncoding, ShpView } from '../../src/app/formats/geo/shapefile-view';
import { FileTypeConfig, Icons } from '../../src/app/delivery/file-kinds';
import { makeDbf, makeShp } from './shp-make';

const buf = (u8: Uint8Array) => u8.buffer.slice(u8.byteOffset, u8.byteOffset + u8.byteLength) as ArrayBuffer;
// 「道路」「名称」「河川」の Shift_JIS
const SJ_ROAD = new Uint8Array([0x93, 0xB9, 0x98, 0x48]);
const SJ_NAME = new Uint8Array([0x96, 0xBC, 0x8F, 0xCC]);
const SJ_RIVER = new Uint8Array([0x89, 0xCD, 0x90, 0xEC]);

describe('ShpReader (.shp の図形)', () => {
  test('面: 輪ごとに閉じた線。最後の点 (始点と同じ) は落とす。handle は記録の順番', () => {
    ParseWarn.reset();
    const outer: [number, number][] = [[0, 0], [10, 0], [10, 10], [0, 10], [0, 0]];
    const hole: [number, number][] = [[3, 3], [3, 6], [6, 6], [6, 3], [3, 3]];
    const doc = ShpReader.parse(buf(makeShp(5, [[outer, hole], [[[20, 0], [30, 0], [30, 5], [20, 0]]]])), 'dir/水部.shp');
    const es = doc.entities() as CadPolyline[];
    expect(es).toHaveLength(3);
    expect(es.every(e => e instanceof CadPolyline && e.closed())).toBe(true);
    expect(es[0].vertices()).toHaveLength(4);
    expect(es.map(e => e.properties().handle)).toEqual(['0', '0', '1']);
    expect(es[0].properties().layerName).toBe('水部');
    expect(Object.keys(doc.layers())).toEqual(['水部']);
    expect(doc._shp).toMatchObject({ shapeType: 5, typeName: '面', records: 2, nulls: 0, parts: 3, layer: '水部' });
    expect(doc._shp!.bbox).toEqual([0, 0, 30, 10]);
    expect(ParseWarn.count).toBe(0);
  });
  test('線 (Z 付き)・点・複数点・なし', () => {
    const line = ShpReader.parse(buf(makeShp(13, [[[[0, 0], [5, 5], [9, 1]]]])), 'a.shp');
    expect(line.entities()[0]).toBeInstanceOf(CadPolyline);
    expect((line.entities()[0] as CadPolyline).closed()).toBe(false);
    expect(line._shp!.zRange).not.toBeNull();
    const pts = ShpReader.parse(buf(makeShp(1, [[1, 2], null, [3, 4]])), 'p.shp');
    expect(pts.entities().map(e => e instanceof CadPoint)).toEqual([true, true]);
    expect(pts.entities().map(e => e.properties().handle)).toEqual(['0', '2']);   // なしの記録も番号を数える
    expect(pts._shp).toMatchObject({ records: 3, nulls: 1 });
    const mp = ShpReader.parse(buf(makeShp(8, [[[[1, 1], [2, 2], [3, 3]]]])), 'm.shp');
    expect(mp.entities()).toHaveLength(3);
  });
  test('マルチパッチの輪を線で描く', () => {
    const d = ShpReader.parse(buf(makeShp(31, [[[[0, 0], [1, 0], [1, 1], [0, 0]]]])), 'mp.shp');
    expect(d.entities()).toHaveLength(1);
    expect(d._shp!.typeName).toBe('マルチパッチ');
  });
  test('ファイルコードが違えば形式の誤り。途中で切れたファイルは読めた所まで描き、読み飛ばしに数える', () => {
    expect(() => ShpReader.parse(new ArrayBuffer(100), 'x.shp')).toThrow(/9994/);
    expect(() => ShpReader.parse(new ArrayBuffer(10), 'x.shp')).toThrow(/100 バイト/);
    ParseWarn.reset();
    const full = makeShp(1, [[1, 2], [3, 4]]);
    const cut = full.slice(0, full.length - 10);
    const d = ShpReader.parse(buf(cut), 'c.shp');
    expect(d.entities()).toHaveLength(1);
    expect(ParseWarn.count).toBe(1);
  });
  test('図形がすべて「なし」なら、その旨を出す', () => {
    expect(() => ShpReader.parse(buf(makeShp(5, [null, null])), 'n.shp')).toThrow(/なし/);
  });
  test('基本の種類', () => {
    expect([1, 11, 21, 3, 13, 23, 5, 15, 25, 8, 18, 28, 31, 0].map(shpBaseType)).toEqual([1, 1, 1, 3, 3, 3, 5, 5, 5, 8, 8, 8, 31, 0]);
  });
});

describe('Dbf (.dbf の属性)', () => {
  const dbf = makeDbf([{ name: SJ_NAME, type: 'C', len: 10 }, { name: 'WIDTH', type: 'N', len: 8, dec: 2 }, { name: 'DAY', type: 'D', len: 8 }, { name: 'OK', type: 'L', len: 1 }],
    [[SJ_ROAD, '5.50', '20261203', 'T'], [SJ_RIVER, '12', '', 'F'], ['x', '1', '', '?']], 0x13, [2]);
  test('ヘッダー・項目・値 (Shift_JIS)', () => {
    const h = Dbf.head(dbf);
    expect(h.records).toBe(3);
    expect(h.fields.map(f => [f.type, f.len])).toEqual([['C', 10], ['N', 8], ['D', 8], ['L', 1]]);
    const dec = new TextDecoder('shift_jis');
    Dbf.decodeNames(h, dec);
    expect(h.fields[0].name).toBe('名称');
    const at = h.headerLen;
    const v = Dbf.values(h, dbf.subarray(at, at + h.recordLen), dec);
    expect(v).toEqual({ deleted: false, vals: ['道路', '5.50', '2026-12-03', '真'] });
  });
  test('CSV にする。削除の印の行は除く', () => {
    const r = Dbf.toCsv(dbf, 'shift_jis');
    expect(r.csv).toBe('名称,WIDTH,DAY,OK\r\n道路,5.50,2026-12-03,真\r\n河川,12,,偽\r\n');
    expect(r.deleted).toBe(1);
  });
  test('値にカンマ・引用符があれば囲む', () => {
    const d = makeDbf([{ name: 'A', type: 'C', len: 8 }], [['a,"b"']]);
    expect(Dbf.toCsv(d, 'utf-8').csv).toBe('A\r\n"a,""b"""\r\n');
  });
});

describe('文字コード', () => {
  test('.cpg の書き方', () => {
    expect(['UTF-8', 'utf8', '65001', ' UTF-8\r\n'].map(ShpEncoding.fromCpg)).toEqual(['utf-8', 'utf-8', 'utf-8', 'utf-8']);
    expect(['SJIS', 'Shift_JIS', 'CP932', '932', 'ANSI 932', 'MS932', 'windows-31j'].map(ShpEncoding.fromCpg).every(e => e === 'shift_jis')).toBe(true);
    expect(ShpEncoding.fromCpg('EUC-JP')).toBe('euc-jp');
    expect(ShpEncoding.fromCpg('')).toBeNull();
    expect(ShpEncoding.fromCpg('なにか')).toBeNull();
  });
  test('.cpg → 言語ドライバ ID → 推定 の順', () => {
    const sj = new Uint8Array([...SJ_ROAD]);
    expect(ShpEncoding.resolve('UTF-8', 0x13, sj)).toEqual({ enc: 'utf-8', why: '.cpg による' });
    expect(ShpEncoding.resolve(null, 0x13, new TextEncoder().encode('道路')).enc).toBe('shift_jis');
    expect(ShpEncoding.resolve(null, 0x57, new TextEncoder().encode('道路'))).toMatchObject({ enc: 'utf-8', why: '中身から推定' });
    expect(ShpEncoding.resolve(null, 0, sj).enc).toBe('shift_jis');
    expect(ShpEncoding.resolve('??', 0, sj).why).toContain('分からない名前');
  });
});

describe('Prj (座標系の定義)', () => {
  test('平面直角座標系 (ESRI の名前・EPSG の名前・番号だけ)', () => {
    expect(Prj.describe('PROJCS["JGD_2011_Japan_Zone_9",GEOGCS["GCS_JGD_2011",DATUM["D_JGD_2011",SPHEROID["GRS_1980",6378137.0,298.257222101]],PRIMEM["Greenwich",0.0],UNIT["Degree",0.0174532925199433]],PROJECTION["Transverse_Mercator"],UNIT["Meter",1.0]]').label)
      .toBe('平面直角座標系 第IX系 (JGD2011)');
    expect(Prj.describe('PROJCS["JGD2000 / Japan Plane Rectangular CS VIII",GEOGCS["JGD2000",AUTHORITY["EPSG","4612"]],AUTHORITY["EPSG","2450"]]').label)
      .toBe('平面直角座標系 第VIII系 (JGD2000)、EPSG:2450');
    expect(Prj.describe('PROJCS["unknown",GEOGCS["x"],AUTHORITY["EPSG","6677"]]').zone).toBe(9);
    expect(Prj.describe('PROJCS["Japan_Zone_19",GEOGCS["GCS_Tokyo"]]').label).toBe('平面直角座標系 第XIX系 (日本測地系 (旧))');
    expect(Prj.describe('PROJCS["JGD_2011_Japan_Zone_1",GEOGCS["GCS_JGD_2011"]]').zone).toBe(1);   // 第 1 系を第 10 系などと取り違えない
  });
  test('経緯度・UTM・分からないもの', () => {
    const g = Prj.describe('GEOGCS["GCS_JGD_2011",DATUM["D_JGD_2011",SPHEROID["GRS_1980",6378137.0,298.257222101]],PRIMEM["Greenwich",0.0],UNIT["Degree",0.0174532925199433]]');
    expect(g).toMatchObject({ label: '経緯度 (JGD2011)', geographic: true });
    expect(Prj.describe('PROJCS["WGS_1984_UTM_Zone_54N",GEOGCS["GCS_WGS_1984"]]').label).toBe('UTM 座標系 第 54 帯 (WGS84)');
    expect(Prj.describe('PROJCS["Local grid",GEOGCS["x"]]').label).toBe('Local grid');
    expect(Prj.describe('').label).toBe('名前の分からない座標系');
  });
});

describe('地物を選ぶ (ShpView.pick)', () => {
  const doc = ShpReader.parse(buf(makeShp(5, [
    [[[0, 0], [100, 0], [100, 100], [0, 100], [0, 0]], [[40, 40], [40, 60], [60, 60], [60, 40], [40, 40]]],   // 0: 穴あき
    [[[45, 45], [55, 45], [55, 55], [45, 55], [45, 45]]],   // 1: 穴の中の小さな面
  ])), 's.shp');
  const byRec = new Map<number, any[]>();
  for (const e of doc.entities()) { const k = Number(e.properties().handle); byRec.set(k, [...(byRec.get(k) || []), e]); }
  const st: any = { byRec, base: 5 };
  test('面の中は含む面、穴の中は穴の中の面、外は無し', () => {
    expect(ShpView.pick(st, 20, 20, 1)).toBe(0);
    expect(ShpView.pick(st, 50, 50, 1)).toBe(1);
    expect(ShpView.pick(st, 42, 50, 1)).toBe(-1);   // 穴の中で、小さな面の外
    expect(ShpView.pick(st, 200, 200, 1)).toBe(-1);
  });
  test('線の近くは線 (縁) を選ぶ。隠したレイヤーは選ばない', () => {
    expect(ShpView.pick(st, 100.5, 50, 1)).toBe(0);
    expect(ShpView.pick(st, 20, 20, 1, () => false)).toBe(-1);
  });
});

describe('つなぎ', () => {
  test('shp は CAD の図、dbf・cpg は文字 (dbf は表)', () => {
    expect(FileTypeConfig.cad.exts).toContain('shp');
    expect(FileTypeConfig.text.exts).toEqual(expect.arrayContaining(['dbf', 'cpg']));
    expect(Icons.kindOf('a.shp')).toBe('cad');
    expect(Icons.kindOf('a.dbf')).toBe('sheet');
  });
});
