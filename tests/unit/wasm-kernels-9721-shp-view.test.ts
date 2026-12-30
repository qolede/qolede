// @vitest-environment happy-dom
// 【追加 0.9721】Shapefile の本体の側の、文字コードの決め方 (ShpEncoding)・座標系の読み (Prj)・巻き数 (windingOf)・地物の選び方 (ShpView.pick)・
// EPSG の番号から系 (zoneOfEpsg) を rust/kernels (shp_view.rs・plane.rs) に移したものが、0.9720 までの TypeScript (tests/unit/ref/shp-view-ts.ts・
// plane-coords-ts.ts に凍結) と同じ結果を返すかを乱数の見本で比べる。回数は KERNELS_FUZZ (既定 3000)、種は KERNELS_SEED
import { describe, expect, test } from 'vitest';
import { ShpReader } from '../../src/cad-engine/geo/shapefile';
import { Prj, ShpEncoding, ShpView, windingOf } from '../../src/app/formats/geo/shapefile-view';
import { PlaneCoords, zoneOfEpsg } from '../../src/app/formats/geo/plane-coords';
import * as Ref from './ref/shp-view-ts';
import * as RefPlane from './ref/plane-coords-ts';
import { makeShp } from './shp-make';
import type { Pt, ShpRec } from './shp-make';

const N = Number(process.env.KERNELS_FUZZ || 3000);
let seed = Number(process.env.KERNELS_SEED || 9441) >>> 0;
const rnd = (n: number) => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return n <= 0 ? 0 : Math.floor((seed / 4294967296) * n); };
const pick = <T>(a: readonly T[]): T => a[rnd(a.length)];
const caseMix = (s: string) => Array.from(s, c => rnd(3) === 0 ? c.toLowerCase() : c).join('');
const SP = [' ', '', '', '\t', '\u3000', '\r\n', '\ufeff', '_', '-', '\u00a0'];
const sp = () => pick(SP);

describe('文字コード (ShpEncoding)', () => {
  const TOK = ['UTF', '-', '_', ' ', '8', '16', 'LE', 'S', 'SHIFT', 'JIS', 'CP', 'MS', 'WINDOWS', '932', '31J', 'X-', 'EUC', 'JP', 'ISO', '2022', '8859',
    '1', '15', '01', '936', '949', '950', '874', '1252', '1251', '125', '28591', '65001', '1200', '20932', '51932', '50220', '437', 'ANSI', 'ANSI ',
    'ı', 'ß', 'ſ', 'Σ', 'İ', '\ufeff', '\u3000', 'なにか', 'gbk', 'big5', 'koi8-r', 'latin1', 'ascii', 'utf8', 'sjis', 'Shift_JIS', '\r\n', '??'];
  const cpg = () => { let s = ''; const n = rnd(5); for (let i = 0; i < n; i++) s += pick(TOK); return rnd(2) ? caseMix(s) : s.toLowerCase(); };
  test('fromCpg・label', () => {
    for (let i = 0; i < N * 3; i++) {
      const s = cpg();
      expect(ShpEncoding.fromCpg(s), JSON.stringify(s)).toBe(Ref.ShpEncoding.fromCpg(s));
    }
    for (const e of ['utf-8', 'shift_jis', 'euc-jp', 'iso-2022-jp', 'utf-16le', 'gbk', 'windows-1252', '', 'x', 'ı'])
      expect(ShpEncoding.label(e)).toBe(Ref.ShpEncoding.label(e));
  });
  const enc = (name: string, s: string) => {
    if (name === 'utf-8') return new TextEncoder().encode(s);
    // Shift_JIS・EUC-JP は表を引かずに数文字だけ作る (「道路」「北京」「ｱｲ」)
    const SJ = [0x93, 0xB9, 0x98, 0x48, 0x96, 0x6B, 0x8B, 0x9E, 0xB1, 0xB2], EU = [0xC6, 0xBB, 0xCF, 0xA9, 0xCB, 0xCC, 0xB5, 0xFE];
    return new Uint8Array(name === 'sjis' ? SJ : EU);
  };
  const sample = (): Uint8Array => {
    switch (rnd(7)) {
      case 0: return enc('utf-8', pick(['道路', 'café', 'abc', 'Москва', '']));
      case 1: return enc('sjis', '');
      case 2: return enc('euc', '');
      case 3: return new Uint8Array([0x1B, 0x24, 0x42, 0x46, 0x3B, 0x4F, 0x29, 0x1B, 0x28, 0x42]);   // ISO-2022-JP
      case 4: return new Uint8Array([0x63, 0x61, 0x66, 0xE9]);
      case 5: return new Uint8Array([0xFF, 0xFE, 0x41, 0x00]);
      default: return Uint8Array.from({ length: rnd(40) }, () => rnd(256));
    }
  };
  const LDIDS = [0, 0x03, 0x13, 0x7B, 0x57, 0x58, 0x59, 0x26, 0x65, 0x4D, 0x7A, 0x4E, 0x79, 0x4F, 0x78, 0x50, 0x7C, 0x7D, 0x7E, 0xC8, 0xC9, 0xCA, 0xCB, 0xCC, 0x96, 0x01, 0xFF];
  test('resolve (決めた文字コードと理由の文)', () => {
    for (let i = 0; i < N * 2; i++) {
      const c = rnd(3) ? null : cpg(), l = rnd(4) ? pick(LDIDS) : rnd(256), s = sample();
      expect(ShpEncoding.resolve(c, l, s), JSON.stringify([c, l, Array.from(s)])).toEqual(Ref.ShpEncoding.resolve(c, l, s));
    }
  });
});

