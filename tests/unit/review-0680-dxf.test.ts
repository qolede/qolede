// @vitest-environment happy-dom
// 【追加 0.706】0.680・0.701・0.720 のレビューの DXF の形 (配列挿入の上限・文字の鏡像・MTEXT の行送り・有理スプライン・ハッチング方式・複数線ハッチング・
// 3D ポリライン・ビューの傾斜角・ブロック内のレイヤ 0・ByBlock の線種と線幅・ブロックの異なる尺度 2 件)。入力はレビューの台本と同じ形
import { describe, expect, test } from 'vitest';
import { DxfReader } from '../../src/cad-engine/dxf';
import { CadArc, CadBlock, CadCircle, CadColor, CadEllipse, CadHatch, CadInsert, CadLine, CadMtext, CadPolyline, CadSpline, CadText, EntityProperties, ParseWarn, Point2D } from '../../src/cad-engine/common/model';
import { DocumentPostProcessor } from '../../src/cad-engine/common/post-process';
import { SplineEvaluator } from '../../src/cad-engine/common/transform';
import { CadRenderer } from '../../src/app/formats/cad/cad-renderer';

const dxf = (pairs: [number, string][]) => {
  const t = pairs.map(([c, v]) => String(c).padStart(3) + '\n' + v).join('\n') + '\n';
  const b = new TextEncoder().encode(t);
  return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer;
};
const sec = (name: string, body: [number, string][]): [number, string][] => [[0, 'SECTION'], [2, name], ...body, [0, 'ENDSEC']];
const ents = (body: [number, string][]) => dxf([...sec('ENTITIES', body), [0, 'EOF']]);
const all = (doc: any): any[] => [...doc.entities(), ...doc.paperLayouts().flatMap((l: any) => l.entities())];
const P = (layer: string, color: any = CadColor.byLayer(), lt = '', lw = EntityProperties.LW_BY_LAYER) => EntityProperties.of(layer, color, lt, lw);
const expand = (ins: CadInsert, blk: CadBlock, blocks: Record<string, CadBlock> = {}) => DocumentPostProcessor.transformInsertEntities(ins, blk, { [blk.name()]: blk, ...blocks } as any, 0);

