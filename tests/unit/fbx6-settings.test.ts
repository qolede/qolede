// FBX 6 系の全体の設定 (単位と上の向き) は Objects の直下にある。一番上にある場合と同じ大きさ・向きになる
import { describe, expect, it } from 'vitest';
import { readFbx } from '../../src/mesh/fbx';

const settings = `\tGlobalSettings:  {\n\t\tVersion: 1000\n\t\tProperties60:  {\n\t\t\tProperty: "UpAxis", "int", "",2\n\t\t\tProperty: "UpAxisSign", "int", "",1\n\t\t\tProperty: "UnitScaleFactor", "double", "",254\n\t\t}\n\t}\n`;
const file = (top: string, inside: string) => new TextEncoder().encode(`; FBX 6.1.0 project file
FBXHeaderExtension:  {
\tFBXHeaderVersion: 1003
\tFBXVersion: 6100
}
${top}Objects:  {
\tModel: "Model::Q", "Mesh" {
\t\tVertices: 0,0,0,1,0,0,0,0,1
\t\tPolygonVertexIndex: 0,1,-3
\t}
${inside}}
Connections:  {
\tConnect: "OO", "Model::Q", "Model::Scene"
}
`);
const read = async (top: string, inside: string) => {
  const r = await readFbx(file(top, inside));
  return { points: r.geometry.buckets.map(b => [...b.positions].map(v => Math.round(v * 1000) / 1000)), warnings: r.warnings };
};

describe('FBX 6 系の全体の設定', () => {
  it('Objects の下の単位と上の向きを読む', async () => {
    const plain = await read('', ''), top = await read(settings, ''), inside = await read('', settings);
    expect(inside.points).toEqual(top.points);
    expect(inside.points).not.toEqual(plain.points);
    expect(inside.warnings).toEqual(plain.warnings);
    // 254 cm の単位で Z が上: 長さ 1 の辺は 2.54
    expect(Math.max(...inside.points[0]!.map(Math.abs))).toBeCloseTo(2.54, 3);
  });
});
