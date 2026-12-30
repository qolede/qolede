// 【追加 0.11258】JWW の線種の表 (rust/kernels/src/jww.rs の jww_line_types) を、0.11257 までの TypeScript (tests/unit/ref/jww-9851-ts.ts) と比べる。
// 見出しの線種の設定は乱数 (番号 0〜70・長さ 0〜9・数は正負・小数・NaN・無限大)
import { describe, expect, test } from 'vitest';
import { JwwReader as N } from '../../src/cad-engine/jww/reader';
import { JwwReader as R } from './ref/jww-9851-ts';

let seed = Number(process.env.KERNELS_SEED || 20261227);
const r = () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296;
const ri = (n: number) => Math.floor(r() * n);
const T = Number(process.env.KERNELS_FUZZ || 1500);
const num = () => [0, 1, -1, 0.5, -0.7, r() * 20 - 10, 1e-9, 1e300, -1e-300, 123456.789][ri(10)];

describe('JWW の線種の表 (0.11258)', () => {
  test('見出しなしと乱数の見出しで前の TypeScript と同じ', () => {
    expect(N.jwwLineTypes()).toEqual(R.jwwLineTypes());
    let withSxf = 0, replaced = 0;
    for (let i = 0; i < T; i++) {
      const h: Record<number, number[]> = {};
      for (let j = ri(8); j > 0; j--) h[ri(71)] = Array.from({ length: ri(10) }, () => (r() < 0.7 ? r() * 10 - 5 : num()));
      const a = N.jwwLineTypes(h), b = R.jwwLineTypes(h);
      expect(a).toEqual(b);
      expect(Object.keys(a)).toEqual(Object.keys(b));
      if (Object.keys(a).some(k => k.startsWith('JWW_SXF'))) withSxf++;
      if (Object.keys(h).some(k => Number(k) >= 1 && Number(k) <= 9)) replaced++;
    }
    expect(withSxf).toBeGreaterThan(T / 10);
    expect(replaced).toBeGreaterThan(0);
  });
});
