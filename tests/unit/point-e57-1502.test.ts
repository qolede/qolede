// 【追加 0.1502】E57 のビットで詰めた整数の取り出し (E57Stream.feed) を速くした直しが、0.1501 と同じ値を出すことの試験。
// 【変更 0.11941】E57Stream は rust/kernels の pts_e57.rs に移したので、凍結した版 (ref/points-11941) と e57_unpack を試す。old は 0.1501 の整数の取り出しをそのまま写したもの。【変更 0.1595】取り出しは rust/kernels (WebAssembly) になった
import { describe, expect, test } from 'vitest';
import { E57Stream } from './ref/points-11941/point-read';

class Old {
  acc = 0; nb = 0; vals: number[] = [];
  constructor(public bits: number) {}
  feed(b: Uint8Array) {
    const bits = this.bits;
    if (bits === 0) return;
    const mod = 2 ** bits;
    for (let i = 0; i < b.length; i++) {
      this.acc += b[i] * 2 ** this.nb;
      this.nb += 8;
      while (this.nb >= bits) { const v = this.acc % mod; this.acc = (this.acc - v) / mod; this.nb -= bits; this.vals.push(v); }
    }
  }
}
const rng = (seed: number) => () => (seed = (Math.imul(seed, 1103515245) + 12345) >>> 0);

describe('E57 の整数の取り出し', () => {
  test('幅 1〜45 ビット × でたらめなバイト列を、でたらめな長さの組に分けて渡しても 0.1501 と同じ', () => {
    const r = rng(1502);
    for (let bits = 1; bits <= 45; bits++) {
      for (const fill of ['rand', 'ones', 'zeros']) {
        const data = new Uint8Array(3000 + (r() % 500));
        for (let i = 0; i < data.length; i++) data[i] = fill === 'ones' ? 255 : fill === 'zeros' ? 0 : r() & 255;
        const now = new E57Stream({ name: 'x', kind: 'int', bits, min: 0, max: 0, scale: 1, offset: 0, scaled: false }), old = new Old(bits);
        for (let at = 0; at < data.length;) { const l = Math.min(data.length - at, r() % 97); now.feed(data.subarray(at, at + l)); old.feed(data.subarray(at, at + l)); at += l; if (!l) at++; }
        expect(now.vals.length, `${bits} ${fill}`).toBe(old.vals.length);
        expect(Array.from(now.vals), `${bits} ${fill}`).toEqual(old.vals);   // 【変更 0.1595】vals は Float64Array
        expect(now.nb).toBe(old.nb);
      }
    }
  });
  test('24 ビットの最大値が続いても符号が付かない', () => {
    const s = new E57Stream({ name: 'x', kind: 'int', bits: 24, min: 0, max: 0, scale: 1, offset: 0, scaled: false });
    s.feed(new Uint8Array(30).fill(255));
    expect(Array.from(s.vals)).toEqual(new Array(10).fill(0xffffff));
  });
});
