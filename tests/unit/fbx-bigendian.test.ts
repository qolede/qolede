// ビッグエンディアンの 2 進の FBX。同じ中身をリトルエンディアンで書いた物と、同じ結果になる
import { describe, expect, it } from 'vitest';
import { readFbx } from '../../src/mesh/fbx';
import { fbxBinary, arr, I, L, S, D, type FN } from './fbx-make';

const nodes: FN[] = [
  { name: 'Objects', kids: [
    { name: 'Geometry', props: [L(10), S('Geometry::g'), S('Mesh')], kids: [
      { name: 'Vertices', props: [arr('d', [0, 0, 0, 100, 0, 0, 0, 200, 0, 0, 0, 300], 1)] },
      { name: 'PolygonVertexIndex', props: [arr('i', [0, 1, -3, 0, 1, -4])] },
    ] },
    { name: 'Model', props: [L(20), S('Model::m'), S('Mesh')], kids: [{ name: 'Version', props: [I(232)] }, { name: 'Weight', props: [D(1.5)] }] },
  ] },
  { name: 'Connections', kids: [{ name: 'C', props: [S('OO'), L(10), L(20)] }, { name: 'C', props: [S('OO'), L(20), L(0)] }] },
];
const read = async (version: number, be: boolean) => {
  const r = await readFbx(fbxBinary(nodes, version, be));
  return { info: r.info, points: r.geometry.buckets.flatMap((b) => [...b.positions]) };
};

describe('ビッグエンディアンの FBX', () => {
  for (const version of [6100, 7400, 7500]) it(`版 ${version}`, async () => {
    const le = await read(version, false), be = await read(version, true);
    expect(be).toEqual(le);
    expect(be.info).toMatchObject({ version });
    if (version >= 7000) expect(be.info).toMatchObject({ triangles: 2 });
  });
});
