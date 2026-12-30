// @vitest-environment happy-dom
// 【追加 0.11257】図面で測る・文字を探す所 (吸い付く点・文字の枠・文字探し・長さと面積と角度の書式) を rust/kernels/src/cad_measure.rs にした。
// 0.11256 の TypeScript (tests/unit/ref/cad-measure-11257-ts.ts に凍結) と、乱数の図形 (線・折れ線 (丸み・閉じ)・円弧 (時計回り)・円・点・楕円・スプライン・
// SOLID・ハッチング・文字 (揃え・縦書き・半角全角)・MTEXT・寸法) と乱数の数で、同じ結果かを比べる。三角関数は JS の Math を部品から呼ぶので、数も 1 ビットまで同じ
import { describe, expect, test } from 'vitest';
import { CadArc, CadCircle, CadDimension, CadColor, CadEllipse, CadHatch, CadLine, CadMtext, CadPoint, CadPolyline, CadSolid, CadSpline, CadText, EntityProperties, Point2D } from '../../src/cad-engine/common/model';
import type { CadEntity } from '../../src/cad-engine/common/model';
import * as N from '../../src/cad-engine/common/measure';
import * as R from './ref/cad-measure-11257-ts';

let seed = Number(process.env.KERNELS_SEED || 20261226);
const r = () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296;
const ri = (n: number) => Math.floor(r() * n);
const pick = <T,>(a: T[]): T => a[ri(a.length)];
const T = Number(process.env.KERNELS_FUZZ || 1500);
const props = EntityProperties.of('0', CadColor.byIndex(7), '', 0.13);
const num = () => pick([0, 1, -1, 100.5, r() * 1000 - 500, r() * 1e-3, (r() - 0.5) * 1e6, 3.14159, 360, 90, -270, 45.5]);
const pt = () => new Point2D(num(), num());
const TEXTS = ['abc', 'ＡＢＣ　全角 text', 'ｱｲｳ', 'line1\nline2\nline3', '', '  ', '日本語の文字列', '{\\fMS Gothic;フォント}\\P次の行', '\\H2x;大きく\\~空白', 'a{b}c', '𠮷野家', 'x'.repeat(450), '\\\\逃げ\\X', 'Σ ΑΣ İ ǅ'];

