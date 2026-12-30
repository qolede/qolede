// 【追加 0.10991】Jw_cad の 2.5D (高さ・奥行の文字) から立体の線を作る計算を部品 (rust/kernels の jww_25d.rs) に移した道が、
// 0.10990 の道 (tests/unit/ref/jww25d-10991/jww-25d.ts) と同じ線・色・原点・数になるかを比べる。
// 乱数の図面 (線・円・円弧・楕円・点、線色 5・6 の立面の印、同じ位置の文字、壊れた角度や値) と乱数の文字で両方を呼ぶ。
// 回数は KERNELS_FUZZ (既定 1500)。KERNELS_BENCH=1 で時間も出す
import { describe, expect, test } from 'vitest';
import { CadArc, CadCircle, CadColor, CadEllipse, CadEntity, CadLine, CadPoint, CadText, EntityProperties, Point2D } from '../../src/cad-engine/index';
import { Jww25dBuilder, jww25dValues, type Jww25dLabel } from '../../src/cad-engine/jww/solid25d';
import { Jww25dBuilder as RefBuilder, jww25dValues as refValues } from './ref/jww25d-10991/jww-25d';

const N = Number(process.env.KERNELS_FUZZ || 1500);
let seed = Number(process.env.KERNELS_SEED || 10991);
const rnd = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 4294967296; };
const pick = <T>(a: readonly T[]): T => a[Math.floor(rnd() * a.length)];
const int = (n: number) => Math.floor(rnd() * n);

// 数の値は -0・NaN・±Infinity も見分けて比べる (型付き配列は配列にする)
const fp = (v: unknown) => JSON.stringify(v, (_k, x) => {
  if (x instanceof Float32Array || x instanceof Uint8Array) return Array.from(x as ArrayLike<number>).map(y => Object.is(y, -0) ? '-0' : Number.isFinite(y) ? y : String(y));
  return typeof x === 'number' ? (Object.is(x, -0) ? '-0' : Number.isFinite(x) ? x : String(x)) : x;
});

const LAYERS = ['0', '1', '2', 'A', '3'];
const grid = () => pick([0, 10, 20, 30, 12.5, -10, 100, 0.0005, 5.0004, int(50)]);
const col = () => rnd() < 0.2 ? CadColor.byLayer() : CadColor.of({ r: int(256), g: int(256), b: int(256) });
const props = (layer: string) => { const p = EntityProperties.of(layer, col(), '', -1); p.penNumber = pick([1, 2, 5, 5, 6, 6, 3]); return p; };
const pt = () => new Point2D(grid(), grid());
const ang = () => pick([0, 90, 180, 270, 45, 360, -90, 30, int(720) - 360, 1e12, NaN, Infinity]);
function entity(): CadEntity {
  const layer = pick(LAYERS);
  const r = rnd();
  if (r < 0.45) return new CadLine(pt(), pt(), props(layer));
  if (r < 0.55) return new CadCircle(pt(), pick([1, 5, 0.5, 10, 0]), props(layer));
  if (r < 0.65) return new CadArc(pt(), pick([1, 5, 10]), ang(), ang(), props(layer), rnd() < 0.3);
  if (r < 0.72) return new CadEllipse(pt(), new Point2D(pick([5, 0, -3, 2]), pick([0, 2, 1])), pick([0.5, 1, 0.2, 2]), pick([0, Math.PI / 3, 1, -2, 1e18, NaN]), pick([Math.PI * 2, Math.PI, 0.5, 1e13, 7, Infinity]), props(layer));
  if (r < 0.9) return new CadPoint(pt(), props(layer));
  return new CadText(pt(), 2.5, 'x', 0, 1, 'STANDARD', 0, 0, null, props(layer));
}
const label = (): Jww25dLabel => ({
  layer: pick([...LAYERS, 'none']), x: grid(), y: grid(),
  text: pick(['1', '2.5', '0 , 3', '1,2', '-.5', '+2', '1.', ' 3 ', '3 ，4', '1,2,3', '2d', '1000.3,-.15', '', 'x', '1e2', '０', '12 , 11.8', '.', '5 ,', ' 1 , 1 ', '\u30001'])
});

describe('Jw_cad の 2.5D を部品で作る (0.10991)', () => {
  test('文字の値 (jww25dValues) は前の TS と同じ', () => {
    for (let i = 0; i < 2000; i++) {
      const t = label().text + pick(['', ' ', ',1', '.5']), u = pick([1, 1000]);
      expect(fp(jww25dValues(t, u)), t).toBe(fp(refValues(t, u)));
    }
  });
  test('乱数の図面で前の TS と同じ立体の線', () => {
    let tNew = 0, tRef = 0, diff = 0, some = 0;
    for (let i = 0; i < N; i++) {
      const ents = Array.from({ length: int(40) }, entity);
      // 文字は図形の端・中心にも置く
      const labels: Jww25dLabel[] = Array.from({ length: int(15) }, label);
      for (const e of ents) if (rnd() < 0.4) {
        const p = e instanceof CadLine ? (rnd() < 0.5 ? e.start() : e.end()) : e instanceof CadPoint ? e.position() : (e as CadCircle).center?.();
        if (p) labels.push({ ...label(), layer: e._props.layerName, x: p.x, y: p.y });
      }
      const groupOf = new Map(LAYERS.map((l, k) => [l, k % 3] as const));
      const scales = [pick([1, 100, 50]), pick([0, -1, 20]), 1];
      const unit = pick([1, 1000]);
      let t0 = performance.now();
      let a: string;
      try { a = fp(Jww25dBuilder.build(ents, labels, groupOf, scales, unit)); } catch (e) { a = 'ERR ' + (e as Error).message; }
      tNew += performance.now() - t0;
      t0 = performance.now();
      let b: string;
      try { b = fp(RefBuilder.build(ents, labels, groupOf, scales, unit)); } catch (e) { b = 'ERR ' + (e as Error).message; }
      tRef += performance.now() - t0;
      if (b !== 'null') some++;
      if (a !== b && diff++ < 2) console.log(i, '\nNEW', a.slice(0, 3000), '\nREF', b.slice(0, 3000));
    }
    if (process.env.KERNELS_BENCH) console.log('結果あり', some, '/', N, 'new', tNew.toFixed(0), 'ms ref', tRef.toFixed(0), 'ms');
    expect(diff).toBe(0);
    expect(some).toBeGreaterThan(N / 3);
  });
});
