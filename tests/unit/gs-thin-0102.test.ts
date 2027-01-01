// 段階が上限より大きい時の間引き (上限を小さくして確かめる)。
import { expect, test, vi } from 'vitest';

vi.mock('../../src/common/limits', async o => ({ ...await o<typeof import('../../src/common/limits')>(), GS_MAX_SPLATS: 8 }));
import { readLcc2, type LccDeps } from '../../src/app/formats/points/gs-lcc';

// SPZ version 2 の n 点 (次数 1)
function spz(n: number): Uint8Array {
  const b = new Uint8Array(16 + n * (9 + 1 + 3 + 3 + 3 + 9)), v = new DataView(b.buffer);
  v.setUint32(0, 0x5053474e, true); v.setUint32(4, 2, true); v.setUint32(8, n, true);
  b[12] = 1;
  b.fill(128, 16 + n * 9);
  for (let i = 0; i < n; i++) b[16 + i * 9] = i;
  return b;
}

test('.lcc2 の段階が上限より大きければ、塊ごとに間引いて開く', async () => {
  const lcc2 = { totalLevels: 1, splatType: '.spz', lodSplats: [20], root: { splatFiles: ['a.spz', 'b.spz'], child: [{ data: { '3dgs': { name: 0, count: 10 } } }, { data: { '3dgs': { name: 1, count: 10 } } }] } };
  const deps: LccDeps = {
    sib: () => new Blob([]), alive: () => true, progress: () => { /* */ }, want: null,
    chunk: async (_b, _spz, k) => {
      const b = spz(10), p = k.alloc8(b.length) >>> 0;
      new Uint8Array(k.memory.buffer, p, b.length).set(b);
      expect(k.gs_spz_build(p, b.length, 100)).toBe(0);
      k.free8(p, b.length);
    },
  };
  const r = await readLcc2(new Blob([JSON.stringify(lcc2)]), deps);
  expect([r.total, r.k.gs_count(), r.k.gs_sh_degree()]).toEqual([20, 6, 1]);   // 20 / (8 − 2) → 4 個おきで 3 個ずつ
});
