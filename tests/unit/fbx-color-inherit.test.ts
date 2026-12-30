// FBX の頂点の色 (LayerElementColor) と、親の尺度の受け継ぎ方 (InheritType)。文字の FBX を試験の中で組む
import { describe, expect, it } from 'vitest';
import { readFbx } from '../../src/mesh/fbx';

const arr = (name: string, v: number[]) => `\t\t\t${name}: *${v.length} {\n\t\t\t\ta: ${v.join(',')}\n\t\t\t}\n`;
const file = (objects: string, conn: string[]) => new TextEncoder().encode(`; FBX 7.4.0 project file
FBXHeaderExtension:  {
\tFBXHeaderVersion: 1003
\tFBXVersion: 7400
}
GlobalSettings:  {
\tProperties70:  {
\t\tP: "UnitScaleFactor", "double", "Number", "",100
\t}
}
Objects:  {
${objects}}
Connections:  {
${conn.map(c => '\tC: ' + c).join('\n')}
}
`);
const color = (map: string, values: number[], index?: number[]) => `\t\tLayerElementColor: 0 {\n\t\t\tMappingInformationType: "${map}"\n\t\t\tReferenceInformationType: "${index ? 'IndexToDirect' : 'Direct'}"\n` + arr('Colors', values) + (index ? arr('ColorIndex', index) : '') + '\t\t}\n';
const geometry = (layer: string) => `\tGeometry: 1, "Geometry::Q", "Mesh" {
\t\tVertices: *12 {\n\t\t\ta: 0,0,0,1,0,0,1,1,0,0,1,0\n\t\t}
\t\tPolygonVertexIndex: *6 {\n\t\t\ta: 0,1,-3,0,2,-4\n\t\t}
${layer}\t}
`;
const model = (id: number, props: Record<string, number[]>) => `\tModel: ${id}, "Model::M${id}", "Mesh" {\n\t\tProperties70:  {\n` +
  Object.entries(props).map(([k, v]) => `\t\t\tP: "${k}", "${k}", "", "A",${v.join(',')}\n`).join('') + '\t\t}\n\t}\n';
const colorsOf = async (layer: string) => {
  const r = await readFbx(file(geometry(layer) + model(2, {}), ['"OO",1,2', '"OO",2,0']));
  return r.geometry.buckets.map(b => r.geometry.materials.find(m => m.id === b.materialId)!.color.map(v => Math.round(v * 100) / 100));
};

describe('FBX の頂点の色', () => {
  const red = [1, 0, 0, 1], blue = [0, 0, 1, 1];
  it('角ごとの色は面ごとの平均にして、色ごとに分ける', async () => {
    expect(await colorsOf(color('ByPolygonVertex', [...red, ...blue], [0, 0, 0, 0, 1, 1]))).toEqual([[1, 0, 0], [0.33, 0, 0.67]]);
    expect(await colorsOf(color('ByVertice', [...red, ...red, ...red, ...blue]))).toEqual([[1, 0, 0], [0.67, 0, 0.33]]);
  });
  it('ByPolygon は面の順。個数が角の総数なら角ごとの色。AllSame は最初の色', async () => {
    expect(await colorsOf(color('ByPolygon', [...red, ...blue]))).toEqual([[1, 0, 0], [0, 0, 1]]);
    expect(await colorsOf(color('ByPolygon', [...red, ...red, ...red, ...blue, ...blue, ...blue]))).toEqual([[1, 0, 0], [0, 0, 1]]);
    expect(await colorsOf(color('AllSame', [...blue]))).toEqual([[0, 0, 1]]);
  });
});

// 親は X 2 倍、子は移動 (1, 0, 0)・Z まわり 90 度
const boundsOf = async (type: number | null) => {
  const r = await readFbx(file(geometry('') + model(2, { 'Lcl Scaling': [2, 1, 1] }) +
    model(3, { 'Lcl Translation': [1, 0, 0], 'Lcl Rotation': [0, 0, 90], ...(type === null ? {} : { InheritType: [type] }) }), ['"OO",2,0', '"OO",3,2', '"OO",1,3']));
  const p = r.geometry.buckets[0]!.positions, xs = Array.from(p).filter((_, i) => i % 3 === 0), ys = Array.from(p).filter((_, i) => i % 3 === 2);   // 縦 (Y 上のファイルは Z 上に直る)
  return [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)].map(v => Math.round(v * 1000) / 1000 + 0);
};

describe('FBX の親の尺度の受け継ぎ方 (InheritType)', () => {
  it('1 か無しはふつうの行列。0 は尺度を回転の後で軸ごとに。2 は親の尺度を受け継がない', async () => {
    expect(await boundsOf(null)).toEqual([0, 2, 0, 1]);      // 回した後の形を X 2 倍
    expect(await boundsOf(1)).toEqual([0, 2, 0, 1]);
    expect(await boundsOf(0)).toEqual([1, 2, 0, 2]);         // 形の X を 2 倍してから回す
    expect(await boundsOf(2)).toEqual([1, 2, 0, 1]);         // 尺度なし (移動だけは 2 倍)
  });
});
