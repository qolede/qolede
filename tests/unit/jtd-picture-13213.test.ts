// 【追加 0.13213】埋め込みの画像 (Contents) の始まり: 長さの欄は a + 21・a + 25・a + 69 のどれか (a = 17 + 場所の文字列の長さ)
import { describe, expect, test } from 'vitest';
import { Jtd } from '../../src/office-core/jtd';

const u32 = (n: number) => [n & 255, n >> 8 & 255, n >> 16 & 255, n >>> 24], ascii = (t: string) => [...t].map(c => c.charCodeAt(0)), zero = (n: number) => Array<number>(n).fill(0);
const crc = (b: number[]) => { let c = ~0; for (const x of b) { c ^= x; for (let k = 0; k < 8; k++) c = c >>> 1 ^ (c & 1 ? 0xedb88320 : 0); } return ~c >>> 0; };
const chunk = (t: string, d: number[]) => [...u32(d.length).reverse(), ...ascii(t), ...d, ...u32(crc([...ascii(t), ...d])).reverse()];
const png = [137, 80, 78, 71, 13, 10, 26, 10, ...chunk('IHDR', [0, 0, 0, 5, 0, 0, 0, 3, 8, 0, 0, 0, 0]), ...chunk('IDAT', [1]), ...chunk('IEND', [])];
const jpeg = [0xff, 0xd8, 0xff, 0xc0, 0, 11, 8, 0, 3, 0, 5, 1, 1, 0x11, 0, 0xff, 0xda, 0, 8, 1, 1, 0, 0, 63, 0, 1, 0xff, 0xd9];
const gif = [...ascii('GIF89a'), 5, 0, 3, 0, 0, 0, 0, 0x2c, 0, 0, 0, 0, 5, 0, 3, 0, 0, 2, 1, 0, 0, 0x3b];
const bmp = [...ascii('BM'), ...u32(54 + 24), ...u32(0), ...u32(54), ...u32(40), ...u32(2), ...u32(-3), 1, 0, 24, 0, ...u32(0), ...zero(20), ...zero(24)];
/** at: 長さの欄の位置 (a から)、mode: a + 2 の値 */
const contents = (body: number[], at: number, mode: number, name = 'xyz') => {
  const h = [9, 0, 1, 0, ...zero(12), name.length, ...ascii(name), ...zero(at)], a = 17 + name.length;
  h.splice(a + 2, 4, ...u32(mode)); h.length = a + at;
  return new Uint8Array([...h, ...u32(body.length), ...body, ...zero(48)]);
};

describe('0.13213 埋め込みの画像の始まり', () => {
  test('3 つの長さの欄のどこにあっても、a + 2 の値が 0 でも 2 でも読む', () => {
    for (const [body, mime, w, h] of [[jpeg, 'image/jpeg', 5, 3], [png, 'image/png', 5, 3], [gif, 'image/gif', 5, 3], [bmp, 'image/bmp', 2, 3]] as const) {
      for (const at of [21, 25, 69]) for (const mode of [0, 2]) for (const name of ['', 'xyz', 'n'.repeat(200)]) {
        const im = Jtd.embeddedImage(contents(body as number[], at, mode, name))!;
        expect([im?.mime, im?.width, im?.height, im && [...im.data]], [mime, at, mode, name.length].join()).toEqual([mime, w, h, body]);
      }
    }
    expect([...Jtd.embeddedJpeg(contents(jpeg, 21, 2))!.data]).toEqual(jpeg);
  });
  test('途中で切れた物・画像でない物は null', () => {
    for (const body of [jpeg, png, gif, bmp]) { const c = contents(body, 21, 2); expect(Jtd.embeddedImage(c.slice(0, 17 + 3 + 25 + body.length - 1))).toBeNull(); }
    expect(Jtd.embeddedImage(contents(zero(60), 21, 2))).toBeNull();
  });
});