describe('読み取り', () => {
  test('配列挿入: 1,025 列は 1,024 まで描き、描かなかった 1 件を読み飛ばしに数える', async () => {
    ParseWarn.reset();
    const doc = await DxfReader.parse(ents([[0, 'INSERT'], [8, '0'], [2, 'B'], [10, '0'], [20, '0'], [70, '1025'], [71, '1'], [44, '10']]), 'a.dxf');
    expect(all(doc).filter(e => e instanceof CadInsert).length).toBe(1024);
    expect(ParseWarn.count).toBe(1);
    ParseWarn.reset();
    await DxfReader.parse(ents([[0, 'INSERT'], [8, '0'], [2, 'B'], [10, '0'], [20, '0'], [70, '1024'], [71, '1'], [44, '10']]), 'a.dxf');
    expect(ParseWarn.count).toBe(0);
  });
  test('TEXT の 71 (2 = 左右、4 = 上下の鏡像) を持つ', async () => {
    const t = async (v: string) => (all(await DxfReader.parse(ents([[0, 'TEXT'], [8, '0'], [10, '0'], [20, '0'], [40, '2.5'], [1, 'ABC'], [71, v]]), 'a.dxf')).find(e => e instanceof CadText) as any).mirror;
    expect([await t('0'), await t('2'), await t('4'), await t('6')]).toEqual([undefined, 2, 4, 6]);
  });
  test('MTEXT の 44: 行送りは 1・2・4 倍で違う', async () => {
    const m = async (v: string) => (all(await DxfReader.parse(ents([[0, 'MTEXT'], [8, '0'], [10, '0'], [20, '0'], [40, '10'], [44, v], [73, '2'], [1, 'a\\Pb']]), 'a.dxf')).find(e => e instanceof CadMtext) as any).lineSpacing();
    expect([await m('1'), await m('2'), await m('4')]).toEqual([1.2, 2.4, 4.8]);
  });
  test('有理スプライン: 重み [2, 8, 2] の t = 0.5 は (50, 80) を通る (重みが無ければ (50, 50))', async () => {
    const sp = async (w: boolean) => {
      const body: [number, string][] = [[0, 'SPLINE'], [8, '0'], [70, w ? '4' : '0'], [71, '2'], ...['0', '0', '0', '1', '1', '1'].map(k => [40, k] as [number, string])];
      for (const [x, y, ww] of [[0, 0, 2], [50, 100, 8], [100, 0, 2]]) { body.push([10, String(x)], [20, String(y)]); if (w) body.push([41, String(ww)]); }
      const s = all(await DxfReader.parse(ents(body), 'a.dxf')).find(e => e instanceof CadSpline) as CadSpline;
      const pts = SplineEvaluator.evaluate(s);
      return pts[Math.floor(pts.length / 2)];
    };
    const r = await sp(true), n = await sp(false);
    expect(r.x).toBeCloseTo(50, 6); expect(r.y).toBeCloseTo(80, 6);
    expect(n.x).toBeCloseTo(50, 6); expect(n.y).toBeCloseTo(50, 6);
  });
  test('HATCH: 方式 (75) と模様の線の組 2 つ (横線と縦線) を持つ', async () => {
    const loop = (x0: number, y0: number, s: number): [number, string][] => [[92, '2'], [72, '0'], [73, '1'], [93, '4'], ...[[x0, y0], [x0 + s, y0], [x0 + s, y0 + s], [x0, y0 + s]].flatMap(([x, y]) => [[10, String(x)], [20, String(y)]] as [number, string][])];
    const doc = await DxfReader.parse(ents([[0, 'HATCH'], [8, '0'], [2, 'NET'], [70, '0'], [71, '0'], [91, '2'], ...loop(0, 0, 10), [97, '0'], ...loop(3, 3, 4), [97, '0'],
      [75, '2'], [76, '1'], [52, '0'], [41, '1'], [77, '0'], [78, '2'],
      [53, '0'], [43, '0'], [44, '0'], [45, '0'], [46, '2'], [79, '0'],
      [53, '90'], [43, '0'], [44, '0'], [45, '-2'], [46, '0'], [79, '2'], [49, '1'], [49, '-0.5'], [98, '0']]), 'a.dxf');
    const h = all(doc).find(e => e instanceof CadHatch) as CadHatch;
    expect(h.style).toBe(2);
    expect(h.patLines).toEqual([{ a: 0, x: 0, y: 0, dx: 0, dy: 2, dash: [] }, { a: 90, x: 0, y: 0, dx: -2, dy: 0, dash: [1, -0.5] }]);
    // 方式で塗る輪: 2 = いちばん外側だけ、1 = 外側と 1 段目の島、0 (無し) = 全部
    const loops = h.boundaries().filter(l => l.length >= 3);
    expect(loops.length).toBe(2);
    expect(CadRenderer.hatchLoopsForStyle(h as any, loops).length).toBe(1);
    const h1 = new CadHatch(loops, 0, '', 0, 1, P('0')); h1.style = 1;
    expect(CadRenderer.hatchLoopsForStyle(h1 as any, loops).length).toBe(2);
  });
  test('3D ポリライン (70 の 8) は負の押し出しで裏返さない。2D は今までどおり裏返す', async () => {
    const pl = async (flags: string, z: string) => {
      const doc = await DxfReader.parse(ents([[0, 'POLYLINE'], [8, '0'], [66, '1'], [70, flags], [210, '0'], [220, '0'], [230, z],
        [0, 'VERTEX'], [8, '0'], [10, '10'], [20, '20'], [70, flags === '8' ? '32' : '0'], [0, 'VERTEX'], [8, '0'], [10, '30'], [20, '40'], [70, flags === '8' ? '32' : '0'], [0, 'SEQEND']]), 'a.dxf');
      return (all(doc).find(e => e instanceof CadPolyline) as any).verticesArr.map((v: any) => [v.point.x, v.point.y]);
    };
    expect(await pl('8', '-1')).toEqual([[10, 20], [30, 40]]);
    expect(await pl('8', '1')).toEqual([[10, 20], [30, 40]]);
    expect(await pl('0', '-1')).toEqual([[-10, 20], [-30, 40]]);
  });
  test('VIEWPORT の 51 (傾き) と目標点を持つ。傾きは目標点のまわりに反時計回り', async () => {
    // 【0.10859】読みは Rust に移ったので、用紙空間の 2 つ目のビューポートとして図面ごと読ませる
    const vp = async (tw: string) => {
      const doc: any = await DxfReader.parse(ents([[0, 'VIEWPORT'], [8, '0'], [67, '1'], [10, '0'], [20, '0'], [40, '297'], [41, '210'], [69, '1'],
        [0, 'VIEWPORT'], [8, '0'], [67, '1'], ...([[69, '2'], [10, '50'], [20, '50'], [40, '100'], [41, '100'], [12, '0'], [22, '0'], [17, '5'], [27, '0'], [45, '100'], [51, tw]] as [number, string][]),
        [0, 'LINE'], [8, '0'], [67, '1'], [10, '0'], [20, '0'], [11, '1'], [21, '1']]), 'a.dxf');
      return doc.paperLayouts().flatMap((l: any) => l.viewportsArr)[0];
    };
    expect((await vp('0'))?.twist).toBeUndefined();
    const v = await vp('90');
    expect(v?.twist).toBe(90);
    expect([v?.target?.x, v?.target?.y]).toEqual([5, 0]);
    const doc: any = { entities: () => [new CadLine(new Point2D(5, 0), new Point2D(15, 0), P('0'))], blocks: () => ({}) };
    const [l] = CadRenderer.twistEntities(doc, 90, new Point2D(5, 0)) as CadLine[];
    expect(l.endPt.x).toBeCloseTo(5, 9); expect(l.endPt.y).toBeCloseTo(10, 9);   // x 向きの線が y 向きに
  });
});

