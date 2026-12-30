// 【追加 0.13901】RASTERVARIABLES の枠の表示 (70) が 1 の図面は、中身を描ける画像にも枠を出す
import { describe, expect, it } from 'vitest';
import { DxfReader } from '../../src/cad-engine/dxf';
import { CadPolyline } from '../../src/cad-engine/common/model';
const image: Array<[number, string | number]> = [[0, 'IMAGE'], [8, '0'], [10, 0], [20, 0], [11, 0.01], [21, 0], [12, 0], [22, 0.01], [13, 100], [23, 100], [340, 'A1'], [70, 1]];
const file = (frame: number) => new TextEncoder().encode(([[0, 'SECTION'], [2, 'ENTITIES'], ...image, [0, 'ENDSEC'], [0, 'SECTION'], [2, 'OBJECTS'], [0, 'IMAGEDEF'], [5, 'A1'], [1, 'a.png'], [0, 'RASTERVARIABLES'], [70, frame], [0, 'ENDSEC'], [0, 'EOF']] as Array<[number, string | number]>).map(([c, v]) => c + '\n' + v).join('\n') + '\n').buffer as ArrayBuffer;
const frames = async (v: number) => (await DxfReader.parse(file(v))).entities().filter(e => e instanceof CadPolyline && e.vertices().length === 4).map(e => e.properties());
describe('画像の枠', () => {
  it('0 なら中身の代わりの枠だけ', async () => expect((await frames(0)).length).toBe(1));
  it('1 ならいつも出る枠を足す', async () => expect((await frames(1)).length).toBe(2));
});
