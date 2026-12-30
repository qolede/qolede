// 【追加 0.12381】埋め込みの画像 (Contents) の始まり: 長さの欄は a + 21・a + 25・a + 69 のどれか (a = 17 + 場所の文字列の長さ)
import { describe, expect, test } from 'vitest';
import { Jtd } from '../../src/office-core/jtd/entry';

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

describe('0.12381 埋め込みの画像の始まり', () => {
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

// ---- 置き方: 向き・切り抜き・行の中の絵の目印・文字枠の中の絵 ----
import { readJtd } from '../../src/office-core/jtd/read';
const be16 = (n: number) => [n >> 8 & 255, n & 255], be32 = (n: number) => [...be16(n >>> 16), ...be16(n & 65535)];
const mark = (ref: number, a = 0xffff, b = 0x507, c = 0x12) => [28, 0, 14, 0, 48, a, b, c, ref, 0, 14, 0, 0, 31, 28, 1, 7, 0, 0, 1, 29, 2, 30, 5, 0, 1, 31];
const textV = (u: number[]) => [...ascii('TextV.01'), ...be32(u.length), ...u.flatMap(be16)];
const bodyOf = (u: number[]) => new Uint8Array([...ascii('SsmgV.01'), ...zero(12), ...textV(u)]);
/** 枠の記録: 番号・種類 (1 絵、2 文字枠)・位置と大きさ (0.01 mm) */
const frames = (...fs: [number, number, number, number, number, number][]) => new Uint8Array([...zero(8), ...be16(1), ...be16(4), ...zero(2), ...be16(fs.length),
  ...fs.flatMap(([id, kind, x, y, w, h]) => [...be16(0x102), ...be16(56), ...be16(0), ...be16(id), ...be16(kind), ...zero(16), ...be32(x), ...be32(y), ...be32(w), ...be32(h), ...zero(18)])]);
/** 埋め込みの情報: 番号、枠の番号、全体の幅・高さ、左・上で切った量 */
const infos = (...it: [number, number, number, number, number, number][]) => new Uint8Array([...u32(it.length), ...zero(12), ...it.flatMap(([n, ref, w, h, cl, ct]) => {
  const name = [...'JS.PictureCtrl.1'].flatMap(c => [c.charCodeAt(0), 0]);
  return [...zero(8), ...u32(n), ...zero(30), ...u32(name.length), ...name, ...u32(ref), ...u32(w), ...u32(h), ...zero(40), ...u32(cl), ...u32(ct), ...zero(20)];
})]);
/** 文字枠の文字の入れ物 (SsmgV.01。区間 1 つをブロック 1 つに入れる) */
const store = (d: number[]) => [...ascii('SsmgV.01'), ...be32(1), ...be32(d.length), ...be32(1), ...d, ...be32(0), ...be32(0), ...be32(d.length), ...be32(1), ...be32(0), ...be32(0)];
const read = (body: number[], info: Uint8Array, frame: Uint8Array, embeds: [number, Uint8Array][], box: number[] | null = null) =>
  (readJtd as any)(box ? new Uint8Array(store(textV(body))) : bodyOf(body), false, box && new Uint8Array(box), embeds.map(([n, bytes]) => ({ n, bytes })), { info, frame, box: null, figs: [], bg: null, note: null }, [], null, null, null, null);

describe('0.12381 貼った絵の置き方', () => {
  test('向き: 画像のすぐ後ろの記録の角度と上下の裏返し', () => {
    const tail = (deg: number, flip: number) => { const t = zero(48); t[9] = deg & 255; t[10] = deg >> 8; t[29] = flip; return t; };
    const c = (body: number[], t: number[]) => { const b = contents(body, 21, 2); return new Uint8Array([...b.slice(0, b.length - 48), ...t]); };
    const turn = (b: Uint8Array) => read([0x3042, ...mark(3), 10], infos([7, 3, 1000, 600, 0, 0]), frames([3, 1, 0, 0, 1000, 600]), [[7, b]]).images[0].turn;
    expect([turn(c(jpeg, tail(90, 0))), turn(c(gif, tail(270, 0))), turn(c(jpeg, tail(180, 1))), turn(c(jpeg, tail(0, 1))), turn(c(jpeg, tail(45, 0))), turn(c(jpeg, [])), turn(c(jpeg, zero(20)))])
      .toEqual([90, 270, 180 | 0x10000, undefined, undefined, undefined, undefined]);
    expect(turn(c(png, tail(90, 0).slice(4)))).toBe(90);
  });
  test('切り抜いた写真は、枠の幅が全体と違っても結び付き、全体の大きさと切った量が付く', () => {
    const r = read([0x3042, ...mark(3), 10], infos([7, 3, 29143, 21857, 5551, 2622]), frames([3, 1, 0, 612, 17000, 19235]), [[7, contents(png, 25, 2)]]);
    expect(r.images[0].placement).toMatchObject({ frameRef: 3, x: 0, y: 612, width: 17000, height: 19235, crop: [29143, 21857, 5551, 2622] });
    const plain = read([0x3042, ...mark(3), 10], infos([7, 3, 17000, 19235, 0, 0]), frames([3, 1, 0, 612, 17000, 19235]), [[7, contents(png, 25, 2)]]);
    expect(plain.images[0].placement.crop).toBeUndefined();
    const wide = read([0x3042, ...mark(3), 10], infos([7, 3, 9000, 9000, 0, 0]), frames([3, 1, 0, 612, 17000, 19235]), [[7, contents(png, 25, 2)]]);   // 枠が全体より大きい: 結び付けない
    expect(wide.images[0].placement).toBeNull();
  });
  test('行の中に置く絵の目印 (0107 0010) も、絵と結び付く', () => {
    for (const [a, b, c, ok] of [[0xffff, 0x107, 0x10, true], [0, 0x107, 0x10, true], [0xffff, 0x507, 0x12, true], [0, 0x507, 0x12, false], [0xffff, 0x107, 0x12, false]] as const) {
      const r = read([0x3042, ...mark(3, a, b, c), 10], infos([7, 3, 1000, 600, 0, 0]), frames([3, 1, 0, 0, 1000, 600]), [[7, contents(jpeg, 21, 2)]]);
      expect(!!r.images[0].placement, [a, b, c].join()).toBe(ok);
    }
  });
  test('文字枠の文字に目印のある絵は、文字枠の外側の角から測る物として渡す', () => {
    const r = read([0x3042, ...mark(1), 10], infos([7, 2, 8060, 6030, 0, 0]), frames([1, 2, 187, 500, 9000, 7000], [2, 1, 769, 0, 8060, 6030]), [[7, contents(jpeg, 21, 2)]], store(textV([...mark(2), 0x3042])));
    expect(r.images[0].placement).toBeNull();
    expect(r.images[0].boxFrame).toEqual({ x: 769, y: 0, w: 8060, h: 6030, fixed: false, corner: true });
    expect(r.formatted.figures.get(2)).toBe(r.images[0]);
    const own = read([0x3042, ...mark(2), 10], infos([7, 2, 8060, 6030, 0, 0]), frames([2, 1, 769, 0, 8060, 6030]), [[7, contents(jpeg, 21, 2)]], store(textV([0x3042])));   // 本文に目印のある絵は前のまま
    expect([!!own.images[0].placement, own.images[0].boxFrame]).toEqual([true, undefined]);
  });
});
