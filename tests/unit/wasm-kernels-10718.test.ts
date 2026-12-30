// 【追加 0.10718】Excel の表示形式 (rust/kernels/src/numfmt.rs) を、0.10717 までの TypeScript (tests/unit/ref/numfmt-ts.ts) と比べる。
// 組み込みの書式 (0〜58) と、乱して組んだ書式 (数字の置き場・桁区切り・千で割る・%・指数・分数 (固定の分母も)・日付・時刻・経過時間・秒の小数・
// 和暦・[DBNum1〜3]・[QdPlace]・[QdMan]・[QdLo]・色・条件・文字の区分・"…"・\・_・*・[$¥-411]・Windows の日付と時刻) に、
// 乱した数 (整数・小数・負・とても大きい・とても小さい・日付の範囲の端・丸めの境目)・文字列・幅・1904 年基準を当てて、文と色が同じかを見る。
// 回数は KERNELS_FUZZ (既定 3000)、種は KERNELS_SEED。
// 認めた違い: 色の欄の名前が Object.prototype の名前 ([constructor] など) のとき、前は色に関数が入り、今は色なし (null)。
import { describe, expect, test } from 'vitest';
import { NumFmt } from '../../src/office-core/common/numfmt';
import { NumFmt as Ref } from './ref/numfmt-ts';

const FUZZ = Number(process.env.KERNELS_FUZZ || 3000);
let seed = Number(process.env.KERNELS_SEED || 10718) >>> 0;
const rnd = (n: number) => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return n <= 0 ? 0 : Math.floor((seed / 4294967296) * n); };
const pick = <T>(a: readonly T[]): T => a[rnd(a.length)]!;
const NUMP = ['0', '#', '?', '0', '0', '#,##0', '#,##0.00', '0.0', '.', ',', '%', '0.00E+00', 'E-', 'e+', '##0.0E+0', '# ?/?', '# ??/??', '?/8', '# ?/10', '?/100', '0 ?/?',
  '/', ' ', '"円"', '"mm"', '\\-', '_ ', '_)', '* ', '[Red]', '[赤]', '[Color 10]', '[COLOR99]', '[Blue]', '[>=1000]', '[<0]', '[<=-1]', '[=0]', '[<>5]', '[>1e3]', '[<1.2.3]',
  '[DBNum1]', '[DBNum2]', '[DBNum3]', '[QdPlace]', '[QdMan]', '[QdLo]', '[$¥-411]', '[$$-409]', '[$-411]', '[$-ja-JP-x-gannen]', 'General', 'G/標準', '@', '"様"', '000-0000',
  '\\#', ',', ',,', '0,', '0,.0', '"約"', '[constructor]', '[toString]', '1', '23', '\uD800', 'é'];
const DATEP = ['yyyy', 'yy', 'm', 'mm', 'mmm', 'mmmm', 'mmmmm', 'd', 'dd', 'ddd', 'dddd', 'aaa', 'aaaa', 'h', 'hh', 'm', 'mm', 's', 'ss', 'ss.0', 'ss.000', 'ss.00000', ':', '/', '-',
  ' ', '"年"', '"月"', '"日"', 'AM/PM', 'am/pm', 'A/P', '午前/午後', '[h]', '[hh]', '[mm]', '[ss]', '[HHHH]', 'g', 'gg', 'ggg', 'e', 'ee', 'bb', 'bbbb', 'b', '[$-411]', '[$-x-gannen]',
  '[DBNum1]', '[DBNum2]', '[DBNum3]', '[$-F800]', '[$-x-systime]', '[$-F400]dddd', '.', '0', '#', '%', ',', 'G', 'E', 'yyyy/m/d', 'h:mm:ss', '[Red]'];
