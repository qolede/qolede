// 【追加 0.8361】速さのレビュー 16 巡目の 6 回目の試験。
//   R1 用紙のビューポートで、ブロックの中の図形も置いた先 (用紙の座標) が窓の外なら写さない (CadRenderer.viewportPlacedCull)。
//   窓の中の図形は前と同じ形で写り、省いた所には印の点を 1 つ (続けて省いたものはまとめて) 置く
// @vitest-environment happy-dom
import { describe, expect, test } from 'vitest';
import { Bounds2D, CadBlock, CadColor, CadEntity, CadInsert, CadLine, CadText, CoordinateTransform, DocumentPostProcessor, EntityProperties, Point2D } from '../../src/cad-engine/index';
import { CadRenderer } from '../../src/app/formats/cad/cad-renderer';

const pr = (layer: string, lt = 'CONTINUOUS') => new EntityProperties('1', layer, CadColor.byIndex(7), lt, 0.25);
const key = (e: CadEntity) => JSON.stringify(e, (k, v) => (k === '__bb' || k === '__cb' ? undefined : v));
// 0〜99 の横に 100 本の線 (A・B のレイヤを交互)、入れ子のブロック (小さな四角) を 2 つ、破線 1 本、文字 1 つ
const makeBlocks = () => {
  const ents: CadEntity[] = [];
  for (let i = 0; i < 100; i++) ents.push(new CadLine(new Point2D(i, 0), new Point2D(i + 0.5, 1), pr(i % 2 ? 'B' : 'A')));
  ents.push(new CadInsert('SUB', new Point2D(10, 5), 1, 1, 0, pr('0')));
  ents.push(new CadInsert('SUB', new Point2D(80, 5), 1, 1, 0, pr('C')));
  ents.push(new CadLine(new Point2D(90, 0), new Point2D(95, 0), pr('A', 'DASHED')));
  ents.push(new CadText(new Point2D(95, 3), 1, 'x', 0, 1, '', 0, 0, null, false, pr('A')));
  const sub = [new CadLine(new Point2D(0, 0), new Point2D(1, 1), pr('0')), new CadLine(new Point2D(1, 0), new Point2D(0, 1), pr('D'))];
  return { BIG: new CadBlock('BIG', new Point2D(0, 0), ents), SUB: new CadBlock('SUB', new Point2D(0, 0), sub) } as Record<string, CadBlock>;
};

describe('R1 ブロックの中の窓の外の図形', () => {
  for (const [name, ins] of [['そのまま', [0, 0, 1, 0]], ['回して倍率 2', [3, 4, 2, 30]], ['鏡に映す', [0, 0, -1, 0]]] as const) test(name, () => {
    const blocks = makeBlocks();
    const top = [new CadInsert('BIG', new Point2D(ins[0], ins[1]), ins[2], Math.abs(ins[2]), ins[3], pr('Z'))];
    const xf = { scale: 0.5, offsetX: 7, offsetY: -3 } as unknown as CoordinateTransform;
    const all = CadRenderer.composeModelEntities(top, xf, blocks);
    // 窓: 用紙の座標で、全部の線の囲みの左 3 割ほど
    const b = all.reduce((r: Bounds2D | null, e) => { const x = CadRenderer.cullBounds(e); return x ? (r ? r.expand(x) : x) : r; }, null)!;
    const pw = new Bounds2D(b.minX, b.minY, b.minX + (b.maxX - b.minX) * 0.3, b.maxY);
    const gap = new Map<object, string[]>(), culled: CadEntity[] = [];
    const rg = CadRenderer.viewportRanges(blocks);
    DocumentPostProcessor.placedCull = CadRenderer.viewportPlacedCull(pw, rg, gap, CadRenderer.layerWalker(blocks), e => culled.push(e));
    let got: CadEntity[];
    try { got = CadRenderer.composeModelEntities(top, xf, blocks); } finally { DocumentPostProcessor.placedCull = null; }
    const real = got.filter(e => !gap.has(e.properties() as object));
    // 写した図形は前の結果の一部 (同じ並び・同じ形)、省いたのは窓に掛からないものだけ
    const keys = all.map(key);
    let k = 0;
    for (const e of real) { const i = keys.indexOf(key(e), k); expect(i).toBeGreaterThanOrEqual(0); k = i + 1; }
    const keptKeys = new Set(real.map(key));
    for (const e of all) {
      if (keptKeys.has(key(e))) continue;
      const x = CadRenderer.cullBounds(e)!;
      expect(x.maxX < pw.minX || x.minX > pw.maxX || x.maxY < pw.minY || x.minY > pw.maxY).toBe(true);
    }
    expect(real.length).toBeLessThan(all.length * 0.6);
    expect(culled.length).toBeGreaterThan(0);
    // 破線と文字は窓の外でも写す
    expect(real.some(e => e instanceof CadText)).toBe(true);
    expect(real.some(e => String(e.properties().lineTypeName) === 'DASHED')).toBe(true);
    // 印は続けて省いたものごとに 1 つで、省いた図形のレイヤを持つ
    expect(gap.size).toBeGreaterThan(0);
    expect(gap.size).toBeLessThan(culled.length);
    const ls = new Set([...gap.values()].flat());
    expect(ls.has('A') && ls.has('B')).toBe(true);
  });
  test('placedCull が無いときは今までどおり (ふだんの展開は見分けない)', () => {
    const blocks = makeBlocks();
    const top = [new CadInsert('BIG', new Point2D(0, 0), 1, 1, 0, pr('Z'))];
    const xf = { scale: 1, offsetX: 0, offsetY: 0 } as unknown as CoordinateTransform;
    expect(CadRenderer.composeModelEntities(top, xf, blocks).length).toBe(100 + 4 + 2);
  });
});
