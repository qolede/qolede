// @vitest-environment happy-dom
// 【追加 0.11972】画面に出す形・画素の小さな計算 (rust/kernels の view_calc.rs) が、0.11951 までの TypeScript (tests/unit/ref/view-11972) と
// 1 ビットまで同じかを、乱数の入力で比べる。回数は KERNELS_FUZZ (既定 300)、種は KERNELS_SEED
import { describe, expect, test, vi } from 'vitest';
import { Bounds2D, CadArc, CadCircle, CadLine, CadPoint, CadPolyline, CadText, EntityProperties, Point2D } from '../../src/cad-engine/index';
import type { CadEntity } from '../../src/cad-engine/index';
import { SxfAttrPick, type SxfAttrGroup } from '../../src/cad-engine/sxf-attr-pick';
import { SxfRasterView } from '../../src/app/formats/cad/sxf-raster';
import { CadEarlyThumb } from '../../src/app/shell/thumbnails';
import { wavCols, waveColumns } from '../../src/app/shell/thumb-extra';
import { LandXmlDraw } from '../../src/app/formats/landxml/landxml-draw';
import { mapTins } from '../../src/app/formats/landxml/landxml-gl';
import { ShpView } from '../../src/app/formats/geo/shapefile-view';
import { GeoMap } from '../../src/app/formats/geo/geo-map';
import { DmView, dmShapes } from '../../src/app/formats/geo/dm-view';
import { iosElem, iosPlace } from '../../src/ios/convert';
import * as R from './ref/view-11972/view';
import * as RI from './ref/view-11972/ios-convert';

const N = Number(process.env.KERNELS_FUZZ || 300);
let seed = Number(process.env.KERNELS_SEED || 11972) >>> 0;
const next = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 4294967296; };
const rnd = (n: number) => Math.floor(next() * n);
const pick = <T,>(a: readonly T[]): T => a[rnd(a.length)]!;
const arr = <T,>(n: number, f: (i: number) => T): T[] => Array.from({ length: n }, (_, i) => f(i));
const num = () => pick([() => (next() - 0.5) * 1000, () => rnd(20) - 10, () => rnd(40) / 4, () => next() * 1e6, () => 0, () => -0.00001])();
class FakeImage { data: Uint8ClampedArray; width: number; height: number;
  constructor(a: Uint8ClampedArray | number, w: number, h?: number) { if (typeof a === 'number') { this.width = a; this.height = w; this.data = new Uint8ClampedArray(a * w * 4); } else { this.data = a; this.width = w; this.height = h!; } } }
vi.stubGlobal('ImageData', FakeImage);
const eq = (a: unknown, b: unknown, why = '') => expect(a, why).toStrictEqual(b);   // toStrictEqual は -0 と 0 も分ける

