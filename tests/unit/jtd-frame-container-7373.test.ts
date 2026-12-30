// 【追加 0.7373】一太郎の入れ物の枠 (0 番の文字枠の中にほかの枠がすべて収まる)。中の枠の位置を 0 番の左上から測ったものとして読む
import { describe, expect, test } from 'vitest';
import { JtdX } from '../../src/office-core/jtd/jtdx';

const u16 = (v: number) => [v >> 8 & 255, v & 255];
const u32 = (v: number) => [v >>> 24 & 255, v >>> 16 & 255, v >>> 8 & 255, v & 255];
const rec = (t: number, p: number[]) => [...u16(t), ...u16(p.length), ...p];
// /Frame の枠 1 つ (語 [1] 番号、[2] 種類、[5]、[6]、+26 から x・y・幅・高さ)
function frameRec(id: number, kind: number, x: number, y: number, w: number, hh: number, fixed = false) {
  const words = new Array(26).fill(0);
  words[1] = id; words[2] = kind; words[5] = fixed ? 0 : 1; words[6] = fixed ? 2 : 1;
  const p = words.flatMap(u16);
  p.splice(22, 16, ...u32(x), ...u32(y), ...u32(w), ...u32(hh));
  return rec(0x0102, p);
}
const frameBytes = (...rs: number[][]) => new Uint8Array([0, 1, 0, 4, 0, 2, 0, 1, ...rs.flat()]);
const pos = (b: Uint8Array) => JtdX.frames(b).map(f => [f.id, f.x, f.y, f.fixed, f.onText]);

describe('一太郎の入れ物の枠', () => {
  test('0 番の文字枠にほかの枠がすべて収まれば、ほかの枠は 0 番の左上から測る (測る元も 0 番と同じに)', () => {
    expect(pos(frameBytes(frameRec(0, 2, 10168, 23928, 8933, 4416, true), frameRec(1, 1, 0, 274, 7455, 2985))))
      .toEqual([[0, 10168, 23928, true, false], [1, 10168, 24202, true, false]]);
  });
  test('収まらない枠が 1 つでもあるとき・0 番が文字枠でないとき・0 番の無いときは今までどおり', () => {
    expect(pos(frameBytes(frameRec(0, 2, 1000, 2000, 3000, 3000), frameRec(1, 1, 0, 0, 1000, 1000), frameRec(2, 1, 2500, 0, 1000, 1000))))
      .toEqual([[0, 1000, 2000, false, true], [1, 0, 0, false, true], [2, 2500, 0, false, true]]);
    expect(pos(frameBytes(frameRec(0, 1, 1000, 2000, 3000, 3000), frameRec(1, 1, 0, 0, 1000, 1000))))
      .toEqual([[0, 1000, 2000, false, true], [1, 0, 0, false, true]]);
    expect(pos(frameBytes(frameRec(3, 2, 1000, 2000, 3000, 3000), frameRec(4, 1, 0, 0, 1000, 1000))))
      .toEqual([[3, 1000, 2000, false, true], [4, 0, 0, false, true]]);
  });
});
