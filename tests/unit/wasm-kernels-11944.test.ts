// 【追加 0.11944】図形の並びから計算する小さな処理 (rust/kernels/src/cad_flat.rs) を、0.11943 までの TypeScript (tests/unit/ref/cad-11944/) と比べる。
// スプライン・DGN と DWF の曲線と楕円・測るときの線の形・地図に重ねる線・見比べる線分・図枠・新旧の比べを、乱数の図形 (数でない値・大きな値・-0 も) で。
// 回数は KERNELS_FUZZ (既定 400)、種は KERNELS_SEED
import { describe, expect, test } from 'vitest';
import * as M from '../../src/cad-engine/common/model';
import { CadBlock, CadDocument, CadLayer, CadColor, EntityProperties, Point2D, SplineEvaluator } from '../../src/cad-engine/index';
import * as Curves from '../../src/cad-engine/common/curves';
import * as Pick from '../../src/cad-engine/common/pick';
import * as Paper from '../../src/cad-engine/dcz/paper';
import { CadGeo, GEO_AS_IS, SxfGeo } from '../../src/app/formats/geo/cad-geo';
import { findFrames } from '../../src/app/formats/cad/cad-frames';
import { diffEntities } from '../../src/app/formats/cad/cad-diff';
import { SplineEvaluator as RSpline } from './ref/cad-11944/transform';
import * as RCurves from './ref/cad-11944/cad-curves';
import * as RPick from './ref/cad-11944/cad-pick';
import * as RPaper from './ref/cad-11944/dcz-paper';
import { CadGeo as RGeo } from './ref/cad-11944/cad-geo';
import { findFrames as rFrames } from './ref/cad-11944/cad-frames';
import { diffEntities as rDiff } from './ref/cad-11944/cad-diff';

const N = Number(process.env.KERNELS_FUZZ || 400);
let seed = Number(process.env.KERNELS_SEED || 11944) >>> 0;
const rnd = (n: number) => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return Math.floor((seed / 4294967296) * n); };
const pick = <T>(a: readonly T[]): T => a[rnd(a.length)]!;
let odd = 200;   // 数でない値などを混ぜる割合 (1 / odd)
const ODD = [NaN, Infinity, -Infinity, 1e300, -0, 0, 1e-300];
const v = (s = 100) => (rnd(odd) ? (rnd(3) ? (rnd(20001) - 10000) * s / 10000 : rnd(11) - 5) : pick(ODD));
const pt = (s?: number) => new Point2D(v(s), v(s));
const P = () => EntityProperties.of('0', pick(['0', 'A', 'B', '見えない', '']), '#000000', pick(['CONTINUOUS', 'DASHED']), 0.25);
const deg = () => pick([0, 90, 180, 270, 360, -90, 45, 720, rnd(3600) / 10, v(400)]);
const bits = (x: unknown): unknown => JSON.stringify(x, (_, q) => (typeof q === 'number' ? (Object.is(q, -0) ? '-0' : String(q)) : q instanceof Map ? [...q] : ArrayBuffer.isView(q) ? Array.from(q as Float64Array) : q));
const poly = () => new M.CadPolyline(Array.from({ length: rnd(8) }, () => new M.CadPolyline.Vertex(pt(), rnd(3) ? 0 : pick([1, -1, 0.5, 1e-11, 1e9, v(2)]))), rnd(2) === 1, P());
function spline() {
  const n = pick([0, 1, 2, 3, 4, 5, 9, 30]), dg = pick([1, 2, 3, 3, 3, 4, 10, 0, 11, 2.5]), k: number[] = [];
  let t = 0;
  for (let i = 0; i < n + dg + 1 - (rnd(12) ? 0 : 1); i++) { k.push(rnd(40) ? t : v()); if (rnd(4)) t += rnd(5) / 2; }
  const s = new M.CadSpline(dg, 0, k, Array.from({ length: n }, () => pt()), rnd(4) ? [] : Array.from({ length: rnd(5) }, () => pt()), P());
  if (rnd(3) === 0) s.weights = Array.from({ length: rnd(5) ? n : n + 1 }, () => pick([1, 2, 0.5, 0, v()]));
  return s;
}
function ent(): M.CadEntity {
  const k = rnd(13);
  if (k < 2) return new M.CadLine(pt(), pt(), P());
  if (k < 4) return poly();
  if (k === 4) return new M.CadCircle(pt(), v(), P());
  if (k === 5) return new M.CadArc(pt(), v(), deg(), deg(), P(), rnd(2) === 1);
  if (k === 6) return new M.CadEllipse(pt(), pt(), v(1), pick([0, v(7)]), pick([2 * Math.PI, v(7)]), P());
  if (k === 7) return spline();
  if (k === 8) return new M.CadSolid(pt(), pt(), pt(), pt(), P());
  if (k === 9) return new M.CadText(pt(), rnd(20) / 4, pick(['ABC', '図面', '']), deg(), 1, '', 0, 0, null, P());
  if (k === 10) return new M.CadPoint(pt(), P());
  if (k === 11) return new M.CadHatch(Array.from({ length: rnd(3) }, () => Array.from({ length: rnd(5) }, () => pt())), 1, 'SOLID', 0, 1, P());
  return new M.CadInsert(pick(['B1', 'B2', '無い']), pt(), pick([1, 2, -1]), pick([1, 2, -1]), pick([0, 90, 30]), P());
}
const ents = (n: number) => Array.from({ length: n }, ent);
const doc = () => new CadDocument({}, { '0': new CadLayer('0', CadColor.byIndex(7)), 見えない: new CadLayer('見えない', CadColor.byIndex(1), false) },
  { B1: new CadBlock('B1', new Point2D(0, 0), ents(3).filter(e => !(e instanceof M.CadInsert))), B2: new CadBlock('B2', new Point2D(1, 1), ents(3)) }, ents(rnd(25)), [], {});
