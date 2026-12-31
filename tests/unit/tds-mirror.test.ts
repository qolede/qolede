// .3ds の行列 (0x4160) の行列式が負の物は、頂点を裏返して置く。入力はこの中で組み立てる
import { describe, expect, it } from 'vitest';
import { read3ds } from '../../src/mesh/tds';

const u16 = (...v: number[]) => [...new Uint8Array(Uint16Array.from(v).buffer)];
const f32 = (...v: number[]) => [...new Uint8Array(Float32Array.from(v).buffer)];
const chunk = (id: number, body: number[]) => [...u16(id), ...new Uint8Array(Uint32Array.of(body.length + 6).buffer), ...body];
function tds(matrix: number[]): Uint8Array {
  const mesh = chunk(0x4100, [
    ...chunk(0x4110, [...u16(3), ...f32(12, 1, 2, 13, 1, 2, 12, 2, 2)]),
    ...chunk(0x4120, u16(1, 0, 1, 2, 0)),
    ...chunk(0x4160, f32(...matrix)),
  ]);
  const object = chunk(0x4000, [97, 0, ...mesh]);
  return Uint8Array.from(chunk(0x4d4d, [...chunk(0x0002, [3, 0, 0, 0]), ...chunk(0x3d3d, object)]));
}
// 3 つの角の座標 (単位の尺度は掛けない形で比べる)
async function xs(matrix: number[]): Promise<number[]> {
  const { geometry } = await read3ds(tds(matrix));
  const b = geometry.bbox;
  const s = (b.max[1] - b.min[1]) || 1;
  return [b.min[0] / s, b.max[0] / s];
}

describe('.3ds の鏡に映した物', () => {
  it('行列式が負なら、1 番目の軸の向きで裏返す', async () => {
    expect(await xs([-1, 0, 0, 0, 1, 0, 0, 0, 1, 10, 0, 0])).toEqual([7, 8]);
  });
  it('行列式が正や 0 なら、そのまま', async () => {
    expect(await xs([1, 0, 0, 0, 1, 0, 0, 0, 1, 10, 0, 0])).toEqual([12, 13]);
    expect(await xs([0, 0, 0, 0, 1, 0, 0, 0, 1, 10, 0, 0])).toEqual([12, 13]);
  });
});
