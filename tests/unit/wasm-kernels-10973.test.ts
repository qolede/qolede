// 【追加 0.10973】Jw_cad の点コードの付いた点 (矢印・点マーカー) の形を部品 (rust/kernels の sxf_feat.rs の sxf_mark) に移した道が、
// 0.10972 の道 (tests/unit/ref/sxf-10971/sxf-annot.ts の SxfAnnot.arrow・marker) と同じ図形を作るかを比べる。
// 乱数のコード (範囲の外・小数も)・位置 (NaN・無限も)・向き・回転・倍率 (0・負・NaN も) で、図形の種類と持ち物 (属性の共有も) を比べる。回数は KERNELS_FUZZ (既定 3000)
import { describe, expect, test } from 'vitest';
import { JwwReader } from '../../src/cad-engine/jww/reader';
import { CadColor, CadPoint, EntityProperties, Point2D } from '../../src/cad-engine/common/model';
import type { CadEntity } from '../../src/cad-engine/common/model';
import { SxfAnnot } from './ref/sxf-10971/sxf-annot';

const N = Number(process.env.KERNELS_FUZZ || 3000);
let seed = Number(process.env.KERNELS_SEED || 10973);
const rnd = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 4294967296; };
const pick = <T>(a: T[]): T => a[Math.floor(rnd() * a.length)];

/** 0.10972 の JwwReader.tenMarker */
function oldTen(code: number, x: number, y: number, cos: number, sin: number, deg: number, scale: number, p: EntityProperties): CadEntity[] {
  let out: CadEntity[] = [];
  // 【変更 0.14101】Jw_cad の 8 (波形) は SXF の 1/√2 倍、10 (斜線) は 2 倍
  const k = scale > 0 && Number.isFinite(scale) ? scale : 1;
  if (code >= 1 && code <= 11) out = SxfAnnot.arrow(code, x, y, cos, sin, code === 8 ? k * Math.SQRT1_2 : code === 10 ? k * 2 : scale, p);
  else if (code <= -1 && code >= -7) out = SxfAnnot.marker(-code, x, y, deg, scale, p);
  if (!out.length) return [new CadPoint(new Point2D(x, y), p)];
  for (const e of out) {
    const q = e.properties();
    if (q === p) continue;
    q.penNumber = p.penNumber;
    q.jwwMark = true;   // 【追加 0.14101】
    if (e.constructor.name === 'CadHatch') (e as CadEntity & { opaque?: boolean }).opaque = true;   // 【追加 0.14251】
    if (p.jwwScreenColor) q.jwwScreenColor = p.jwwScreenColor;
  }
  return out;
}
function fp(ents: CadEntity[]): string {
  const seen = new Map<object, number>();
  const norm = (v: unknown): unknown => {
    if (typeof v === 'number') return Object.is(v, -0) ? '-0' : String(v);
    if (typeof v === 'function' || v === undefined) return undefined;
    if (v && typeof v === 'object') {
      if (seen.has(v)) return '[seen ' + seen.get(v) + ']';
      seen.set(v, seen.size);
      if (Array.isArray(v)) return v.map(norm);
      const o: Record<string, unknown> = { cls: v.constructor?.name };
      for (const k of Object.keys(v).sort()) { const x = norm((v as Record<string, unknown>)[k]); if (x !== undefined) o[k] = x; }
      return o;
    }
    return v;
  };
  return JSON.stringify(norm(ents));
}
function props(): EntityProperties {
  const p = EntityProperties.of('h1', 'L' + Math.floor(rnd() * 3), CadColor.fromHex(pick(['#ff0000', '#00ff00', '#123456']), CadColor.RGB), pick(['DASHED', 'CONTINUOUS', '']), pick([0.25, 0.5, undefined as unknown as number]));
  p.penNumber = Math.floor(rnd() * 9);
  if (rnd() < 0.5) p.jwwScreenColor = CadColor.fromHex(pick(['#000000', '#ff8000']), CadColor.RGB);
  if (rnd() < 0.3) p.pointMm = 0.5;
  return p;
}
const num = (big: number) => pick([0, -0, 1, -1, NaN, Infinity, -Infinity, 1e300, (rnd() - 0.5) * big, (rnd() - 0.5) * big, (rnd() - 0.5) * big]);

describe('Jw_cad の点の矢印・点マーカーを部品で作る (0.10973)', () => {
  test('乱数のコード・位置・向き・倍率', () => {
    let shapes = 0;
    for (let i = 0; i < N; i++) {
      const code = rnd() < 0.9 ? Math.floor(rnd() * 21) - 9 : pick([0.5, 1.5, -2.5, 11.5, NaN]);
      const x = num(2000), y = num(2000), a = rnd() * 2 * Math.PI;
      const c = rnd() < 0.1 ? 0 : Math.cos(a), s = rnd() < 0.1 ? 0 : Math.sin(a);
      const deg = rnd() < 0.1 ? NaN : a * 180 / Math.PI, scale = pick([0, -1, NaN, 1, 2.5, rnd() * 10]);
      seed ^= 0; const s0 = seed;
      const p1 = props(); seed = s0; const p2 = props();
      const a1 = fp(JwwReader.tenMarker(code, x, y, c, s, deg, scale, p1)), a2 = fp(oldTen(code, x, y, c, s, deg, scale, p2));
      expect(a1, JSON.stringify([code, x, y, c, s, deg, scale])).toBe(a2);
      if (!a1.includes('"CadPoint"')) shapes++;
    }
    expect(shapes).toBeGreaterThan(N / 3);
  });
});