describe('座標系の定義 (Prj)', () => {
  const ROM = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X', 'XI', 'XII', 'XIII', 'XIV', 'XV', 'XVI', 'XVII', 'XVIII', 'XIX', 'XX', 'IIII'];
  const num = () => pick(['0', '0.0', '-0', '1', '0.9999', '0.99990', '9.999e-1', '1e5', '.5', '5.', '1.2.3', '-.5', '-', '1e', '0x10', String(rnd(200000) - 100000)]);
  const NAMES = () => pick([
    'JGD_2011_Japan_Zone_' + (rnd(22)), 'JGD2000 / Japan Plane Rectangular CS ' + pick(ROM), 'Japan Zone ' + pick(ROM) + pick(['', 'X', '1', ' ']),
    'WGS_1984_UTM_Zone_' + rnd(120) + pick(['N', 'S', '', 'n']), 'Tokyo / Japan Plane Rectangular CS ' + pick(ROM), 'GCS_JGD_2024', 'unknown', '', 'WGS 84',
    'ıgd2011', 'JAPAN_ZONE_0' + rnd(10), 'JAPANZONE' + rnd(300), 'Σ', '"']);
  const param = () => {
    const o = pick(RefPlane.PlaneCoords.ORIGIN);
    const names = [['latitude_of_origin', 'Latitude of natural origin', 'LATITUDEOFORIGIN'], ['central_meridian', 'Longitude of natural origin'],
      ['scale_factor', 'Scale factor at natural origin'], ['false_easting', 'False easting'], ['false_northing', 'False northing'], ['foo', 'İx']];
    const i = rnd(names.length);
    const v = rnd(3) ? (i === 0 ? String(o[0] + (rnd(4) ? 0 : 1e-7 * rnd(30))) : i === 1 ? String(o[1]) : i === 2 ? pick(['0.9999', '0.99990000001', '1']) : pick(['0', '0.0', '1', '-0'])) : num();
    return caseMix('PARAMETER') + sp() + '[' + sp() + '"' + pick(names[i]) + '"' + sp() + ',' + sp() + v + sp() + ']';
  };
  const auth = () => caseMix(pick(['AUTHORITY', 'ID'])) + sp() + '[' + sp() + '"' + caseMix('EPSG') + '"' + sp() + ',' + sp() + pick(['"', '']) +
    pick(['6677', '2450', '30169', '10170', '11333', '11336', '4612', '9001', '0', '06677', '9'.repeat(rnd(400)), String(rnd(40000))]) + pick(['"', '']) + sp() + ']';
  const node = (d: number): string => {
    if (d > 3 || rnd(3) === 0) return pick([auth(), param(), caseMix('PROJECTION') + '["' + pick(['Transverse_Mercator', 'TRANSVERSE MERCATOR', 'Lambert']) + '"]',
      caseMix('METHOD') + sp() + '[' + sp() + '"' + pick(['Transverse Mercator', 'transverse_mercator']) + '"]', 'DATUM["' + pick(['D_JGD_2011', 'Tokyo', 'WGS_1984', 'JGD2024', 'x']) + '"]',
      'UNIT["Meter",1.0]', '"[(]"', '(', ')', ']']);
    const kw = pick(['PROJCS', 'PROJCRS', 'GEOGCS', 'GEOGCRS', 'GEODCRS', 'COMPD_CS', 'COMPOUNDCRS', 'PROJCSX', 'UNIT', 'PRIMEM']);
    const kids: string[] = [];
    for (let i = rnd(5); i > 0; i--) kids.push(node(d + 1));
    return caseMix(kw) + sp() + pick(['[', '(']) + sp() + '"' + NAMES() + '"' + (kids.length ? ',' + kids.join(sp() + ',') : '') + pick([']', ')', '']);
  };
  test('describe・zoneFromParams', () => {
    for (let i = 0; i < N * 3; i++) {
      const w = pick(['', '\ufeff', ' ', '\n']) + node(0) + pick(['', ' ', '\ufeff\u3000']);
      expect(Prj.describe(w), JSON.stringify(w)).toEqual(Ref.Prj.describe(w));
      expect(Prj.zoneFromParams(w), JSON.stringify(w)).toBe(Ref.Prj.zoneFromParams(w));
    }
  });
  test('投影の数値から系を決める (横メルカトルの WKT 1・WKT 2)', () => {
    const d = () => pick([0, 0, 0, 5e-7, -5e-7, 2e-6, -8e-6, 1e-9]);
    for (let i = 0; i < N * 2; i++) {
      const o = pick(RefPlane.PlaneCoords.ORIGIN);
      const p = (n: string, v: string) => (rnd(2) ? 'PARAMETER' : 'parameter') + '["' + n + '",' + v + ']';
      const w2 = rnd(2) === 0;
      const ps = [p(w2 ? 'Latitude of natural origin' : 'latitude_of_origin', String(o[0] + d())), p(w2 ? 'Longitude of natural origin' : 'central_meridian', String(o[1] + d())),
        p(w2 ? 'Scale factor at natural origin' : 'scale_factor', pick(['0.9999', '0.9999', '0.99990000000001', '0.9998'])), p('false_easting', pick(['0', '0.0', '-0', '1', 'x'])),
        p('false_northing', pick(['0', '0', '10'])), p('latitude_of_origin', pick(['', String(o[0])]))].filter(() => rnd(8) > 0);
      const w = 'PROJCS["' + NAMES() + '",' + (w2 ? 'METHOD["Transverse Mercator"]' : 'PROJECTION["' + pick(['Transverse_Mercator', 'Transverse Mercator', 'Mercator']) + '"]') + ',' + ps.join(',') +
        (rnd(3) ? '' : ',' + auth()) + ']';
      expect(Prj.describe(w), w).toEqual(Ref.Prj.describe(w));
      expect(Prj.zoneFromParams(w), w).toBe(Ref.Prj.zoneFromParams(w));
    }
  });
  test('zoneOfEpsg と原点の表', () => {
    for (let i = 0; i < N * 3; i++) {
      const e = pick([rnd(40000), 6669 + rnd(30) - 5, 2443 + rnd(30) - 5, 30161 + rnd(30), 10162 + rnd(20), 11319 + rnd(25), 6669.5, NaN, Infinity, -1, -0]);
      expect(zoneOfEpsg(e), String(e)).toEqual(RefPlane.zoneOfEpsg(e));
    }
    expect(PlaneCoords.ORIGIN).toEqual(RefPlane.PlaneCoords.ORIGIN);
  });
});