const run = (f: () => unknown) => { try { return bits(f()); } catch (e) { return 'E:' + (e as Error).constructor.name; } };

describe('0.11944 図形の並びからの計算 (Rust と前の TypeScript)', () => {
  test('スプライン', () => {
    const kinds = new Set<number>();
    for (let i = 0; i < N; i++) { const s = spline(), a = RSpline._evaluateUncached(s), b = SplineEvaluator._evaluateUncached(s); kinds.add(b.length > 60 ? 2 : b.length ? 1 : 0); expect(bits(b), 'seed ' + seed).toBe(bits(a)); }
    expect(kinds.size).toBe(3);
  }, 60000);
  test('DGN・DWF の曲線と楕円', () => {
    const kinds: Record<string, number> = {};
    for (let i = 0; i < N * 5; i++) {
      const p = Array.from({ length: rnd(12) }, () => [v(), v()] as [number, number]);
      expect(run(() => Curves.cadCurvePoints(p)), 'seed ' + seed).toBe(run(() => RCurves.cadCurvePoints(p)));
      const ux = v(), uy = v(), r = pick([1, 1, 2, -1, 0.5]);
      const g = { c: [v(), v()] as [number, number], ux, uy, vx: rnd(4) ? -uy * r : v(), vy: rnd(4) ? ux * r : v(), start: deg(), sweep: deg() };
      if (Math.abs(g.sweep) > 1e4) continue;
      expect(bits(Curves.cadEllipsePoints(g)), 'seed ' + seed).toBe(bits(RCurves.cadEllipsePoints(g)));
      const pr = P(), a = RCurves.cadEllipseEntity(g, pr), b = Curves.cadEllipseEntity(g, pr);
      kinds[a?.constructor.name ?? 'null'] = (kinds[a?.constructor.name ?? 'null'] || 0) + 1;
      expect([b?.constructor.name, bits(b)], 'seed ' + seed).toEqual([a?.constructor.name, bits(a)]);
    }
    expect(Object.keys(kinds).length).toBeGreaterThanOrEqual(4);
  }, 60000);
  test('測るときの線の形', () => {
    let cut = 0;
    for (let i = 0; i < N; i++) {
      const max = pick([5, 50, 500, 1e6, 1e6]), a = new RPick.PieceSet(max), b = new Pick.PieceSet(max), es = ents(rnd(30)), inner = ents(4);
      if (rnd(2)) { const dm = new M.CadDimension(pick(['D', '無い']), pt(), pt(), pick([0, 1]), '', pick([0, 90]), P()); dm.fp1 = pick([null, pt()]); dm.fp2 = pick([null, pt()]); es.splice(rnd(es.length + 1), 0, dm as unknown as M.CadEntity); }
      const f = pick([1, 1000, 0.5]), be = (n: string) => (n === 'D' ? inner : null), see = rnd(2);
      for (const e of es) { RPick.addEntityPieces(a, e, f, be); Pick.addEntityPieces(b, e, f, be); if (see) expect(b.truncated).toBe(a.truncated); }
      expect([b.n, b.truncated], 'seed ' + seed).toEqual([a.n, a.truncated]);
      expect(bits(b.d.slice(0, b.n * 8)), 'seed ' + seed).toBe(bits(a.d.slice(0, a.n * 8)));
      expect(b.ents.length).toBe(a.ents.length);
      expect(b.ents.every((e, q) => e === a.ents[q])).toBe(true);
      if (a.truncated) cut++;
    }
    expect(cut).toBeGreaterThan(5);
  }, 60000);
  test('地図に重ねる線', () => {
    let cut = 0, skipped = 0, outside = 0;
    for (let i = 0; i < N; i++) {
      const d = doc(), max = pick([10, 100, 1e5, 1e5]), as = rnd(4);
      let conv = GEO_AS_IS;
      if (as === 1) conv = SxfGeo.conv(1 + rnd(19));
      else if (as > 1) {
        const xml = '<Dictionary><ProjectedCoordinateSystem id="JGD2011-' + pick(['02', '09']) + '"><Name>JGD2011 / Japan Plane Rectangular CS ' + pick(['II', 'IX']) + '</Name></ProjectedCoordinateSystem></Dictionary>';
        const t = CadGeo.transform({ cs: xml, rss: '<georss:point>36 138</georss:point>', ver: 3, type: 2, design: [v(), v()], ref: [v(1e5), v(1e5)], north: [0.1, 0.99], hScale: pick([1, 0.001]), hUnits: 1 } as never);
        if (t.ok) conv = t.conv;
      }
      const a = RGeo.lines(d, conv, max), b = CadGeo.lines(d, conv, max);
      expect(bits(b), 'seed ' + seed).toBe(bits(a));
      if (a.cut) cut++; if (a.skipped) skipped++; if (a.outside) outside++;
    }
    expect(Math.min(cut, skipped, outside)).toBeGreaterThan(5);
  }, 60000);
  test('見比べる線分', () => {
    for (let i = 0; i < N; i++) { const es = ents(rnd(20)); expect(run(() => Paper.segments(es)), 'seed ' + seed).toBe(run(() => RPaper.segments(es))); }
  }, 60000);
  test('図枠', () => {
    const got = new Set<number>();
    for (let i = 0; i < N; i++) {
      const es: M.CadEntity[] = [], n = 1 + rnd(5), w = 42000, h = 29700, how = rnd(3);
      const L = (a: number, b: number, c: number, d: number) => { const j = () => (rnd(20) ? 0 : rnd(40) - 20); es.push(new M.CadLine(new Point2D(a + j(), b + j()), new Point2D(c + j(), d + j()), P())); };
      for (let q = 0; q < n; q++) {
        const x = (q % 3) * w * 1.1, y = -Math.floor(q / 3) * h * 1.2, ww = rnd(12) ? w : w * 2, xy = [[x, y], [x + ww, y], [x + ww, y + h], [x, y + h]];
        if (how === 0 || rnd(6) === 0) for (let s = 0; s < 4; s++) L(xy[s]![0]!, xy[s]![1]!, xy[(s + 1) % 4]![0]!, xy[(s + 1) % 4]![1]!);
        else { const cl = rnd(3) > 0, vs = (cl && rnd(2) ? xy : [...xy, xy[0]!]).map(c => new M.CadPolyline.Vertex(new Point2D(c[0]!, c[1]!), rnd(60) ? 0 : 0.3)); es.push(new M.CadPolyline(vs, cl, P())); }
        for (let s = rnd(5) ? 20 : 5; s > 0; s--) { const cx = x + 100 + rnd(w - 200), cy = y + 100 + rnd(h - 200); es.push(pick([() => new M.CadCircle(new Point2D(cx, cy), 5, P()), () => new M.CadText(new Point2D(cx, cy), 5, 'a', 0, 1, '', 0, 0, null, P()), () => new M.CadLine(new Point2D(cx, cy), new Point2D(cx + 5, cy + 5), P())])()); }
      }
      if (!rnd(3)) for (let s = 0; s < 60; s++) es.push(new M.CadCircle(new Point2D(-5000 - rnd(100), rnd(9000)), 5, P()));
      if (!rnd(4)) es.push(...ents(5));
      const ext = rnd(30) ? [0, -h * 1.2, w * 3.3, h] as [number, number, number, number] : [v(), v(), v(), v()] as [number, number, number, number];
      const a = rFrames(es, ext); got.add(a.length);
      expect(bits(findFrames(es, ext)), 'seed ' + seed).toBe(bits(a));
    }
    expect(got.size).toBeGreaterThan(3);
  }, 60000);
  test('新旧の比べ', () => {
    let same = 0, add = 0, del = 0;
    for (let i = 0; i < N; i++) {
      const all = ents(12), copy = (e: M.CadEntity) => { const c = Object.assign(Object.create(Object.getPrototypeOf(e)), e); if (!rnd(6)) for (const k in c) if (typeof c[k] === 'number') c[k] += pick([1e-7, 0.0004, 0.01]); return c as M.CadEntity; };
      const cache = () => { const o: Record<string, M.CadEntity[]> = Object.create(null); for (let q = rnd(16); q > 0; q--) (o[pick(['0', 'A', 'Z'])] ||= []).push(copy(pick(all))); return o; };
      const r = [cache(), cache()], c = [cache(), cache(), cache()];
      const a = rDiff(r, c), b = diffEntities(r, c);
      const see = (d: typeof a) => [d.same, d.added, d.deleted, [...r, ...c].map(x => Object.values(x).map(l => l.map(e => d.state.get(e)))), Object.keys(d.removed)];
      expect(see(b), 'seed ' + seed).toEqual(see(a));
      for (const k in a.removed) expect(b.removed[k]!.every((e, q) => e === a.removed[k]![q]), 'seed ' + seed).toBe(true);
      same += a.same; add += a.added; del += a.deleted;
    }
    expect(Math.min(same, add, del)).toBeGreaterThan(50);
  }, 60000);
});