describe('画素', () => {
  test('透かし・縮小画像の縮め', () => {
    for (let r = 0; r < N; r++) {
      const w = 1 + rnd(40), h = 1 + rnd(40), px = Uint8ClampedArray.from({ length: w * h * 4 }, () => pick([0, 255, rnd(256)]));
      const a = px.slice(), b = px.slice();
      SxfRasterView.maskFrom(a); R.Px.maskFrom(b); eq(a, b);
      const s = 1 + rnd(70), x = CadEarlyThumb.fit({ width: w, height: h, rgba: px }, s), y = R.Px.fit({ width: w, height: h, rgba: px }, s);
      eq([...x.data], [...y.data], w + 'x' + h + ' → ' + s);
    }
  });
});
describe('音の波形', () => {
  test('列ごとの高低と、描く幅に減らす所', () => {
    for (let r = 0; r < N; r++) {
      const n = r === 0 ? 3_000_000 : pick([0, 1, 5, rnd(3000), rnd(3000)]), cols = pick([1, 16, 512]), ch = Float32Array.from({ length: n }, () => rnd(99) ? (next() * 2 - 1) * 0.6 : pick([NaN, 0, 1, -1]));
      const a = wavCols(ch, cols), b = R.wavCols(ch, cols); eq(a, b);
      const m = 1 + rnd(200), x = waveColumns(a, m), y = R.waveColumns(b, m);
      eq([[...x.lo], [...x.hi], x.g], [[...y.lo], [...y.hi], y.g]);
    }
  });
});
describe('LandXML', () => {
  test('大きな面の頂点', () => {
    for (let r = 0; r < N; r++) {
      const n = rnd(60), v = arr(n * 3, i => i % 3 === 2 && rnd(9) === 0 ? NaN : num()), f = arr(rnd(20) * 3, () => rnd(n || 1));
      const size = pick([7, 64, 1000]);   // 塊の大きさ (3 の倍数でないときも)
      const chunks = <T extends Float64Array | Uint32Array>(all: T) => ({ n: all.length, get: (i: number) => all[i]!, all: () => all.slice() as T, each: (g: (p: T, at: number) => void) => { for (let i = 0; i < all.length; i += size) g(all.subarray(i, i + size) as T, i); } });
      const t = { pts: chunks(Float64Array.from(v)), faces: chunks(Uint32Array.from(f)), n, skipped: 0 }, org: [number, number] = [num(), num()], z = num();
      eq(LandXmlDraw.toGl(t as never, org, z), R.toGl(t, org, z));
    }
  });
  test('小さな面の辺と頂点・線形の高さと範囲 (文書から)', () => {
    let withLine = 0;
    for (let r = 0; r < N; r++) {
      const surf = arr(rnd(4), () => {
        const n = rnd(20), ids = arr(n, i => pick([String(i + 1), String(i + 1), 'p' + rnd(9), String(1 + rnd(20))]));
        return { pts: ids.map(id => ({ id, p: [num(), num()] as [number, number], z: rnd(9) ? num() : NaN })), faces: arr(rnd(25), () => arr(3, () => rnd(9) && n ? pick(ids) : 'x' + rnd(4))) };
      });
      const cg = arr(rnd(4), i => ({ i, p: [num(), num()], z: rnd(3) ? num() : null }));
      const st = pick([0, 100, 12.5]), nl = 2 + rnd(6);
      let cx = 0; const line = arr(nl, () => [num(), (cx += next() * 100)]);
      const prof = arr(rnd(7), () => [st + pick([next() * 400, rnd(5) * 50]), num()]);
      const xml = '<?xml version="1.0"?><LandXML>' + '<CgPoints>' + cg.map(c => `<CgPoint name="c${c.i}">${c.p.join(' ')}${c.z === null ? '' : ' ' + c.z}</CgPoint>`).join('') + '</CgPoints><Surfaces>' +
        surf.map(s => '<Surface name="s"><Definition surfType="TIN"><Pnts>' + s.pts.map(p => `<P id="${p.id}">${p.p[1]} ${p.p[0]}${Number.isNaN(p.z) ? '' : ' ' + p.z}</P>`).join('') + '</Pnts><Faces>' + s.faces.map(f => '<F>' + f.join(' ') + '</F>').join('') + '</Faces></Definition></Surface>').join('') + '</Surfaces>' +
        `<Alignments><Alignment name="A" staStart="${st}"><CoordGeom>` + line.slice(1).map((p, i) => `<Line><Start>${line[i]!.join(' ')}</Start><End>${p.join(' ')}</End></Line>`).join('') + '</CoordGeom>' +
        (prof.length ? '<Profile><ProfAlign name="p">' + prof.map(p => `<PVI>${p.join(' ')}</PVI>`).join('') + '</ProfAlign></Profile>' : '') + '</Alignment></Alignments></LandXML>';
      const m = LandXmlDraw.read(new DOMParser().parseFromString(xml, 'application/xml'));
      const S = surf.map(s => s.pts), F = surf.map(s => s.faces), nP = S.reduce((s, p) => s + p.length, 0);
      expect(m.tinPts, xml).toBe(nP);
      const o = R.smallTin(S, F, m.org, nP > 0, nP > 0);
      eq(m.tin, o.tin); eq(m.gl, o.gl); eq(m.glZ, o.glZ);
      if (nP) eq(m.zBase, o.zBase);
      eq(LandXmlDraw.scene(m), R.scene(m));
      if (LandXmlDraw.scene(m).lines.some(l => l.z)) withLine++;
    }
    expect(withLine).toBeGreaterThan(N / 3);
  });
  test('地図に重ねる位置', () => {
    for (let r = 0; r < N / 3; r++) {
      const zone = 1 + rnd(19), w = pick([1, 500, 30000]) * (0.2 + next()), h = pick([1, 500, 30000]) * (0.2 + next()), org: [number, number] = [num() * 10, num() * 10], n = 1 + rnd(200);
      const pos = Float32Array.from({ length: n * 3 }, (_, i) => i % 3 === 0 ? next() * w * 1.1 : i % 3 === 1 ? -next() * h * 1.1 : num());
      const s = { org, box: { w, h, z0: 0, z1: 1 }, zone, tins: [{ pos, idx: new Uint32Array(3), zmin: 0, zmax: 1, nPts: n, nTri: 1 }] };
      const a = mapTins(s, zone), b = new R.MapPos(s);
      eq([a.m0, a.secLat, a.tins], [b.m0, b.secLat, b.tins]);
    }
    expect(() => mapTins({ org: [0, 0], box: { w: 1, h: 1, z0: 0, z1: 1 }, tins: [] }, 20)).toThrow(TypeError);
  });
});
describe('Shapefile・IFC・GeoJSON', () => {
  test('Shapefile の 3D の場面', () => {
    for (let r = 0; r < N; r++) {
      const p = () => [num(), num(), num()], geo = rnd(2) === 0;
      const d = { lines: arr(rnd(4), () => arr(rnd(5), p)), tris: arr(rnd(4) * 3 + (rnd(9) ? 0 : 1), p), pts: arr(rnd(4), p) };
      eq(ShpView.scene3d(d, geo), R.scene3d(d, geo));
    }
  });
  test('IfcOpenShell の物', () => {
    for (let r = 0; r < N; r++) {
      const nV = 1 + rnd(12), coord = arr(16, i => i % 5 === 0 ? 1 : rnd(3) ? 0 : num()), verts = arr(nV * 3, () => pick([num(), rnd(3)])), nT = rnd(20);
      const mats = arr(rnd(4), () => ({ rgb: pick([null, arr(3, () => next()), arr(3, () => next() * 3 - 1), [0.5]]), transparency: pick([0, 0, next(), 1, 2, -1]) }));
      const args = [7, verts, arr(nT * 3, () => rnd(nV + (rnd(9) ? 0 : 3))), arr(rnd(4) ? nT : rnd(nT + 1), () => rnd(6) - 1), mats, coord] as const;
      eq(iosElem(...args), RI.iosElem(...args));
      const [x, y, z] = [num(), num(), num()];
      eq(iosPlace(coord, x, y, z), RI.iosPlace(coord, x, y, z));
    }
  });
  test('平面直角座標の GeoJSON', () => {
    for (let r = 0; r < N; r++) {
      const zone = 1 + rnd(19), pt = (): unknown => rnd(20) === 0 ? pick<unknown>([null, 5, ['a', 1], [1], [1e9, 2]]) : [next() * 60000 - 30000, next() * 60000 - 30000, ...(rnd(4) ? [] : [next(), 'm'])];
      const g = (d = 0): unknown => pick<() => unknown>([() => ({ type: 'Point', coordinates: pt() }), () => ({ type: 'LineString', coordinates: arr(rnd(5), pt) }), () => ({ type: 'MultiPolygon', coordinates: arr(rnd(3), () => arr(rnd(3), () => arr(rnd(5), pt))) }),
        () => null, () => ({ type: 'Point' }), () => d < 3 ? { type: 'GeometryCollection', geometries: rnd(9) ? arr(rnd(4), () => g(d + 1)) : 3 } : null])();
      const doc = { type: 'FeatureCollection', crs: { type: 'name', properties: { name: 'EPSG:' + (6668 + zone) } }, features: arr(rnd(6), i => ({ type: 'Feature', properties: { i }, geometry: g() })) }, swap = rnd(2) === 0;
      const { toLL, outside } = R.toLLOf(zone, { swap });
      const want = doc.features.map(f => ({ ...f, geometry: oldMap(f.geometry, toLL) }));
      const c = GeoMap.fromGeoJson(JSON.stringify(doc), { swap });
      eq(JSON.parse(JSON.stringify(c.features)), JSON.parse(JSON.stringify(want)));
      eq(c.plane, { auto: zone, need: false, outside: outside() });
    }
  });
});
/** 0.11951 の mapCoords (変わっていない) */
function oldMap(g: any, f: (a: number[]) => number[] | null, depth = 0): any {
  if (!g || typeof g !== 'object' || depth > 32) return g;
  if (g.type === 'GeometryCollection') return Array.isArray(g.geometries) ? { ...g, geometries: g.geometries.map((x: any) => oldMap(x, f, depth + 1)) } : g;
  const walk = (x: any, d: number): any => {
    if (Array.isArray(x) && x.length >= 2 && typeof x[0] === 'number' && typeof x[1] === 'number') return f(x);
    if (!Array.isArray(x) || d >= 4) return x;
    return x.map(y => walk(y, d + 1)).filter(y => y !== null);
  };
  const c = walk(g.coordinates, 0);
  return c === null ? null : { ...g, coordinates: c };
}
/** でたらめな図形 */
function entity(k: number, layer: string, at: () => Point2D): CadEntity {
  const p = new EntityProperties(String(k), layer, null as never, '', 0), c = at(), r = next() * 30;
  return pick<() => CadEntity>([
    () => new CadLine(c, at(), p), () => new CadCircle(c, r, p), () => new CadArc(c, r, rnd(8) * 45, pick([rnd(8) * 45, next() * 360]), p), () => new CadPoint(c, p),
    () => new CadPolyline(arr(rnd(7), () => new CadPolyline.Vertex(at())), rnd(2) === 0, p), () => new CadPolyline(arr(3 + rnd(5), () => new CadPolyline.Vertex(at())), true, p),
    () => new (CadText as unknown as new (...a: unknown[]) => CadEntity)(c, 2, '字', 0, 1, '', 0, 0, null, p),
  ])();
}
describe('DM・SXF', () => {
  test('DM を地図に重ねる形・押した要素', () => {
    let hit = 0;
    for (let r = 0; r < N; r++) {
      const zone = pick([null, 1 + rnd(19), 9]), far = rnd(6) === 0 ? 3e6 : 0, at = () => new Point2D(next() * 200 + (rnd(9) ? 0 : far), next() * 200);
      const n = 1 + rnd(12), elems = arr(n, () => ({ t: pick(['E1', 'E1', 'E2', 'E5']) })), ents = arr(n * 2, () => entity(pick([rnd(n), rnd(n), n + 3]), pick(['a', 'b', 'c']), at));
      const a = dmShapes(ents, elems as never, zone), b = R.dmShapes(ents, { elems }, { kind: 'plane' }, zone);
      eq(a, b);
      const byElem = new Map<number, CadEntity[]>();
      for (const e of ents) { const k = Number(e.properties().handle); byElem.set(k, (byElem.get(k) || []).concat(e)); }
      const st = { byElem, meta: { elems } };
      for (let q = 0; q < 10; q++) {
        const p = at(), tol = pick([0.5, 5, 30]), vis = pick([() => true, (l: string) => l !== 'a', () => false]);
        const x = DmView.pick(st as never, p.x, p.y, tol, vis);
        eq(x, R.dmPick(st, p.x, p.y, tol, vis));
        if (x >= 0) hit++;
      }
    }
    expect(hit).toBeGreaterThan(N);
  });
  test('SXF の属性のグループを押して選ぶ', () => {
    let hit = 0;
    for (let r = 0; r < N; r++) {
      const at = () => new Point2D(rnd(100) / 2, next() * 50);
      const groups = arr(rnd(6), (): SxfAttrGroup => { const ents = arr(1 + rnd(5), i => entity(i, 'x', at)); const bs = ents.map(e => e.bounds()).filter(b => Number.isFinite(b.minX)); return { attr: null as never, ents, box: bs.length ? bs.reduce((s, b) => s.expand(b)) : new Bounds2D(0, 0, 1, 1), parent: null }; });
      for (let q = 0; q < 10; q++) {
        const p = at(), tol = pick([0.5, 3, 20]), a = SxfAttrPick.pick(groups, p.x, p.y, tol), b = R.SxfAttrPick.pick(groups as never, p.x, p.y, tol);
        expect(a === null ? -1 : groups.indexOf(a)).toBe(b === null ? -1 : groups.indexOf(b as never));
        if (a) hit++;
      }
    }
    expect(hit).toBeGreaterThan(N);
  });
});
