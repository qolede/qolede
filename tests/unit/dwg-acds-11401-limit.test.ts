// 【追加 0.11401】立体の保管庫の読み (dwg_acds.rs) を、立体 1 つの上限 CAD_ACIS_BYTES を小さくして (18・40 バイト。小さな SAB は 17 バイト、大きな塊の SAB は 19 バイト) 前の TypeScript と比べる。
//   本当の上限 (64 MB) では乱数の区画が届かない「記録が上限を超える」「全部で上限の 4 倍を超える」「大きな塊のページを読む数の上限」の
//   境目を通す。区画は dwg-acds-make.ts (大きな塊を多めに)
import { describe, expect, test, vi } from 'vitest';
import { readAcDsSolids } from '../../src/cad-engine/dwg-acds';
import { readAcDsSolidsTs } from './ref/dwg-acds-ts';
import { acdsMaker } from './dwg-acds-make';

const lim = vi.hoisted(() => ({ max: 18 }));
vi.mock('../../src/common/limits', async (orig) => ({ ...(await orig<typeof import('../../src/common/limits')>()), get CAD_ACIS_BYTES() { return lim.max; } }));

const N = Number(process.env.KERNELS_FUZZ || 2000);
function view(f: () => Map<bigint, Uint8Array>) {
  try { return [...f()].map(([h, d]) => [String(h), [...d].join(',')]); } catch (e) { return (e as Error).constructor.name + ':' + (e as Error).message; }
}

describe('DWG の立体の保管庫 (0.11401、上限を小さく)', () => {
  test('前の TypeScript と同じ', () => {
    for (const [seed, bigOnly, max] of [[114011, false, 18], [114012, true, 18], [114013, true, 40], [114014, false, 40], [114015, 'mix', 40]] as const) {
      lim.max = max;
      const make = acdsMaker(seed + Number(process.env.KERNELS_SEED || 0), { bigOnly: bigOnly === true, mix: bigOnly === 'mix' });
      let found = 0;
      for (let i = 0; i < N; i++) {
        const u = make();
        const a = view(() => readAcDsSolidsTs(u)), b = view(() => readAcDsSolids(u));
        expect(b, seed + ':' + i).toEqual(a);
        if (typeof a !== 'string' && a.length) found++;
      }
      if (!(bigOnly && max === 18)) expect(found, String(seed)).toBeGreaterThan(N / 20);
    }
  });
  test('大きな塊のページを読む数が段の数を超えたら、後ろの記録も読まずにやめる', () => {
    // 段 4 つ (段 1 = データの表)。表の 1 つ目 = 段 3 の大きな塊 (5 ページ、どれも段 3)、2 つ目 = 段 2 の小さな SAB。
    // 5 ページ目で読んだページの数 (5) が段の数 (4) を超え、そこで全部やめる (段 2 の SAB は出さない)
    lim.max = 40;
    const at = (i: number) => 64 + i * 384, u = new Uint8Array(64 + 5 * 384), dv = new DataView(u.buffer);
    dv.setUint32(24, at(0), true); dv.setUint32(32, 4, true); dv.setUint32(40, 1, true);
    for (let i = 0; i < 4; i++) { dv.setBigUint64(at(0) + 48 + i * 12, BigInt(at(i)), true); dv.setUint32(at(i) + 16, 384, true); }
    const di = at(1) + 48;
    dv.setUint32(di, 2, true); dv.setUint32(di + 8, 3, true); dv.setUint32(di + 20, 2, true);
    dv.setBigUint64(at(3) + 56, 0xd01n, true); dv.setUint32(at(3) + 64, 96, true);
    const p = at(3) + 96;
    dv.setUint32(p, 0xbb106bb1, true); dv.setBigUint64(p + 4, 20n, true); dv.setUint32(p + 12, 5, true);
    for (let k = 0; k < 5; k++) dv.setUint32(p + 36 + k * 8, 3, true);
    dv.setBigUint64(at(3) + 72, 4n, true);
    dv.setBigUint64(at(2) + 56, 0xd02n, true); dv.setUint32(at(2) + 64, 96, true);
    const sab = [...'ACIS BinaryFilex1'].map(c => c.charCodeAt(0));
    dv.setUint32(at(2) + 96, sab.length, true); u.set(sab, at(2) + 100);
    expect(view(() => readAcDsSolidsTs(u))).toEqual([]);
    expect(view(() => readAcDsSolids(u))).toEqual([]);
    // ページを 3 にすると上限に届かず、段 2 の SAB を出す (並びが正しい確かめ)
    dv.setUint32(p + 12, 3, true);
    expect(view(() => readAcDsSolidsTs(u))).toEqual([['3330', sab.join(',')]]);
    expect(view(() => readAcDsSolids(u))).toEqual([['3330', sab.join(',')]]);
  });
});