describe('巻き数と地物の選び方', () => {
  const c = () => rnd(4) === 0 ? pick([0, 5, 10, -5, 1e-300, NaN, Infinity]) : rnd(3) === 0 ? rnd(21) - 10 : (rnd(2000) - 1000) / 37;
  test('windingOf', () => {
    for (let i = 0; i < N * 3; i++) {
      const pts = Array.from({ length: rnd(8) }, () => ({ x: c(), y: c() }));
      const x = c(), y = c();
      expect(windingOf(pts, x, y)).toBe(Ref.windingOf(pts, x, y));
    }
  });
  test('ShpView.pick (線・点の近さ、面の内側、表示していない画層)', () => {
    const buf = (u8: Uint8Array) => u8.buffer.slice(u8.byteOffset, u8.byteOffset + u8.byteLength) as ArrayBuffer;
    for (let i = 0; i < N; i++) {
      const type = pick([1, 3, 5, 8, 13, 15, 25, 31]);
      const recs: ShpRec[] = [];
      for (let r = rnd(8); r > 0; r--) {
        if (rnd(10) === 0) { recs.push(null); continue; }
        if (type === 1) { recs.push([c(), c()]); continue; }
        const parts: Pt[][] = [];
        for (let p = 1 + rnd(3); p > 0; p--) {
          const n = rnd(7), pp: Pt[] = [];
          for (let q = 0; q < n; q++) pp.push([c(), c()]);
          if (pp.length > 2 && rnd(3)) pp.push([pp[0][0], pp[0][1]]);
          parts.push(pp);
        }
        recs.push(parts);
        if (rnd(4) === 0) recs.push(parts);   // 同じ形の記録 (面積・距離が同じときにどちらを選ぶか)
      }
      let doc;
      try { doc = ShpReader.parse(buf(makeShp(type, recs)), 's.shp'); } catch { continue; }
      const byRec = new Map<number, any[]>();
      for (const e of doc.entities()) { const k = Number(e.properties().handle); byRec.set(k, [...(byRec.get(k) || []), e]); }
      const base = type === 31 ? 31 : type % 10;
      const st = { byRec, base } as any, rs = { byRec, base };
      for (let q = 0; q < 8; q++) {
        const wx = c(), wy = c(), tol = pick([0, 0.5, 1, 3, 1e9]);
        const hide = rnd(4) === 0;
        const vis = (l: string) => !hide || l.length % 2 === 0;
        expect(ShpView.pick(st, wx, wy, tol, vis)).toBe(Ref.pick(rs, wx, wy, tol, vis));
      }
    }
  });
});

