// @vitest-environment happy-dom
// 0.4661 (76 回目のコード全体レビュー、速さ 2/2) の試験
import { describe, expect, test } from 'vitest';
import { Bounds2D, CadBlock, CadColor, CadInsert, CadLine, CadPolyline, EntityProperties, Point2D } from '../../src/cad-engine/index';
import type { HatchPatLine } from '../../src/cad-engine/common/model';
import { CadRenderer } from '../../src/app/formats/cad/cad-renderer';

const P = () => EntityProperties.of('1', '0', CadColor.byIndex(7), 'CONTINUOUS', 0.25);
const line = (x0: number, y0: number, x1: number, y1: number) => new CadLine(new Point2D(x0, y0), new Point2D(x1, y1), P());

/** drawHatchPatLines を、画面 = モデル × scale の偽の描き先で呼び、引いた線 (画面の座標) と破線の組を返す */
function draw(lines: HatchPatLine[], b: Bounds2D, scale: number, cull: { minX: number; minY: number; maxX: number; maxY: number } | null) {
  const segs: { a: number[]; b: number[]; dash: number[] }[] = [];
  let dash: number[] = [], cur: number[] = [];
  const ctx: any = { setLineDash: (d: number[]) => { dash = d; }, beginPath() {}, moveTo: (x: number, y: number) => { cur = [x, y]; }, lineTo: (x: number, y: number) => { segs.push({ a: cur, b: [x, y], dash }); }, stroke() {} };
  const self: any = { view: { scale }, _cullRect: cull, _scratchPt1: [0, 0], _scratchPt2: [0, 0], toScreen: (x: number, y: number, o: number[]) => { o[0] = x * scale; o[1] = y * scale; return o; } };
  self._hatchSpanRect = CadRenderer.prototype._hatchSpanRect.bind(self);
  CadRenderer.prototype.drawHatchPatLines.call(self, ctx, lines, b);
  return segs.map(s => ({ a: [...s.a], b: [...s.b], dash: s.dash }));
}
/** 0.4641 までの引き方 (真ん中から前後に diag) の、線の基準点ごとの始まり (モデルの座標の長さ) */
function oldStart(l: HatchPatLine, b: Bounds2D, i: number) {
  const cx = (b.minX + b.maxX) / 2, cy = (b.minY + b.maxY) / 2, diag = Math.hypot(b.maxX - b.minX, b.maxY - b.minY);
  const r = l.a * Math.PI / 180, ux = Math.cos(r), uy = Math.sin(r);
  const period = l.dash.reduce((s, d) => s + Math.abs(d), 0);
  const ox = l.x + l.dx * i, oy = l.y + l.dy * i, t0 = (cx - ox) * ux + (cy - oy) * uy;
  return period > 0 ? t0 - diag - ((t0 - diag) % period + period) % period : t0 - diag;
}

