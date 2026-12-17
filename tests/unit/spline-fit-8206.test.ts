// 【追加 0.8206】通過点だけのスプライン: 3D の弦の長さと、DWG の媒介変数の取り方 (平方根・等間隔)
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, test } from 'vitest';
import { CadSpline, DwgReader, DxfReader, Point2D, SplineEvaluator } from '../../src/cad-engine/index';

const OMD = process.env.QD_OMD_SAMPLES || '';
const omd = (f: string) => path.join(OMD, f);
const has = (...fs0: string[]) => !!OMD && fs0.every(f => fs.existsSync(omd(f)));
const load = async (f: string) => (/\.dwg$/.test(f) ? DwgReader : DxfReader).parse(fs.readFileSync(omd(f)).buffer.slice(0) as ArrayBuffer, f);
const P = (x: number, y: number) => new Point2D(x, y);

describe('0.8206 SplineEvaluator.fromFitPoints', () => {
  const pts = [P(0, 0), P(10, 0), P(30, 10), P(40, 40)];
  test('高さが無ければ今までと同じ', () => {
    expect(SplineEvaluator.fromFitPoints(pts, null, null, false)).toEqual(SplineEvaluator.fromFitPoints(pts, null, null, false, { z: [0, 0, 0, 0] }));
  });
  test('高さがあると弦の長さが 3D で測られ、ノットが変わる', () => {
    const a = SplineEvaluator.fromFitPoints(pts, null, null, false)!, b = SplineEvaluator.fromFitPoints(pts, null, null, false, { z: [0, 50, 0, 0] })!;
    expect(b.knots[4]).toBeGreaterThan(a.knots[4]);
  });
  test('等間隔 (2) は 0・1/3・2/3・1、平方根 (1) は弦の長さの平方根の割合', () => {
    const u = SplineEvaluator.fromFitPoints(pts, null, null, false, { param: 2 })!;
    expect(u.knots.slice(3, 7).map(v => +v.toFixed(6))).toEqual([0, 0.333333, 0.666667, 1]);
    const s = SplineEvaluator.fromFitPoints(pts, null, null, false, { param: 1 })!;
    const d = [10, Math.hypot(20, 10), Math.hypot(10, 30)].map(Math.sqrt), t = d[0] + d[1] + d[2];
    expect(s.knots[4]).toBeCloseTo(d[0] / t, 9);
  });
  test('どの曲線も通過点を通る', () => {
    for (const opt of [{}, { param: 1 }, { param: 2 }, { z: [0, 5, 9, 2] }]) {
      const f = SplineEvaluator.fromFitPoints(pts, null, null, false, opt)!;
      const pl = SplineEvaluator.evaluate(new CadSpline(3, 0, f.knots, f.ctrl, pts, {} as any));
      for (const q of pts) expect(Math.min(...pl.map(p => Math.hypot(p.x - q.x, p.y - q.y)))).toBeLessThan(1e-6 + 0.5);
    }
  });
});

describe('0.8206 AutoCAD の見本 (omd-test-drawings)', () => {
  // AutoCAD の DXF には AutoCAD が求めた制御点が入る。DWG (通過点だけ) から作った曲線がそれと重なるか
  const dev = (a: Point2D[], b: Point2D[]) => {
    let m = 0;
    for (const p of a) { let best = Infinity; for (let k = 0; k + 1 < b.length; k++) { const u = b[k], v = b[k + 1], vx = v.x - u.x, vy = v.y - u.y, L = vx * vx + vy * vy; const t = L ? Math.max(0, Math.min(1, ((p.x - u.x) * vx + (p.y - u.y) * vy) / L)) : 0; best = Math.min(best, Math.hypot(p.x - u.x - t * vx, p.y - u.y - t * vy)); } m = Math.max(m, best); }
    return m;
  };
  for (const b of ['spl3d-2018', 'splsqrt-2018', 'spluni-2018', 'spl3d-2013']) {
    test.skipIf(!has(b + '.dwg', b + '.dxf'))(`${b}: DWG のスプラインが DXF と重なる (0.8205 までは形が少し違った)`, async () => {
      const g = async (f: string) => (await load(f)).entities().filter(e => e instanceof CadSpline) as CadSpline[];
      const A = await g(b + '.dwg'), B = await g(b + '.dxf');
      expect(A.length).toBe(B.length);
      A.forEach((s, i) => expect(dev(SplineEvaluator.evaluate(s), SplineEvaluator.evaluate(B[i]))).toBeLessThan(0.05));
    });
  }
});
