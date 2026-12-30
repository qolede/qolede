// 【追加 0.11531】DXF の押し出しの当てはめ (dxf.ts の flipByCodes: 210・220・230 の正規化・真下なら裏返し・それ以外は任意軸のアルゴリズムで写す) を
//   rust/kernels の cad_geom.rs (cad_ocs の 3、DWG と共通) に移した答え合わせ。凍結した前の TypeScript (tests/unit/ref/flip-codes-ts.ts) と
//   乱数の図形・押し出し (真上・真下・傾き・0・NaN・無限大・大きな値)・高さ (NaN・無限大も) で、答えの図形が -0 と NaN まで同じか比べる。
//   KERNELS_FUZZ で回数、KERNELS_SEED で種
import { describe, expect, test } from 'vitest';
import { DwgHelpers } from '../../src/cad-engine/dwg/helpers';
import type { CadEntity } from '../../src/cad-engine/common/model';
import { maker, num, ocsSeed, pick, rnd, ser } from './ocs-make';
import { flipByCodesTs } from './ref/flip-codes-ts';

const N = Number(process.env.KERNELS_FUZZ || 1500);
ocsSeed(Number(process.env.KERNELS_SEED || 11531));
function run(f: () => CadEntity) { try { return ser(f()); } catch (e) { return (e as Error).constructor.name + ':' + (e as Error).message; } }
const EX = () => rnd() % 4 === 0 ? [0, 0, pick([1, -1, -2, 0, NaN, Infinity, -Infinity])] : rnd() % 6 === 0 ? [pick([1e-10, 1e-7, -1e-7, 0]), pick([0, -1e-10, 2e-6]), -1]
  : rnd() % 8 === 0 ? pick([[NaN, 0, 1], [Infinity, 0, 0], [Infinity, 1, -1], [1e300, 1e300, 1], [0, 0, 0], [-Infinity, Infinity, 1], [1e-320, 0, -1e-320]]) : [num(1), num(1), num(1)];

describe('DXF の押し出しの当てはめ (0.11531)', () => {
  test('flipByCodes', () => {
    let lin = 0;
    for (let i = 0; i < N; i++) {
      const mk = maker(), ex = EX(), elev = rnd() % 6 === 0 ? pick([NaN, Infinity, 0, -0]) : num(20);
      const a = run(() => flipByCodesTs(mk(), ex[0], ex[1], ex[2], elev));
      const b = run(() => DwgHelpers.ocsRun(mk(), 3, [ex[0], ex[1], ex[2], elev, 0, 0]));
      if (a !== run(() => mk())) lin++;
      expect(b, `${i} ${ex} ${elev}`).toBe(a);
    }
    expect(lin).toBeGreaterThan(N / 3);
  });
});