function code(): string {
  if (!rnd(5)) return Ref.codeFor(rnd(60), null);
  const part = () => { const P = rnd(2) ? NUMP : DATEP; let s = ''; for (let i = 1 + rnd(6); i > 0; i--) s += pick(P); return s; };
  let c = part();
  for (let i = rnd(4); i > 0; i--) c += ';' + (rnd(5) ? part() : '');
  return rnd(20) ? c : c.slice(0, rnd(c.length + 1));
}
function value(): unknown {
  switch (rnd(12)) {
    case 0: return pick([0, -0, 1, -1, 0.5, -0.5, 1.005, 2.675, 0.95, 999960, 1e15, 12345678901234568, 1e21, 1e-10, 5e-324, 1.7976931348623157e308, 60, 59, 61, 2958465, 2958465.9999999, 2958466, 2957003, 2957004]);
    case 1: return (rnd(2) ? -1 : 1) * rnd(100000);
    case 2: return (rnd(2) ? -1 : 1) * rnd(1e6) / pick([1, 10, 100, 1000, 3, 7, 1e4]);
    case 3: return rnd(3000000) + rnd(86400) / 86400;
    case 4: return Math.random() * 10 ** (rnd(40) - 20) * (rnd(3) ? 1 : -1);
    case 5: return pick(['abc', '', '様', '1', 'a\uD800']);
    case 6: return pick([true, false, NaN, Infinity, null, undefined]);
    case 7: return rnd(100) + 0.5;
    case 8: return rnd(43831) + pick([0, 0.25, 0.5, 0.999988, 0.9999999, 1 / 3]);
    default: return (Math.random() - 0.5) * 10 ** rnd(12);
  }
}
const norm = (r: { text: string; color: unknown }) => ({ text: r.text, color: typeof r.color === 'string' ? r.color : null });

describe('0.10718 Excel の表示形式 (Rust と前の TypeScript)', () => {
  test('組み込みの書式', () => {
    for (let id = 0; id < 60; id++) {
      const c = Ref.codeFor(id, null);
      expect(NumFmt.codeFor(id, null)).toBe(c);
      expect(NumFmt.isDateCode(c)).toBe(Ref.isDateCode(c));
      for (let t = 0; t < 30; t++) { const v = value(), o = { width: pick([undefined, 8, 20, 3]), date1904: !rnd(4) }; expect(norm(NumFmt.format(v, c, o)), JSON.stringify([c, v, o])).toEqual(norm(Ref.format(v, c, o))); }
    }
  });
  test('乱した書式と値', () => {
    for (let t = 0; t < FUZZ; t++) {
      const c = code();
      expect(NumFmt.isDateCode(c), JSON.stringify(c)).toBe(Ref.isDateCode(c));
      for (let i = 0; i < 4; i++) {
        const v = value(), o = rnd(3) ? undefined : { width: pick([undefined, 0, 5, 11, 15, 30, -3, NaN, 12.7]), date1904: !rnd(3) };
        let a: unknown, b: unknown;
        try { a = norm(NumFmt.format(v, c, o)); } catch (e) { a = String(e); }
        try { b = norm(Ref.format(v, c, o)); } catch (e) { b = String(e); }
        expect(a, JSON.stringify([c, String(v), o])).toEqual(b);
      }
    }
  });
  test('2 進の値の端 (乱したビット・丸めの真ん中・非正規化数)', () => {
    const f64 = new Float64Array(1), u32 = new Uint32Array(f64.buffer);
    const CODES = ['General', '0.00E+00', '0.00000000000000', '0', '0.0', '# ?/?', '#,##0.000', '##0.0E+0', '0.0%', '# ??/100'];
    const ties = [562949953421312.5, 0.5, 2.5, 1.25, 1.125, 1e-7 + 5e-23, 123456789012345.5, 1.0000000000000002, 9.999999999999999e22, 2 ** -1074, 2 ** -1022, 4.94e-322];
    for (let t = 0; t < FUZZ; t++) {
      let v: number;
      if (rnd(3)) { u32[0] = rnd(4294967296); u32[1] = rnd(4294967296); v = f64[0]!; if (!Number.isFinite(v)) continue; } else v = pick(ties) * (rnd(2) ? 1 : -1) * pick([1, 10, 0.1, 1e-300, 1e300]);
      const c = pick(CODES);
      expect(norm(NumFmt.format(v, c)), JSON.stringify([c, v])).toEqual(norm(Ref.format(v, c)));
    }
  });
  test('General', () => {
    for (let t = 0; t < FUZZ; t++) {
      const v = value(), wd = pick([undefined, 0, 8, 11, 17, 20]);
      if (typeof v === 'number') expect(NumFmt.general(v, wd), String(v)).toBe(Ref.general(v, wd));
    }
  });
});
