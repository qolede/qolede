// 【追加 0.9411】rust/kernels の plane.rs (平面直角座標と緯度経度の変換。三角関数は JS の Math を import) が、0.9401 までの TypeScript
// (tests/unit/ref/plane-coords-ts.ts に凍結) と 1 ビットも同じ値・同じ例外を返すかを比べる。回数は KERNELS_FUZZ (既定 3000) × 系 19。
import { describe, expect, test } from 'vitest';
import { PlaneCoords } from '../../src/app/formats/geo/plane-coords';
import * as Ref from './ref/plane-coords-ts';

const N = Number(process.env.KERNELS_FUZZ || 3000);
let seed = Number(process.env.KERNELS_SEED || 9382);
const rnd = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 2 ** 32; };
// NaN はどれも NaN (JS からは中のビットの違いが見えない。WebAssembly と JS で NaN のビットが違うことがある)
const bits = (v: number) => { if (Number.isNaN(v)) return "nan"; const d = new DataView(new ArrayBuffer(8)); d.setFloat64(0, v); return d.getBigUint64(0).toString(16); };
const show = (f: () => [number, number]) => { try { return f().map(bits).join(','); } catch (e) { return (e as Error).constructor.name + ' ' + (e as Error).message; } };
/** 値の候補 (ふつうの範囲・遠い所・0・-0・NaN・無限大・とても小さい値) */
function val(span: number): number {
  const r = rnd();
  if (r < 0.75) return (rnd() * 2 - 1) * span;
  if (r < 0.85) return (rnd() * 2 - 1) * span * 1000;
  return [0, -0, NaN, Infinity, -Infinity, 1e-300, -5e-324, 1e300][Math.floor(rnd() * 8)];
}

describe('平面直角座標 ⇄ 緯度経度 (plane.rs)', () => {
  test('原点の表', () => {
    expect(PlaneCoords.ORIGIN.map(o => o.map(bits).join(','))).toEqual(Ref.PlaneCoords.ORIGIN.map(o => o.map(bits).join(',')));
  });
  test('平面直角 → 緯度経度 ' + N * 19 + ' 点', () => {
    for (let z = 1; z <= 19; z++) {
      for (let i = 0; i < N; i++) {
        const x = val(300000), y = val(300000);
        const a = show(() => PlaneCoords.toLatLon(z, x, y)), b = show(() => Ref.PlaneCoords.toLatLon(z, x, y));
        if (a !== b) expect({ z, x, y, a }).toEqual({ z, x, y, a: b });
      }
    }
  });
  test('緯度経度 → 平面直角 ' + N * 19 + ' 点', () => {
    for (let z = 1; z <= 19; z++) {
      const [la0, lo0] = Ref.PlaneCoords.ORIGIN[z - 1];
      for (let i = 0; i < N; i++) {
        const lat = la0 + val(3), lon = lo0 + val(3);
        const a = show(() => PlaneCoords.fromLatLon(z, lat, lon)), b = show(() => Ref.PlaneCoords.fromLatLon(z, lat, lon));
        if (a !== b) expect({ z, lat, lon, a }).toEqual({ z, lat, lon, a: b });
      }
    }
  });
  test('行って戻る (緯度経度 → 平面直角 → 緯度経度) も同じ', () => {
    for (let i = 0; i < N; i++) {
      const z = 1 + Math.floor(rnd() * 19);
      const p = PlaneCoords.fromLatLon(z, 20 + rnd() * 26, 122 + rnd() * 32), q = Ref.PlaneCoords.fromLatLon(z, 20 + rnd() * 26, 122 + rnd() * 32);
      expect(show(() => PlaneCoords.toLatLon(z, p[0], p[1]))).toBe(show(() => Ref.PlaneCoords.toLatLon(z, p[0], p[1])));
      expect(show(() => PlaneCoords.toLatLon(z, q[0], q[1]))).toBe(show(() => Ref.PlaneCoords.toLatLon(z, q[0], q[1])));
    }
  });
  test('系の外は前と同じ例外', () => {
    for (const z of [0, 20, -1, 1.5, NaN, Infinity, -0, 19.000001])
      for (const f of ['toLatLon', 'fromLatLon'] as const)
        expect(show(() => PlaneCoords[f](z, 1, 1))).toBe(show(() => Ref.PlaneCoords[f](z, 1, 1)));
  });
});
