// 【追加 0.4161】多重線 (MLINE) を多重線スタイルどおりに描く (DXF の図形の網羅の調べ dxf-oss-1212 の B1)
import { expect, test } from 'vitest';
import { CadArc, CadHatch, CadLine, CadPolyline, DxfReader } from '../../src/cad-engine/index';
import { buildMline } from '../../src/cad-engine/common/mline';
import { mlineFlagsFromDwg } from './ref/mline-ts';   // 【変更 0.11113】本体は dwg_tbl.rs で入れ替える
import { EntityProperties, CadColor, Point2D } from '../../src/cad-engine/common/model';

const enc = (s: string) => new TextEncoder().encode(s).buffer as ArrayBuffer;
const style = (flags: number) => `0\nMLINESTYLE\n5\nA1\n2\nWALL\n70\n${flags}\n62\n3\n51\n90\n52\n90\n71\n3\n49\n1\n62\n1\n6\nBYLAYER\n49\n0\n62\n0\n6\nDASHED\n49\n-1\n62\n256\n6\nBYLAYER\n`;
// 3 頂点の折れ線 (0,0)→(10,0)→(10,10)。要素 3 本 (離れ 1・0・-1)
const vtx = (x: number, y: number, dx: number, dy: number, mx: number, my: number, p: string[]) =>
  `11\n${x}\n21\n${y}\n31\n0\n12\n${dx}\n22\n${dy}\n32\n0\n13\n${mx}\n23\n${my}\n33\n0\n` + p.map(q => `74\n${q.split(',').length}\n` + q.split(',').map(v => `41\n${v}\n`).join('') + '75\n0\n').join('');
const mline = (flags: number, v2: string[] = ['1,0', '0,0', '-1,0']) => `0\nMLINE\n8\nL\n62\n5\n100\nAcDbMline\n2\nWALL\n340\nA1\n40\n1\n70\n0\n71\n${flags}\n72\n3\n73\n3\n10\n0\n20\n0\n30\n0\n` +
  vtx(0, 0, 1, 0, 0, 1, ['1,0', '0,0', '-1,0']) + vtx(10, 0, 0, 1, -0.7071067811865476, 0.7071067811865476, v2.map(q => q.replace(/^1,/, '1.4142135623730951,').replace(/^-1,/, '-1.4142135623730951,'))) + vtx(10, 10, 0, 1, -1, 0, ['1,0', '0,0', '-1,0']);
async function parse(sf: number, f71: number, v2?: string[]) {
  const doc: any = await DxfReader.parse(enc(`0\nSECTION\n2\nENTITIES\n${mline(f71, v2)}0\nENDSEC\n0\nSECTION\n2\nOBJECTS\n${style(sf)}0\nENDSEC\n0\nEOF\n`), 'a.dxf');
  return doc.entities() as any[];
}
test('線ごとの色・線種はスタイルの要素から (ByBlock は多重線の色)', async () => {
  const es = await parse(0, 1);
  const pl = es.filter(e => e instanceof CadPolyline);
  expect(pl.length).toBe(3);
  expect(pl[0].properties().color.aciIndex ?? pl[0].properties().color.index).toBe(1);
  expect(pl[1].properties().color.isByLayer()).toBe(false);   // ByBlock = 多重線の 5
  expect(pl[1].properties().lineTypeName).toBe('DASHED');
  expect(pl[2].properties().color.isByLayer()).toBe(true);
  expect(pl[0].vertices().map((v: any) => [v.point.x, v.point.y]).flat()).toEqual([0, 1, 9, 1, 9, 10].map(v => expect.closeTo(v, 9)));
});
test('塗り・端の閉じ (線・外側の円弧)・留め継ぎ', async () => {
  const es = await parse(1 | 2 | 16 | 1024, 1);
  const h = es.find(e => e instanceof CadHatch);
  expect(h).toBeTruthy();
  expect(h.opaque).toBe(true);
  expect(es.filter(e => e instanceof CadArc).length).toBe(2);   // 終わりの外側の円弧 (色の違う 2 つの半分)
  // 始めの閉じの線 2 本 + 中の頂点の留め継ぎの線 2 本
  expect(es.filter(e => e instanceof CadLine).length).toBe(4);
  const a = es.find(e => e instanceof CadArc);
  expect(a.center.y ?? a.center().y).toBeCloseTo(10);
});
test('71 の 4・8 で端の閉じを描かない、閉じた多重線には描かない', async () => {
  expect((await parse(16 | 256, 1 | 4 | 8)).filter(e => e instanceof CadLine).length).toBe(0);
  expect((await parse(16 | 256, 1 | 2)).filter(e => e instanceof CadLine).length).toBe(0);
});
test('MLEDIT の切れ目 (41 の 2 つ目から 始め・終わり…、奇数なら最後は次の頂点まで)', async () => {
  const es = await parse(0, 1, ['1,0,3,6', '0,0', '-1,0']);
  const top = es.filter(e => (e instanceof CadLine || e instanceof CadPolyline) && e.properties().color.aciIndex === 1);
  // 1 区間目は切れ目なし、2 区間目 (縦) は 0〜3 と 6〜終わり
  const lines = top.filter((e: any) => e instanceof CadLine).map((l: any) => [l.start.y ?? l.start().y, l.end.y ?? l.end().y]);
  expect(lines).toEqual([[1.0000000000000002, 4.000000000000001], [7.000000000000001, 10]].map(r => r.map(v => expect.closeTo(v, 6))));
});
test('DWG の印の並びを DXF の並びに (1↔2・32↔64・512↔1024)', () => {
  expect(mlineFlagsFromDwg(1)).toBe(2);
  expect(mlineFlagsFromDwg(2)).toBe(1);
  expect(mlineFlagsFromDwg(32 | 512 | 16)).toBe(64 | 1024 | 16);
});
test('スタイルが無ければ図形の属性の実線 (今までどおり)', () => {
  const p = EntityProperties.of('1', '0', CadColor.byIndex(2), '', -1);
  const v = (x: number) => ({ pos: new Point2D(x, 0), dir: new Point2D(1, 0), miter: new Point2D(0, 1), params: [[0.5, 0], [-0.5, 0]] });
  const out = buildMline([v(0), v(5)], 2, 1, null, p);
  expect(out.length).toBe(2);
  expect(out.every(e => e.properties() === p)).toBe(true);
});
