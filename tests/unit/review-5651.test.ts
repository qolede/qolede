// 【追加 0.5651】誤り・安定のレビュー 14 巡目 1 回目。壊した DXF・DWG を描いて、数でない座標 (NaN・無限大) を描く所へ渡していた所の直し
//   S1 DXF の数として読めない値 (空・nan・inf) は、その群コードが無いときと同じ既定の値 (DxfReader.getNum・ブロックの基点)
//   S2 スプラインのノット・制御点に数でない値があれば、制御点を結ぶ (SplineEvaluator)
//   S3 挿入 (CadInsert) の倍率・角度が数でなければ、倍率 1・角度 0 (DXF・DWG・JWW のどれから作っても)
import { describe, expect, test } from 'vitest';
import { CadArc, CadCircle, CadColor, CadInsert, CadSpline, DxfReader, EntityProperties, Point2D, SplineEvaluator } from '../../src/cad-engine/index';

const P = () => EntityProperties.of('1', '0', CadColor.byIndex(7), 'CONTINUOUS', 0.25);
/** 群コードと値の並びから DXF の文字を作る */
const dxf = (pairs: (string | number)[]) => {
  const out: string[] = [];
  for (let i = 0; i < pairs.length; i += 2) out.push(String(pairs[i]), String(pairs[i + 1]));
  return new TextEncoder().encode(out.join('\n') + '\n').buffer;
};
const finitePt = (p: Point2D) => Number.isFinite(p.x) && Number.isFinite(p.y);

describe('S1 DXF の読めない数は既定の値', () => {
  const file = (rot: string, baseY: string, arcStart: string) => dxf([
    0, 'SECTION', 2, 'BLOCKS',
    0, 'BLOCK', 8, '0', 2, 'B1', 70, 0, 10, 0, 20, baseY, 30, 0, 3, 'B1',
    0, 'CIRCLE', 8, '0', 10, 1, 20, 2, 40, 1,
    0, 'ENDBLK', 8, '0',
    0, 'ENDSEC',
    0, 'SECTION', 2, 'ENTITIES',
    0, 'INSERT', 8, '0', 2, 'B1', 10, 5, 20, 5, 41, 2, 42, 2, 50, rot,
    0, 'ARC', 8, '0', 10, 0, 20, 0, 40, 3, 50, arcStart, 51, 90,
    0, 'ENDSEC', 0, 'EOF']);
  test('挿入の角度が空・nan でも角度 0 で置く (ブロックの中の図形が消えない)', async () => {
    for (const rot of ['', 'nan', 'inf', '-1.#IND']) {
      const doc: any = await DxfReader.parse(file(rot, '0', '0'), 'a.dxf');
      const ins = doc.entities().find((e: unknown) => e instanceof CadInsert) as CadInsert;
      expect(ins, rot).toBeTruthy();
      expect(Number.isFinite(ins.rot), rot).toBe(true);
      if (rot !== '-1.#IND') expect(ins.rot).toBe(0);   // 古い MSVC の「-1.#IND」は parseFloat が -1 と読む (strtod と同じ)
      expect(ins.sx).toBe(2);
    }
  });
  test('ブロックの基点が読めなければ 0', async () => {
    const doc: any = await DxfReader.parse(file('0', '', '0'), 'a.dxf');
    const b = doc.blocks()['B1'] ?? doc.blocks().get?.('B1');
    expect(b).toBeTruthy();
    expect(finitePt(b.basePt)).toBe(true);
    expect(b.basePt.y).toBe(0);
  });
  test('円弧の始めの角度が nan なら 0 (群コードが無いときと同じ)', async () => {
    const doc: any = await DxfReader.parse(file('0', '0', 'nan'), 'a.dxf');
    const arc = doc.entities().find((e: unknown) => e instanceof CadArc) as any;
    expect(arc).toBeTruthy();
    expect(arc.sa).toBe(0);
    expect(arc.ea).toBe(90);
  });
  test('読める値は今までどおり', async () => {
    const doc: any = await DxfReader.parse(file('30', '-2.5', '45'), 'a.dxf');
    const ins = doc.entities().find((e: unknown) => e instanceof CadInsert) as CadInsert;
    expect(ins.rot).toBe(30);
    const b = doc.blocks()['B1'] ?? doc.blocks().get?.('B1');
    expect(b.basePt.y).toBe(-2.5);
    expect((doc.entities().find((e: unknown) => e instanceof CadArc) as any).sa).toBe(45);
    expect(doc.entities().some((e: unknown) => e instanceof CadCircle)).toBe(false);   // 円はブロックの中だけ
  });
});

describe('S2 数でないノット・制御点のスプライン', () => {
  const ctrl = [new Point2D(0, 0), new Point2D(1, 2), new Point2D(3, 2), new Point2D(4, 0)];
  const knots = [0, 0, 0, 0, 1, 1, 1, 1];
  test('ノットが 1 つ NaN なら、制御点を結ぶ (0.5641 までは点がすべて NaN)', () => {
    const k = knots.slice(); k[5] = NaN;
    const pts = SplineEvaluator.evaluate(new CadSpline(3, 0, k, ctrl, [], P()));
    expect(pts.length).toBe(4);
    expect(pts.every(finitePt)).toBe(true);
  });
  test('制御点が 1 つ無限大なら、ほかの制御点を結ぶ', () => {
    const c = ctrl.slice(); c[1] = new Point2D(Infinity, 2);
    const pts = SplineEvaluator.evaluate(new CadSpline(3, 0, knots, c, [], P()));
    expect(pts.length).toBe(3);
    expect(pts.every(finitePt)).toBe(true);
  });
  test('読めるスプラインは今までどおり曲線の点', () => {
    const pts = SplineEvaluator.evaluate(new CadSpline(3, 0, knots, ctrl, [], P()));
    expect(pts.length).toBeGreaterThan(60);
    expect(pts.every(finitePt)).toBe(true);
    expect(pts[0].x).toBeCloseTo(0); expect(pts[pts.length - 1].x).toBeCloseTo(4, 6);
  });
});

describe('S3 挿入の倍率・角度', () => {
  test('数でない倍率は 1、角度は 0', () => {
    const i = new CadInsert('B', new Point2D(1, 2), NaN, Infinity, NaN, P());
    expect([i.sx, i.sy, i.rot]).toEqual([1, 1, 0]);
  });
  test('数なら そのまま (負の倍率・0 の倍率も)', () => {
    const i = new CadInsert('B', new Point2D(1, 2), -2, 0, 270, P());
    expect([i.sx, i.sy, i.rot]).toEqual([-2, 0, 270]);
  });
});
