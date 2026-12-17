// 【追加 0.8391】速さのレビュー 16 巡目の 9 回目の試験。
//   R1 sjisLooksJapanese を、ASCII でないバイトのある所だけ Shift_JIS として読む形に (答えは全体を読んだときと同じ)
import { describe, expect, test } from 'vitest';
import { sjisLooksJapanese } from '../../src/common/text-encoding';

function oldLooks(u8: Uint8Array): boolean {
  const t = new TextDecoder('shift_jis').decode(u8);
  let wide = 0, ja = 0;
  for (let i = 0; i < t.length; i++) {
    const c = t.charCodeAt(i);
    if (c < 0x80) continue;
    if (c === 0xFFFD || (c >= 0xE000 && c <= 0xF8FF)) return false;
    wide++;
    if ((c >= 0x3000 && c <= 0x30FF) || (c >= 0x4E00 && c <= 0x9FFF) || (c >= 0xFF01 && c <= 0xFF5E)) ja++;
  }
  return ja >= 2 && ja * 2 >= wide;
}
let seed = 99;
const rnd = (n: number) => { seed = (seed * 1103515245 + 12345) >>> 0; return seed % n; };
// 道路 (93 B9 98 48)・半角カナ (B1)・外字 (F0 40)・欧文 (B0 = °)・壊れた先頭 (81 20)・ASCII の行
const pieces = [[0x93, 0xB9, 0x98, 0x48], [0xB1], [0xF0, 0x40], [0xB0], [0x81, 0x20], [0x82, 0xA0], [0x88, 0x9F], [0x81], [0x0A], [0x41, 0x42, 0x43], [0x5C], [0x30, 0x0D, 0x0A]];

describe('R1 sjisLooksJapanese', () => {
  test('乱数のバイト列 2 万個 (並びの頭のずれも) で全体を読んだときと同じ答え', () => {
    for (let k = 0; k < 20000; k++) {
      const a: number[] = [];
      const m = rnd(40);
      for (let i = 0; i < m; i++) {
        if (rnd(3) === 0) for (let j = rnd(9000); j > 0; j--) a.push(0x20 + rnd(90));   // 長い ASCII (まとめて読む間を越える)
        else a.push(...pieces[rnd(pieces.length)]);
      }
      const off = rnd(4), buf = new Uint8Array(a.length + off);
      buf.set(a, off);
      const u = buf.subarray(off);
      expect(sjisLooksJapanese(u)).toBe(oldLooks(u));
    }
  });
  test('ふつうの形', () => {
    const enc = (xs: number[]) => new Uint8Array(xs);
    expect(sjisLooksJapanese(enc([0x41, 0x93, 0xB9, 0x98, 0x48, 0x0A]))).toBe(true);
    expect(sjisLooksJapanese(enc([0x41, 0xB0, 0x0A, 0xB1]))).toBe(false);
    expect(sjisLooksJapanese(enc([0x41, 0x42]))).toBe(false);
    expect(sjisLooksJapanese(enc([0x93, 0xB9, 0x98, 0x48, 0xF0, 0x40]))).toBe(false);
    expect(sjisLooksJapanese(enc([0x93, 0xB9, 0x98]))).toBe(false);   // 終わりで切れた字
  });
});
