// 版 6000 より前の FBX (Objects・Connections が無い作り) の形・材料の色・親子・置き方・上の向き
import { describe, expect, it } from 'vitest';
import { readFbx } from '../../src/mesh/fbx';
import { fbxBinary, I, S, D, type FN } from './fbx-make';

const channel = (name: string, body: string) => `Channel: "${name}" {\n${body}\n}`;
const move = (x: number, y: number, z: number) => channel('Transform', channel('T',
  [['X', x], ['Y', y], ['Z', z]].map(([a, v]) => channel(a as string, `Default: ${v}`)).join('\n')));
const tri = 'Vertices: 0,0,0, 100,0,0, 0,200,0\nPolygonVertexIndex: 0,1,-3';
const text = (body: string, version = 5800) => new TextEncoder().encode(`; FBX 5.8.0 project file
FBXHeaderExtension:  {
\tFBXVersion: ${version}
}
${body}
`);
const size = (p: ArrayLike<number>) => [0, 1, 2].map((k) => {
  const v = Array.from(p).filter((_, i) => i % 3 === k);
  return Math.round((Math.max(...v) - Math.min(...v)) * 1000) / 1000;
});
const read = async (data: Uint8Array) => {
  const r = await readFbx(data);
  return {
    r,
    points: r.geometry.buckets.flatMap((b) => [...b.positions]),
    colors: r.geometry.materials.map((m) => [m.name, ...(m.color ?? []).map((c) => Math.round(c * 100) / 100)]),
  };
};

describe('版 6000 より前の FBX', () => {
  it('材料の色と面ごとの割り当て', async () => {
    const mat = (n: string, c: string) => `Material: "Material::${n}" {\nShadingModel: "phong"\nDiffuse: ${c}\nAlpha: 1\n}`;
    const got = await read(text(`Model: "Model::Q" {\n${mat('赤', '1,0,0')}\n${mat('青', '0,0,1')}
Vertices: 0,0,0, 1,0,0, 1,1,0, 0,1,0
PolygonVertexIndex: 0,1,-3, 0,2,-4
MaterialAssignation: "ByPolygon"
Materials: 1,0
}`));
    expect(got.colors).toEqual([['青', 0, 0, 1], ['赤', 1, 0, 0]]);
    expect(got.r.info).toMatchObject({ version: 5800, triangles: 2 });
  });

  it('Fbx_Root の無い版 5800 は Z が上、あれば Y が上', async () => {
    const q = `Model: "Model::Q" {\n${tri}\n}`;
    expect(size((await read(text(q))).points)).toEqual([1, 2, 0]);
    expect(size((await read(text(`${q}\nModel: "Model::Fbx_Root" {\nType: "Null"\n}`))).points)).toEqual([1, 0, 2]);
    expect(size((await read(text(q, 5000))).points)).toEqual([1, 0, 2]);
  });

  it('親子と置き方 (Model の中、無ければ Takes)', async () => {
    const parent = `Model: "Model::P" {\nType: "Null"\n${move(1000, 0, 0)}\nChildren: "Model::Q"\n}`;
    const inside = await read(text(`${parent}\nModel: "Model::Q" {\n${tri}\n${move(0, 500, 0)}\n}`));
    const takes = await read(text(`${parent}\nModel: "Model::Q" {\n${tri}\n}
Takes: {
Current: "B"
Take: "A" {\nModel: "Model::Q" {\n${move(9, 9, 9)}\n}\n}
Take: "B" {\nModel: "Model::Q" {\n${move(0, 500, 0)}\n}\n}
}`));
    expect(takes.points).toEqual(inside.points);
    expect(Math.min(...inside.points.filter((_, i) => i % 3 === 0))).toBeCloseTo(10, 6);
    expect(Math.min(...inside.points.filter((_, i) => i % 3 === 1))).toBeCloseTo(5, 6);
  });

  it('2 進は FBXHeaderExtension の版を使う', async () => {
    const nodes: FN[] = [
      { name: 'FBXHeaderExtension', kids: [{ name: 'FBXVersion', props: [I(5000)] }] },
      { name: 'Model', props: [S('Q')], kids: [
        { name: 'Vertices', props: [0, 0, 0, 100, 0, 0, 0, 100, 0].map(D) },
        { name: 'PolygonVertexIndex', props: [I(0), I(1), I(-3)] },
      ] },
    ];
    const got = await read(fbxBinary(nodes, 3000));
    expect(got.r.info).toMatchObject({ version: 5000, triangles: 1 });
    expect(got.r.geometry.warnings.join('\n')).toContain('FBX 5.0 (2006 年より前の作り) は、形と色だけを描いています');
  });

  it('面の無いファイルは形が無いと知らせる', async () => {
    expect((await read(text(''))).r.geometry.warnings).toContain('この FBX には形 (メッシュ) がありません');
  });

  it('版 3000 より前は読まない', async () => {
    await expect(readFbx(fbxBinary([], 2000))).rejects.toThrow('FBX の版 2000 は読めません');
  });
});
