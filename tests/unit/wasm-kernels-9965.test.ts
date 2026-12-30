// 【追加 0.9965】MPEG-2 の 1 コマの画素の写し (mpeg2.ts の onFrame → rust/mpeg2 の v_i420) が、
// 0.9964 までの TypeScript (tests/unit/ref/mpeg2-frame-ts.ts に凍結) と同じ結果かを比べる。
// 見本は乱数で作る (大きさ・4:2:0・4:2:2・4:4:4・飛び越し走査・壊れた位置)。
// 回数は KERNELS_FUZZ (既定 3000)、種は KERNELS_SEED。
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, test } from 'vitest';
import { frameI420, type SeqPlanes } from './ref/mpeg2-frame-ts';
import { unpackGzipBase64 } from '../../src/common/wasm/base64';

const N = Number(process.env.KERNELS_FUZZ || 3000);
let seed = Number(process.env.KERNELS_SEED || 9965) >>> 0;
const rnd = (n: number) => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return n <= 0 ? 0 : Math.floor((seed / 4294967296) * n); };
const pick = <T>(a: T[]): T => a[rnd(a.length)];
const bytesOf = (n: number) => Array.from({ length: n }, () => rnd(256));

// ---- MPEG-2 の 1 コマ ----
interface M2 { memory: WebAssembly.Memory; alloc(n: number): number; v_i420(...a: number[]): void }
async function mpeg2(): Promise<M2> {
  const txt = fs.readFileSync(path.resolve(__dirname, '../../src/vendor/mpeg2/mpeg2.wasm.br.b64.txt'), 'utf8');
  const bytes = await unpackGzipBase64(txt.replace(/\s+/g, ''));
  return (await WebAssembly.instantiate(bytes)).instance.exports as unknown as M2;
}

describe('MPEG-2 の 1 コマの写し (rust/mpeg2 の v_i420) が 0.9964 の TypeScript と同じ', () => {
  test('乱した大きさ・形', async () => {
    const m = await mpeg2();
    const OUT = 1 << 20;
    const out = m.alloc(OUT) >>> 0;
    const base = m.memory.grow(64) * 65536;   // 増やした所 (4 MB) に面を置く。割り当てには使われない
    const end = m.memory.buffer.byteLength;
    let n = 0, edge = 0;
    for (let i = 0; i < N / 3; i++) {
      const fmt = pick([420, 420, 422, 444, 0]);
      const stride = rnd(8) === 0 ? pick([0, 1, rnd(64)]) : 16 * (1 + rnd(30));
      const codedH = rnd(10) === 0 ? pick([0, 1, rnd(40)]) : 16 * (1 + rnd(24));
      const cw = fmt === 444 ? stride : fmt === 0 ? rnd(400) : stride >> 1, ch = fmt === 420 ? codedH >> 1 : fmt === 0 ? rnd(400) : codedH;
      const sh = rnd(10) === 0 ? pick([0, 1, rnd(5)]) : Math.max(0, codedH - rnd(16));
      const sw = Math.max(0, stride - rnd(16));
      const evenW = rnd(10) === 0 ? rnd(400) & ~1 : sw & ~1, evenH = rnd(10) === 0 ? rnd(400) & ~1 : sh & ~1;
      const w = Math.min(evenW, sw & ~1), h = Math.min(evenH, sh & ~1);
      const imgLen = evenW * evenH * 3 / 2;
      if (imgLen > OUT) continue;
      const ySize = stride * codedH, cSize = cw * ch;
      // 面はふつう増やした所の中。ときどきメモリーの終わり近くに置いて外を読ませる
      const nearEnd = rnd(8) === 0;
      const Y = nearEnd ? end - rnd(ySize + 1) : base + rnd(1000);
      const Cb = nearEnd ? end - rnd(cSize + 1) : base + 1000 + ySize + rnd(100);
      const Cr = nearEnd ? end - rnd(cSize + 1) : base + 1200 + ySize + cSize + rnd(100);
      if (nearEnd) edge++;
      const mem = new Uint8Array(m.memory.buffer);
      for (const [s0, len] of [[Y, ySize + stride], [Cb, cSize + cw], [Cr, cSize + cw]]) for (let p = Math.max(base, s0 - stride); p < Math.min(end, s0 + len); p++) mem[p] = rnd(256);
      const pre = new Uint8Array(imgLen).map(() => rnd(256));   // 前のコマの値 (写さない所に残る)
      const sq: SeqPlanes = { h: sh, stride, cw, ch, codedH };
      const inter = rnd(2) === 0;
      const ref = pre.slice();
      frameI420(mem, Y, Cb, Cr, sq, w, h, inter, ref);
      mem.set(pre, out);
      m.v_i420(Y, Cb, Cr, stride, sh, cw, ch, codedH, w, h, inter ? 1 : 0, out, imgLen);
      const got = new Uint8Array(m.memory.buffer, out, imgLen);
      expect(Buffer.compare(Buffer.from(got), Buffer.from(ref)), 'frame ' + i + ' ' + JSON.stringify({ fmt, stride, codedH, cw, ch, sh, w, h, inter, nearEnd })).toBe(0);
      n++;
    }
    console.log('コマ ' + n + ' (メモリーの終わり近く ' + edge + ')');
    expect(n).toBeGreaterThan(N / 6);
  });
});
