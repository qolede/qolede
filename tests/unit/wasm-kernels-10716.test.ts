// @vitest-environment happy-dom
// 【追加 0.10716】DWG・DXF の地理的位置の座標系の見分け・GeoRSS の地点・接平面・図面の点 → 緯度経度 (rust/kernels/src/cs_name.rs の
// cad_geo_cs・cad_geo_rss・cad_geo_offset・cad_geo_pt) を、0.10715 までの TypeScript (tests/unit/ref/cad-geo-ts.ts) と比べる。
// CS-MAP の XML (大文字・小文字・空白・欠けた要素・別名・投影の数値・旧日本測地系)、WKT、名前、乱した字の並びで、種類・系・ラベル・訳が同じか、
// 地点と変換の値が 1 ビットも同じかを見る。回数は KERNELS_FUZZ (既定 3000)、種は KERNELS_SEED。
import { describe, expect, test } from 'vitest';
import { CadGeo } from '../../src/app/formats/geo/cad-geo';
import { CadGeo as Ref } from './ref/cad-geo-ts';

const FUZZ = Number(process.env.KERNELS_FUZZ || 3000);
let seed = Number(process.env.KERNELS_SEED || 10716) >>> 0;
const rnd = (n: number) => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return n <= 0 ? 0 : Math.floor((seed / 4294967296) * n); };
const pick = <T>(a: readonly T[]): T => a[rnd(a.length)]!;
const cas = (s: string) => (rnd(4) ? s : rnd(2) ? s.toUpperCase() : s.toLowerCase());
const sp = () => pick(['', '', ' ', '\n  ', '\t', '\u3000', '\uFEFF']);
const NAMES = ['X1', 'JGD2011-09', 'Japan-Zone9', 'JAPAN_IX', 'japan 13', 'Japan Zone 25', 'JapanZone-7x', 'Tokyo-Japan-IX', 'TokyoJGD', 'JGD2011 / Japan Plane Rectangular CS IX',
  '平面直角座標系 第９系', 'LL84', 'UTM54N', '', 'Japan-XIX', 'japan_zone_iv', 'japanVII', 'Japan-20', 'Japan-0', 'Japan-1a', 'a\uD800b', 'é'];
const DATUM = ['JGD2011', 'Tokyo', 'TOKYO-Grid', 'WGS84', '', 'JGD2000'];
const PARAM_NAMES = ['Latitude of natural origin', 'Latitude of origin', 'Longitude of natural origin', 'Central Meridian', 'longitude of origin', 'Scale factor at natural origin',
  'Scale Factor', 'False easting', 'False northing', 'Other'];
const VALS = ['36', '33', '139.833333333333', '139.8333333333333', '129.5', '0.9999', '0.99990000000001', '0', '1', '-0', ' 0 ', '1e-12', 'x', '０', '0x0', ''];
function param(): string {
  const n = pick(PARAM_NAMES);
  return `<${cas('ParameterValue')}>${sp()}<${cas('OperationParameterId')}>${rnd(5) ? n : n.replaceAll(' ', '\u3000')}</${cas('OperationParameterId')}>${sp()}<${cas('Value')}${pick(['', ' uom="degree"', '/'])}>${pick(VALS)}</${cas('Value')}></ParameterValue>`;
}
function zone9(): string[] {
  const lon = pick(['139.833333333333', '139.8333333333333', '130', '139.833333333333']);
  return [`<ParameterValue><OperationParameterId>Latitude of natural origin</OperationParameterId><Value uom="degree">${pick(['36', '36.0000000001', '33'])}</Value></ParameterValue>`,
    `<ParameterValue><OperationParameterId>${pick(['Longitude of natural origin', 'Central Meridian'])}</OperationParameterId><Value>${lon}</Value></ParameterValue>`,
    `<ParameterValue><OperationParameterId>${pick(['Scale factor at natural origin', 'ScaleFactor'])}</OperationParameterId><Value>${pick(['0.9999', '0.9996'])}</Value></ParameterValue>`,
    `<ParameterValue> <OperationParameterId>False easting</OperationParameterId> <Value>${pick(['0', '500000', 'x'])}</Value></ParameterValue>`];
}
function xml(): string {
  const kind = pick(['Projected', 'Geographic', 'projected', 'PROJECTED', 'Projectedx', 'Other']);
  const parts: string[] = [];
  if (rnd(3)) parts.push(`<${cas('Name')}${pick(['', ' a="1"', '\t'])}>${sp()}${pick(NAMES)}${sp()}</${cas('Name')}>`);
  if (rnd(2)) parts.push(`<Description>${pick(['Japan Plane Rectangular CS VII', '第 3 系', '', 'desc', 'Japan-5'])}</Description>`);
  if (rnd(2)) parts.push(`<DatumId>${pick(DATUM)}</DatumId>`);
  if (rnd(3)) parts.push(`<Conversion><Projection><${cas('OperationMethodId')}>${pick(['Transverse Mercator', 'TransverseMercator', 'transverse  mercator', 'Lambert', ''])}</OperationMethodId>`);
  if (rnd(2)) parts.push(...zone9());
  for (let i = rnd(4); i > 0; i--) parts.push(param());
  const alias = () => `<${cas('Alias')}${pick([' ', '  ', ''])}id="${pick(['6677', '6669', '4326', '4301', '30169', '2443', '0', '007', '99999999999999999999999', ''])}"${pick([' ', ''])}type="${pick(['CoordinateSystem', 'coordinatesystem', 'Datum'])}"${sp()}>${pick(['<Namespace>EPSG Code</Namespace>', 'epsg', 'x', ''])}</${cas('Alias')}>`;
  const body = parts.sort(() => rnd(3) - 1).join(sp());
  const close = rnd(6) ? kind : pick(['Geographic', 'Projected']);
  let s = `${pick(['', '<?xml version="1.0"?>\n'])}<Dictionary>${rnd(4) ? '' : alias()}<${kind}CoordinateSystem${pick(['', ' id="X1"', 'X'])}>${body}</${close}CoordinateSystem>`;
  for (let i = rnd(3); i > 0; i--) s += alias();
  return s + (rnd(5) ? '</Dictionary>' : '');
}
const WKTS = ['PROJCS["JGD2011 / Japan Plane Rectangular CS IX",GEOGCS["JGD2011",DATUM["Japanese_Geodetic_Datum_2011"]],AUTHORITY["EPSG","6677"]]',
  'PROJCS["Tokyo / Japan Plane Rectangular CS IX",GEOGCS["Tokyo",DATUM["Tokyo"]],AUTHORITY["EPSG","30169"]]', 'GEOGCS["WGS 84",DATUM["WGS_1984"]]', 'projcs ["x"]', 'PROJCRS[',
  'PROJCS["WGS 84 / UTM zone 54N",GEOGCS["WGS 84"]]', 'COMPD_CS["a"]'];
