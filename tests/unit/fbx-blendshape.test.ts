// 重みが残ったままの形の変化 (ブレンドシェイプ) は、重みを当てた形で描く
import { describe, expect, it } from 'vitest';
import { readFbx } from '../../src/mesh/fbx';
import { fbxBinary, arr, I, L, S, D, P70, type FN } from './fbx-make';

const c = (a: number, b: number): FN => ({ name: 'C', props: [S('OO'), L(a), L(b)] });
const shape = (id: number, z: number): FN => ({ name: 'Geometry', props: [L(id), S('Geometry::s'), S('Shape')], kids: [
  { name: 'Indexes', props: [arr('i', [2])] }, { name: 'Vertices', props: [arr('d', [0, 0, z])] },
] });
const channel = (id: number, percent: number, full: number[]): FN => ({ name: 'Deformer', props: [L(id), S('SubDeformer::c'), S('BlendShapeChannel')], kids: [
  { name: 'Version', props: [I(100)] }, { name: 'DeformPercent', props: [D(percent)] }, { name: 'FullWeights', props: [arr('d', full)] },
] });
// 底辺 100 の三角形。3 点目を形の変化で z に動かす
const build = (objects: FN[], links: FN[]) => fbxBinary([
  { name: 'Objects', kids: [
    { name: 'Geometry', props: [L(10), S('Geometry::g'), S('Mesh')], kids: [
      { name: 'Vertices', props: [arr('d', [0, 0, 0, 100, 0, 0, 0, 100, 0])] },
      { name: 'PolygonVertexIndex', props: [arr('i', [0, 1, -3])] },
    ] },
    { name: 'Model', props: [L(20), S('Model::m'), S('Mesh')], kids: [{ name: 'Properties70', kids: [P70('Visibility', D(1))] }] },
    { name: 'Deformer', props: [L(30), S('Deformer::b'), S('BlendShape')] },
    ...objects,
  ] },
  { name: 'Connections', kids: [c(10, 20), c(20, 0), c(30, 10), ...links] },
]);
/** 3 点目が元の位置から動いた長さ (単位は元のファイルの 1) */
const moved = async (bytes: Uint8Array) => {
  const size = async (b: Uint8Array) => {
    const p = (await readFbx(b)).geometry.buckets.flatMap((x) => [...x.positions]);
    return [0, 1, 2].map((k) => Math.max(...p.filter((_, i) => i % 3 === k)) - Math.min(...p.filter((_, i) => i % 3 === k)));
  };
  const [flat, got] = [await size(build([], [])), await size(bytes)];
  const unit = flat[0]! / 100;
  return Math.round(Math.max(...got.map((v, k) => (flat[k]! === 0 ? v : 0))) / unit * 1000) / 1000;
};

describe('FBX の形の変化', () => {
  it('重みの割合だけ動かす (負もある)', async () => {
    for (const [percent, want] of [[35, 17.5], [-40, 20], [0, 0]] as const)
      expect(await moved(build([channel(40, percent, [100]), shape(50, 50)], [c(40, 30), c(50, 40)]))).toBe(want);
  });
  it('2 つのチャンネルは足す', async () => {
    expect(await moved(build([channel(40, 50, [100]), shape(50, 10), channel(41, 100, [100]), shape(51, 7)], [c(40, 30), c(50, 40), c(41, 30), c(51, 41)]))).toBe(12);
  });
  it('Blender の書き出しは、FullWeights が頂点ごとの重み', async () => {
    const nodes = (creator: string) => fbxBinary([
      { name: 'Creator', props: [S(creator)] },
      { name: 'Objects', kids: [
        { name: 'Geometry', props: [L(10), S('Geometry::g'), S('Mesh')], kids: [
          { name: 'Vertices', props: [arr('d', [0, 0, 0, 100, 0, 0, 0, 100, 0])] }, { name: 'PolygonVertexIndex', props: [arr('i', [0, 1, -3])] }] },
        { name: 'Model', props: [L(20), S('Model::m'), S('Mesh')] },
        { name: 'Deformer', props: [L(30), S('Deformer::b'), S('BlendShape')] },
        channel(40, 50, [20]), shape(50, 100),
      ] },
      { name: 'Connections', kids: [c(10, 20), c(20, 0), c(30, 10), c(40, 30), c(50, 40)] },
    ]);
    expect(await moved(nodes('Blender (stable FBX IO)'))).toBe(10);
    expect(await moved(nodes('FBX SDK/FBX Plugins'))).toBe(50);
  });
  it('中間の形は、目標の重みの間を直線でつなぐ', async () => {
    for (const [percent, want] of [[25, 15], [50, 30], [75, 20], [100, 10]] as const)
      expect(await moved(build([channel(40, percent, [50, 100]), shape(50, 30), shape(51, 10)], [c(40, 30), c(50, 40), c(51, 40)]))).toBe(want);
  });
});
