// 【追加 0.1592】rust/kernels (WebAssembly) の LZH の展開 (-lh4-〜-lh7-・-lh1-) と CRC-16 が、0.1591 までの TypeScript
// (tests/unit/ref/lh5-ts.ts に凍結) と同じ結果・同じ断る理由を返すかを、作った流れと壊した流れで比べる。回数は KERNELS_FUZZ (既定 1500)。
import crypto from 'node:crypto';
import { describe, expect, test } from 'vitest';
import { crc16, lh1Decode, lh5Decode } from '../../src/common/archive/lh5';
import { crc16 as crc16Ts, lh1Decode as lh1Ts, lh5Decode as lh5Ts } from './ref/lh5-ts';
// @ts-expect-error 型の無い .mjs
import { lh1Encode, lhEncode } from '../fixtures/lzh-make.mjs';

const N = Number(process.env.KERNELS_FUZZ || 1500);
const sha = (b: Uint8Array) => crypto.createHash('sha256').update(b).digest('hex');
const fail = (s: string): never => { throw new Error(s); };
const show = (f: () => Uint8Array) => { try { const r = f(); return 'ok ' + r.length + ' ' + sha(r); } catch (e) { return (e as Error).constructor.name + ' ' + (e as Error).message; } };
let seed = 777;
const rnd = (n: number) => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed % n; };
const text = (n: number) => new TextEncoder().encode(Array.from({ length: n }, (_, i) => '測点 No.' + (i % 97) + ' 標高 ' + ((i * 7919) % 1000) / 10 + '\n').join('')).subarray(0, n);
const noise = (n: number) => { const b = new Uint8Array(n); for (let i = 0; i < n; i++) b[i] = rnd(256); return b; };
const PARAMS: Record<number, [number, number]> = { 4: [13, 4], 5: [14, 4], 6: [16, 5], 7: [17, 5] };
const datas = [text(70000), noise(5000), text(300), new Uint8Array(0), new Uint8Array([65])];
const enc5 = datas.flatMap(d => [4, 5, 6, 7].map(m => ({ m, d, z: lhEncode(d, m) as Uint8Array })));
const enc1 = [...datas, noise(40000)].flatMap(d => [false, true].map(far => ({ d, z: lh1Encode(d, far) as Uint8Array })));
const corrupt = (z: Uint8Array) => {
  const b = Uint8Array.from(z);
  switch (rnd(4)) {
    case 0: for (let k = 1 + rnd(3); k > 0 && b.length; k--) b[rnd(b.length)] ^= 1 << rnd(8); return b;
    case 1: for (let k = 1 + rnd(3); k > 0 && b.length; k--) b[rnd(b.length)] = rnd(256); return b;
    case 2: return b.subarray(0, rnd(b.length + 1));
    default: return noise(1 + rnd(300));
  }
};

describe('kernels の LZH', () => {
  test('作った流れが元に戻り、TypeScript と同じ (大きさの食い違いも)', () => {
    for (const { m, d, z } of enc5) {
      const [np, pbit] = PARAMS[m];
      for (const size of [d.length, d.length + 1, Math.max(0, d.length - 1)]) {
        expect(show(() => lh5Decode(z, size, { np, pbit, fail }))).toBe(show(() => lh5Ts(z, size, { np, pbit, fail })));
      }
      expect(Buffer.from(lh5Decode(z, d.length, { np, pbit })).equals(Buffer.from(d))).toBe(true);
    }
    for (const { d, z } of enc1) {
      for (const size of [d.length, d.length + 5]) expect(show(() => lh1Decode(z, size, { fail }))).toBe(show(() => lh1Ts(z, size, { fail })));
      expect(Buffer.from(lh1Decode(z, d.length)).equals(Buffer.from(d))).toBe(true);
    }
  });
  test('既定の失敗の文 (FormatError) も同じ', () => {
    expect(show(() => lh5Decode(new Uint8Array([0, 0]), 10))).toBe(show(() => lh5Ts(new Uint8Array([0, 0]), 10)));
    expect(show(() => lh1Decode(new Uint8Array(0), 10))).toBe(show(() => lh1Ts(new Uint8Array(0), 10)));
  });
  test(`壊した流れ ${N} 回`, () => {
    for (let i = 0; i < N; i++) {
      if (rnd(3)) {
        const { m, d, z } = enc5[rnd(enc5.length)], [np, pbit] = PARAMS[m], c = corrupt(z);
        expect(show(() => lh5Decode(c, d.length, { np, pbit, fail })), 'lh5 i=' + i).toBe(show(() => lh5Ts(c, d.length, { np, pbit, fail })));
      } else {
        const { d, z } = enc1[rnd(enc1.length)], c = corrupt(z);
        expect(show(() => lh1Decode(c, d.length, { fail })), 'lh1 i=' + i).toBe(show(() => lh1Ts(c, d.length, { fail })));
      }
    }
  });
  test('CRC-16', () => {
    for (const d of [...datas, noise(1)]) expect(crc16(d)).toBe(crc16Ts(d));
  });
});
