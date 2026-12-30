// 【追加 0.11055】rust/kernels の jsutil.rs の js_sort_by (V8 の TimSort の写し) が、本物の Array.prototype.sort と同じ並びにするか。
//   比べる関数に NaN の混じった a − b (筋の通らない比べ方) を使い、長さを変えて (64 以上は走りの合わせと galloping も通る) 比べる。
//   KERNELS_FUZZ で回数、KERNELS_SEED で乱数の種
import { describe, expect, test } from 'vitest';
import { kernelsF64, openKernels } from '../../src/common/wasm/kernels';

const N = Number(process.env.KERNELS_FUZZ || 3000);
let seed = Number(process.env.KERNELS_SEED || 11832) >>> 0;
const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed >>> 8; };   // 【変更 0.11181】下の桁は周期が短いので上の桁を使う

describe('V8 と同じ並べ替え (js_sort_by)', () => {
  test(`乱数の並び ${N} 個`, () => {
    const k = openKernels();
    for (let t = 0; t < N; t++) {
      const n = pickLen();
      const kinds = rnd() % 6;
      const v = Array.from({ length: n }, (_, i) => {
        const r = rnd() % 100;
        if (kinds >= 1 && r < [0, 3, 10, 30, 1, 50][kinds]) return NaN;
        if (kinds === 4) return i % 7 === 0 ? -i : i;   // ほとんど並んだもの (走りの長い並び)
        if (kinds === 5) return n - i;   // 逆さ
        return rnd() % (rnd() & 1 ? 5 : 1000);
      });
      const want = Array.from({ length: n }, (_, i) => i).sort((i, j) => v[i] - v[j]);
      const p = k.alloc8(Math.max(8, n * 8)) >>> 0;
      new Float64Array(k.memory.buffer, p, n).set(v);
      k.js_sort_check(p, n);
      const got = Array.from(kernelsF64(k));
      k.f64_free();
      k.free8(p, Math.max(8, n * 8));
      expect(got, `組 ${t} 長さ ${n}`).toEqual(want);
    }
  }, 600_000);
});
function pickLen() {
  const r = rnd() % 10;
  return r < 4 ? rnd() % 70 : r < 8 ? 60 + rnd() % 200 : rnd() % 3000;
}
