// 【追加 0.11401】R2013 からの DWG の立体の保管庫 (AcDb:AcDsPrototype_1b) の読みを rust/kernels の dwg_acds.rs に移した答え合わせ。凍結した前の
//   TypeScript (tests/unit/ref/dwg-acds-ts.ts) と乱数の区画で、ハンドル → 中身の表 (並び・同じ中身を指す記録) と投げる誤りが同じか比べる。
//   KERNELS_FUZZ で回数、KERNELS_SEED で種
import { describe, expect, test } from 'vitest';
import { readAcDsSolids } from '../../src/cad-engine/dwg-acds';
import { readAcDsSolidsTs } from './ref/dwg-acds-ts';
import { acdsMaker } from './dwg-acds-make';

const N = Number(process.env.KERNELS_FUZZ || 2000);
const make = acdsMaker(Number(process.env.KERNELS_SEED || 11401));
function view(f: () => Map<bigint, Uint8Array>) {
  try {
    const m = f(), objs: Uint8Array[] = [];
    return [...m].map(([h, d]) => { let k = objs.indexOf(d); if (k < 0) { objs.push(d); k = objs.length - 1; } return [String(h), k, [...d].join(',')]; });
  } catch (e) { return (e as Error).constructor.name + ':' + (e as Error).message; }
}

describe('DWG の立体の保管庫 (0.11401)', () => {
  test('前の TypeScript と同じ', () => {
    let found = 0, big = 0, errs = 0;
    for (let i = 0; i < N; i++) {
      const u = make();
      const a = view(() => readAcDsSolidsTs(u)), b = view(() => readAcDsSolids(u));
      expect(b, String(i)).toEqual(a);
      if (typeof a === 'string') errs++;
      else { if (a.length) found++; if (a.some(r => String(r[2]).includes('66,73,71'))) big++; }
    }
    expect(found).toBeGreaterThan(N / 6);
    expect(big).toBeGreaterThan(N / 50);
    expect(errs).toBeGreaterThan(N / 50);
  });
});