const TOKS = ['Japan', ' ', 'Plane Rectangular CS ', 'IX', '9', '第', '系', 'Tokyo', 'JGD2011', '<', '>', '</Name>', '<Name>', '"', '[', 'PROJCS', '\uFEFF', '\u3000', 'Ⅸ', 'zone', '-'];
function def(): string {
  switch (rnd(6)) {
    case 0: case 1: case 2: return xml();
    case 3: return sp() + pick(WKTS);
    case 4: return pick(['', ' ', '\uFEFF', 'JGD2011 Japan Plane Rectangular CS IX', 'Tokyo 第 9 系', '平面直角座標系 VII', 'UTM', 'JGD2011 第10系', '\uFEFF Tokyo Japan Plane Rectangular CS II ']);
    default: { let t = ''; for (let i = rnd(12); i > 0; i--) t += pick(TOKS); return t; }
  }
}
const NUM = () => pick(['35.5', '-35', '91', '1e1', '1E+1', '.5', '1.2.3', '-.', '139', '180.0', '-180.0001', '3e', '+3', '0x10']);
function rss(): string {
  const t = `${pick(['', 'x', '<georss:point>1 2'])}<${cas('georss:point')}>${sp()}${NUM()}${pick([' ', ',', ', ', ' ,\t', '', ';'])}${NUM()}${sp()}</${cas('georss:point')}>`;
  return rnd(8) ? t : t.slice(0, rnd(t.length));
}
const same = (a: unknown, b: unknown) => expect(Object.is(a, b) || JSON.stringify(a) === JSON.stringify(b)).toBe(true);

describe('0.10716 地理的位置の座標系 (Rust と前の TypeScript)', () => {
  test('座標系の定義の見分け', () => {
    for (let t = 0; t < FUZZ; t++) {
      const d = def();
      expect(CadGeo.cs(d), JSON.stringify(d)).toEqual(Ref.cs(d));
    }
  });
  test('GeoRSS の地点', () => {
    for (let t = 0; t < FUZZ; t++) { const r = rss(); expect(CadGeo.rssPoint(r), JSON.stringify(r)).toEqual(Ref.rssPoint(r)); }
  });
  test('接平面と変換の値', () => {
    const f = () => pick([0, 1, -1, 35.68, 139.7, 1e6, -2e5, 0.001, 90, 180, 89.999, NaN, Infinity, Math.random() * 400 - 200]);
    for (let t = 0; t < FUZZ; t++) {
      const [a, b, n, e] = [f(), f(), f() * 1000, f() * 1000];
      same(CadGeo.offset(a, b, n, e), Ref.offset(a, b, n, e));
      const g = { cs: pick([xml(), WKTS[0]!, 'Tokyo 第 9 系', 'GEOGCS["WGS 84"]', 'UTM', 'JGD2011 第10系']), rss: rss(), north: [f() / 100, f() / 100], hScale: pick([1, 0.001, f()]),
        design: [f(), f()], ref: [f(), f()] } as never;
      const x1 = CadGeo.transform(g), x0 = Ref.transform(g);
      expect({ ...x1, conv: 0 }).toEqual({ ...x0, conv: 0 });
      if (x1.ok && x0.ok) for (let i = 0; i < 4; i++) { const x = f() * 10, y = f() * 10; same(x1.conv(x, y), x0.conv(x, y)); }
    }
  });
});