// KERNELS_SHP=フォルダー (; 区切り) で実物の .shp・.prj・.cpg・.dbf を比べる (見本はリポジトリに入れない)
describe.skipIf(!process.env.KERNELS_SHP)('実物', () => {
  test('.prj の読み・.dbf の文字コード・地物の選び方', async () => {
    const fs = await import('node:fs'), path = await import('node:path');
    const files: string[] = [];
    const walk = (d: string) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const f = path.join(d, e.name); if (e.isDirectory()) walk(f); else files.push(f); } };
    for (const d of String(process.env.KERNELS_SHP).split(';')) walk(d);
    let n = 0;
    for (const f of files) {
      const ext = path.extname(f).toLowerCase(), u8 = fs.readFileSync(f);
      if (ext === '.prj' || ext === '.cpg') {
        const t = new TextDecoder().decode(u8);
        expect(Prj.describe(t), f).toEqual(Ref.Prj.describe(t));
        expect(ShpEncoding.fromCpg(t), f).toBe(Ref.ShpEncoding.fromCpg(t));
        n++;
      } else if (ext === '.dbf' && u8.length > 32) {
        const s = u8.subarray(32, 32 + 65536);
        for (const c of [null, 'UTF-8', 'xx']) expect(ShpEncoding.resolve(c, u8[29], s), f).toEqual(Ref.ShpEncoding.resolve(c, u8[29], s));
        n++;
      } else if (ext === '.shp' && u8.length < 64 << 20) {
        let doc;
        try { doc = ShpReader.parse(u8.buffer.slice(u8.byteOffset, u8.byteOffset + u8.length) as ArrayBuffer, path.basename(f)); } catch { continue; }
        const byRec = new Map<number, any[]>();
        for (const e of doc.entities()) { const k = Number(e.properties().handle); byRec.set(k, [...(byRec.get(k) || []), e]); }
        const m = doc._shp!, base = m.shapeType === 31 ? 31 : m.shapeType % 10, st = { byRec, base } as any;
        const [x0, y0, x1, y1] = m.bbox, w = x1 - x0, h = y1 - y0;
        for (let q = 0; q < 40; q++) {
          const wx = x0 + w * rnd(1001) / 1000, wy = y0 + h * rnd(1001) / 1000, tol = Math.max(w, h) * pick([0, 1e-4, 1e-3, 1e-2]);
          expect(ShpView.pick(st, wx, wy, tol), f).toBe(Ref.pick(st, wx, wy, tol));
        }
        n++;
      }
    }
    console.log('実物', n, '個');
  }, 600000);
});