describe('R1 ハッチングの模様の線を、引く範囲に掛かる本だけ、要る長さだけ引く', () => {
  test('projRange は 4 隅を向きへ写した幅', () => {
    expect(CadRenderer.projRange({ minX: 0, minY: 0, maxX: 10, maxY: 4 }, 0, 0, 1, 0)).toEqual([0, 10]);
    const [a, b] = CadRenderer.projRange({ minX: 0, minY: 0, maxX: 10, maxY: 10 }, 5, 5, Math.SQRT1_2, Math.SQRT1_2);
    expect(a).toBeCloseTo(-Math.SQRT2 * 5); expect(b).toBeCloseTo(Math.SQRT2 * 5);
  });
  test('横の線: 囲みの高さの本数だけを、囲みの幅 (+ 端の 2 画素) だけ引く', () => {
    const b = new Bounds2D(0, 0, 100, 10);
    const segs = draw([{ a: 0, x: 0, y: 0, dx: 0, dy: 1, dash: [] }], b, 1, null);
    expect(segs.length).toBe(11);   // y = 0〜10
    for (const s of segs) { expect(s.a[0]).toBeCloseTo(-2); expect(s.b[0]).toBeCloseTo(102); }
  });
  test('画面の近くの外は引かない。画面と重ならなければ 1 本も引かない', () => {
    const b = new Bounds2D(0, 0, 100, 100);
    const segs = draw([{ a: 0, x: 0, y: 0, dx: 0, dy: 1, dash: [] }], b, 1, { minX: 10, minY: 20, maxX: 30, maxY: 25 });
    expect(segs.map(s => s.a[1])).toEqual([20, 21, 22, 23, 24, 25]);
    for (const s of segs) { expect(s.a[0]).toBeCloseTo(8); expect(s.b[0]).toBeCloseTo(32); }
    expect(draw([{ a: 0, x: 0, y: 0, dx: 0, dy: 1, dash: [] }], b, 1, { minX: 200, minY: 0, maxX: 300, maxY: 10 })).toEqual([]);
  });
  test('破線は 0.4641 までと同じ所から画面の周期の整数倍だけ進めて始める (点は 0.5 画素に広げるので模様の周期とは違う)', () => {
    const b = new Bounds2D(3, 7, 41, 29);
    for (const l of [{ a: 30, x: 1, y: 2, dx: -0.5, dy: 3, dash: [2, -1, 0, -1] }, { a: 0, x: 0, y: 0, dx: 0.7, dy: 2.2, dash: [1.5, -0.5] }] as HatchPatLine[]) {
      for (const scale of [0.37, 4]) {
        const segs = draw([l], b, scale, null);
        expect(segs.length).toBeGreaterThan(0);
        const scrP = segs[0].dash.reduce((s, d) => s + d, 0) / scale;
        const r = l.a * Math.PI / 180, ux = Math.cos(r), uy = Math.sin(r), nx = -uy, ny = ux, sp = l.dx * nx + l.dy * ny;
        for (const s of segs) {
          const mx = s.a[0] / scale, my = s.a[1] / scale;
          const i = Math.round(((mx - l.x) * nx + (my - l.y) * ny) / sp);   // どの本か
          const ox = l.x + l.dx * i, oy = l.y + l.dy * i, t = (mx - ox) * ux + (my - oy) * uy;
          const m = (t - oldStart(l, b, i)) / scrP;
          expect(Math.abs(m - Math.round(m))).toBeLessThan(1e-6);
          // 引いた線は、囲みに掛かる所を全部含む
          const [ta, tb] = CadRenderer.projRange(b, ox, oy, ux, uy), te = ((s.b[0] / scale - ox) * ux + (s.b[1] / scale - oy) * uy);
          expect(t).toBeLessThanOrEqual(ta + 1e-9); expect(te).toBeGreaterThanOrEqual(tb - 1e-9);
        }
      }
    }
  });
});

describe('R2 ビューポートの窓の外で写さなかった図形も、最初の絵を区切るかの重さに数える', () => {
  test('drawWeigher は図形 1・頂点 16 個で 1、ブロックは中身の合計 (自分を参照するブロックは 0)', () => {
    const V = CadPolyline.Vertex;
    const blocks: Record<string, CadBlock> = {
      IN: new CadBlock('IN', new Point2D(0, 0), [line(0, 0, 1, 1), line(0, 0, 2, 2)]),
      OUT: new CadBlock('OUT', new Point2D(0, 0), [new CadInsert('IN', new Point2D(0, 0), 1, 1, 0, P()), new CadInsert('IN', new Point2D(5, 0), 1, 1, 0, P()), line(0, 0, 3, 3)]),
      SELF: new CadBlock('SELF', new Point2D(0, 0), []),
    };
    blocks.SELF.entities().push(new CadInsert('SELF', new Point2D(0, 0), 1, 1, 0, P()));
    const w = CadRenderer.drawWeigher(blocks);
    expect(w(line(0, 0, 1, 1))).toBe(1);
    expect(w(new CadPolyline(Array.from({ length: 32 }, (_, i) => new V(new Point2D(i, 0), 0)), false, P()))).toBe(3);
    expect(w(new CadInsert('OUT', new Point2D(0, 0), 1, 1, 0, P()))).toBe(5);
    expect(w(new CadInsert('SELF', new Point2D(0, 0), 1, 1, 0, P()))).toBe(0);
    expect(w(new CadInsert('NONE', new Point2D(0, 0), 1, 1, 0, P()))).toBe(1);
  });
  test('_heavyFirst は写した図形に省いた重さを足して決める', () => {
    const self: any = { _byLayerCache: { A: [line(0, 0, 1, 1)] }, _viewportClips: [], _culledWeight: 0, _entityCount: CadRenderer.prototype._entityCount };
    expect(CadRenderer.prototype._heavyFirst.call(self)).toBe(false);
    self._culledWeight = 40000;
    expect(CadRenderer.prototype._heavyFirst.call(self)).toBe(true);
  });
});