function ent(): CadEntity {
  const k = ri(14);
  if (k === 0) return new CadLine(pt(), pt(), props);
  if (k === 1) return new CadPolyline(Array.from({ length: ri(6) }, () => new CadPolyline.Vertex(pt(), r() < 0.3 ? num() : 0)), r() < 0.4, props);
  if (k === 2) return new CadArc(pt(), Math.abs(num()), num(), num(), props, r() < 0.4);
  if (k === 3) return new CadCircle(pt(), Math.abs(num()), props);
  if (k === 4) return new CadPoint(pt(), props);
  if (k === 5) return new CadEllipse(pt(), pt(), r(), num() / 100, num() / 100, props);
  if (k === 6) return new CadSpline(3, 0, [0, 0, 0, 0, 1, 1, 1, 1], [pt(), pt(), pt(), pt()], r() < 0.5 ? [pt(), pt()] : [], props);
  if (k === 7) return new CadSolid(pt(), pt(), pt(), r() < 0.5 ? pt() : null, props);
  if (k === 8) return new CadHatch([Array.from({ length: 3 + ri(3) }, pt), ...(r() < 0.3 ? [Array.from({ length: 3 }, pt)] : [])], 0, 'SOLID', 0, 1, props);
  if (k === 9 || k === 10) {
    const t = new CadText(pt(), pick([0, 2.5, -3, 10, NaN]), pick(TEXTS), pick([0, 30, -45, 90, undefined as unknown as number]), pick([1, 0, 0.7, NaN]), '', ri(6), ri(4), r() < 0.5 ? pt() : null, r() < 0.2, props);
    if (r() < 0.2) { t.fitW = pick([0, 5, -7, NaN, 12.5]); }
    if (r() < 0.1) (t as { isVert: boolean }).isVert = true;
    return t;
  }
  if (k === 11) return new CadMtext(pt(), pick([0, 2.5, 10, -4]), pick(TEXTS), pick([0, 30]), pick([0, 50]), pick([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10]), '', props);
  if (k === 12) return new CadDimension('', r() < 0.7 ? pt() : null, pt(), r() < 0.7 ? pt() : null, r() < 0.7 ? pt() : null, 0, '', 1, 0, props);
  return new CadLine(pt(), pt(), props);
}
function groups(n: number) {
  const mk = () => Array.from({ length: n }, ent);
  const a = mk(), b = mk();
  const hid = new Set<CadEntity>([...a, ...b].filter(() => r() < 0.1));
  const f = (e: CadEntity) => (a.indexOf(e) + 1) / 7;
  return [{ ents: a, f, hidden: (e: CadEntity) => hid.has(e) }, { ents: b, f: () => 1 }];
}
describe('図面で測る・文字を探す所を rust/kernels に (0.11257)', () => {
  test('吸い付く点・文字を集める・文字の枠', () => {
    let npts = 0, ntext = 0, ntrunc = 0, nframe = 0;
    for (let t = 0; t < T / 5; t++) {
      const gs = groups(ri(30));
      const max = pick([5, 20, 1000, 0]);
      const sn = N.collectSnaps(gs, max); npts += sn.pts.length; if (sn.truncated) ntrunc++;
      expect(sn).toEqual(R.collectSnaps(gs, max));
      const tmax = pick([1, 3, 100]);
      const tx = N.collectTexts(gs, tmax); ntext += tx.length;
      expect(tx).toEqual(R.collectTexts(gs, tmax));
      for (const g of gs) for (const e of g.ents) if (e instanceof CadText || e instanceof CadMtext) { const fr = N.textFrame(e); if (fr) nframe++; expect(fr).toEqual(R.textFrame(e)); }
    }
    expect(npts).toBeGreaterThan(500); expect(ntext).toBeGreaterThan(50); expect(ntrunc).toBeGreaterThan(5); expect(nframe).toBeGreaterThan(50);
  });
  test('MTEXT の書式・文字探し', () => {
    for (let t = 0; t < T; t++) {
      const s = Array.from({ length: ri(6) }, () => pick(TEXTS.concat(['\\P', '\\p', '\\fArial|b0;', '\\;', '\\', '{', '}', '\n', ' \t ', '\\~', '\\A1;']))).join(pick(['', ' ', '\n']));
      expect(N.plainMtext(s)).toBe(R.plainMtext(s));
    }
    for (let t = 0; t < T / 5; t++) {
      const hits = Array.from({ length: ri(15) }, () => ({ text: pick(TEXTS.concat(['ＡｂＣ', 'abc', 'ABC 1', 'Ａ Ｂ'])), x: pick([0, 1, 5, r() * 10]), y: pick([0, 1, 5, r() * 10]), h: 1, rot: 0, box: [] }));
      const q = pick(['abc', 'ＡＢＣ', 'a b', '', ' ', 'text', '全角', 'σ', 'ς', 'i̇', '1']);
      expect(N.findTexts(hits, q)).toEqual(R.findTexts(hits, q));
    }
  });
  test('長さ・面積・角度・縮尺の書式', () => {
    const v = () => pick([0, -0, 1, -1, 0.05, 999.95, 999.949, 1000, 1234.5678, 12345.6789, 1e6, 123456789.123, 0.0001, 5e-7, 9999.9995, r() * 1e5, -r() * 1e4, 1e21, 1.5e22, NaN, Infinity, -Infinity, 10000, 99999.5, 2.5, 0.5, 1.005, 8.345]);
    for (let t = 0; t < T * 2; t++) {
      const a = v(), b = v();
      expect(N.fmtLen(a)).toBe(R.fmtLen(a));
      expect(N.fmtArea(a)).toBe(R.fmtArea(a));
      expect(N.fmtSigned(a)).toBe(R.fmtSigned(a));
      expect(N.fmtAngle(a, b)).toBe(R.fmtAngle(a, b));
      expect(N.scaleLabel(a, b)).toBe(R.scaleLabel(a, b));
    }
    for (let t = 0; t < T / 3; t++) {
      const p = Array.from({ length: ri(8) }, () => ({ x: num(), y: num() }));
      expect(N.polyLength(p)).toBe(R.polyLength(p));
      expect(N.polyArea(p)).toBe(R.polyArea(p));
    }
  });
});