describe('ブロックの展開', () => {
  test('レイヤ 0 の図形は挿入側のレイヤに置く。ほかのレイヤはそのまま', () => {
    const blk = new CadBlock('B', new Point2D(0, 0), [new CadLine(new Point2D(0, 0), new Point2D(1, 0), P('0')), new CadLine(new Point2D(0, 0), new Point2D(1, 0), P('X'))]);
    const out = expand(new CadInsert('B', new Point2D(0, 0), 1, 1, 0, P('A')), blk);
    expect(out.map(e => e.properties().layerName)).toEqual(['A', 'X']);
  });
  test('ByBlock の線種・線幅は挿入側から引き継ぐ', () => {
    const blk = new CadBlock('B', new Point2D(0, 0), [new CadLine(new Point2D(0, 0), new Point2D(1, 0), P('A', CadColor.byLayer(), 'BYBLOCK', EntityProperties.LW_BY_BLOCK))]);
    const [e] = expand(new CadInsert('B', new Point2D(0, 0), 1, 1, 0, P('A', CadColor.byLayer(), 'DASHED', 0.7)), blk);
    expect([e.properties().lineTypeName, e.properties().lineWeightMm]).toEqual(['DASHED', 0.7]);
  });
  test('(2, 1) の円は 20 × 10 の楕円。(2, 2) は今までどおり円', () => {
    const blk = new CadBlock('B', new Point2D(0, 0), [new CadCircle(new Point2D(0, 0), 5, P('0'))]);
    const [e] = expand(new CadInsert('B', new Point2D(0, 0), 2, 1, 0, P('A')), blk);
    expect(e).toBeInstanceOf(CadEllipse);
    const el = e as CadEllipse;
    expect(Math.hypot(el.majorEnd.x, el.majorEnd.y)).toBeCloseTo(10, 9);
    expect(el.ratioVal).toBeCloseTo(0.5, 9);
    const [c] = expand(new CadInsert('B', new Point2D(0, 0), 2, 2, 0, P('A')), blk);
    expect(c).toBeInstanceOf(CadCircle);
  });
  test('(2, 1) で 30° 回した円弧 0〜90° の両端は、円弧の両端を変換した点', () => {
    const blk = new CadBlock('B', new Point2D(0, 0), [new CadArc(new Point2D(0, 0), 5, 0, 90, P('0'))]);
    const [e] = expand(new CadInsert('B', new Point2D(1, 1), 2, 1, 30, P('A')), blk) as CadEllipse[];
    const at = (t: number) => ({ x: e.centerPt.x + e.majorEnd.x * Math.cos(t) - e.majorEnd.y * e.ratioVal * Math.sin(t), y: e.centerPt.y + e.majorEnd.y * Math.cos(t) + e.majorEnd.x * e.ratioVal * Math.sin(t) });
    const c = Math.cos(Math.PI / 6), s = Math.sin(Math.PI / 6);
    const map = (x: number, y: number) => ({ x: 1 + 2 * x * c - y * s, y: 1 + 2 * x * s + y * c });
    for (const [t, q] of [[e.sp, map(5, 0)], [e.ep, map(0, 5)]] as const) { const p = at(t); expect(p.x).toBeCloseTo(q.x, 9); expect(p.y).toBeCloseTo(q.y, 9); }
  });
  test('(2, 1) の親に 90° 回した子の長さ 10 の線: 縦向きで長さ 10 のまま (0.701 までは 20)', () => {
    const child = new CadBlock('C', new Point2D(0, 0), [new CadLine(new Point2D(0, 0), new Point2D(10, 0), P('0'))]);
    const parent = new CadBlock('P', new Point2D(0, 0), [new CadInsert('C', new Point2D(0, 0), 1, 1, 90, P('0'))]);
    const [l] = expand(new CadInsert('P', new Point2D(0, 0), 2, 1, 0, P('A')), parent, { C: child }) as CadLine[];
    expect(Math.abs(l.endPt.x - l.startPt.x)).toBeCloseTo(0, 9);
    expect(Math.abs(l.endPt.y - l.startPt.y)).toBeCloseTo(10, 9);
    // 子の回転が 0° なら今までどおり掛け合わせ (長さ 20 の横線)
    const parent0 = new CadBlock('P0', new Point2D(0, 0), [new CadInsert('C', new Point2D(0, 0), 1, 1, 0, P('0'))]);
    const [l0] = expand(new CadInsert('P0', new Point2D(0, 0), 2, 1, 0, P('A')), parent0, { C: child }) as CadLine[];
    expect(l0.endPt.x - l0.startPt.x).toBeCloseTo(20, 9);
  });
});
