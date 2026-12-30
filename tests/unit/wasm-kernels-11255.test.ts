// 【追加 0.11255】工事写真台帳の数の計算 (日付・和暦・部の分け方・ページの割り付け・枠の大きさ・縮めた大きさ・番号の並び) を rust/kernels/src/photo_album.rs にした。
// 0.11254 の TypeScript (tests/unit/ref/photo-album-11255-ts.ts に凍結) と、乱数の入力 (壊れた日付・全角・空白・閏日・境目の枚数・小数の枠) で全部同じかを比べる
import { describe, expect, test } from 'vitest';
import * as N from '../../src/common/delivery/photo-album';
import * as R from './ref/photo-album-11255-ts';

let seed = Number(process.env.KERNELS_SEED || 20261224);
const r = () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296;
const ri = (n: number) => Math.floor(r() * n);
const pick = <T,>(a: T[]): T => a[ri(a.length)];
const T = Number(process.env.KERNELS_FUZZ || 3000);

function dateText(): string {
  const y = pick([2026, 2019, 1989, 1926, 1912, 1868, 1867, 50, 99, 100, 2024, 2000, 1900, 9999, 2100]), m = ri(15), d = ri(35);
  const sep = pick(['-', '/', ':', '.', '年', '- ', '/ ', '?']), sep2 = pick(['-', '/', ':', '.', '月', ' -', '?']);
  const form = ri(7);
  const z = (n: number, w: number) => String(n).padStart(w, '0');
  const pre = pick(['', ' ', '\u3000', '\t']);
  if (form === 0) return pre + z(y, 4) + z(m, 2) + z(d, 2) + pick(['', '1', ' ', 'x']);
  if (form === 1) return pre + y + sep + m + sep2 + d + pick(['', ' 12:00:00', '日', '9']);
  if (form === 2) return pick(['', 'abc', '２０２６-12-04', '2026-12', '2026-1-1x', '2026-123-4', 'R8.12.4', '2026/2/29', '2024/2/29', '2100/2/29', '2000/2/29']);
  return pre + z(y, 4) + sep + z(m, ri(2) + 1) + sep2 + z(d, ri(2) + 1) + pick(['', ' 12:00', '', ' ']);
}
describe('工事写真台帳の計算を rust/kernels に (0.11255)', () => {
  test('日付・和暦・工期', () => {
    for (let t = 0; t < T; t++) {
      const a = dateText(), b = dateText();
      expect(N.parseYmd(a)).toEqual(R.parseYmd(a));
      expect(N.albumDate(a)).toBe(R.albumDate(a));
      expect(N.albumPeriod(a, b)).toBe(R.albumPeriod(a, b));
      const y = 1860 + ri(200), m = 1 + ri(12), d = 1 + ri(31);
      expect(N.eraYear(y, m, d)).toBe(R.eraYear(y, m, d));
    }
    for (const [y, m, d] of [[2019, 4, 30], [2019, 5, 1], [1989, 1, 7], [1989, 1, 8], [1868, 1, 24], [1868, 1, 25]]) expect(N.eraYear(y, m, d)).toBe(R.eraYear(y, m, d));
  });
  test('部の分け方・ページの割り付け', () => {
    for (let t = 0; t < T / 3; t++) {
      const n = ri(60), groups = 1 + ri(8);
      const heads: string[][] = []; let g = 0;
      for (let i = 0; i < n; i++) { if (r() < 0.2) g = ri(groups); heads.push(r() < 0.1 ? [] : r() < 0.2 ? [''] : ['分類' + g, r() < 0.5 ? '細分' + (g % 2) : '']); }
      const size = pick([1, 2, 3, 5, 8, 10, 60, 0, 200]);
      expect(N.albumParts(heads, size)).toEqual(R.albumParts(heads, size));
      const per = pick([1, 2, 3, 4, 6, 12]), cls = pick(['head', 'break', 'none'] as const), cover = r() < 0.5, start = ri(30);
      expect(N.albumPlan(heads, per, cls, cover, start)).toEqual(R.albumPlan(heads, per, cls, cover, start));
      expect(N.albumFirstKey(heads.map(h => h.join(' ')))).toBe(R.albumFirstKey(heads.map(h => h.join(' '))));
    }
    for (const h of [['着手前及び完成写真'], ['着手前および完成写真'], [' 着手前 及び 完成写真 '], ['着手前\u3000及び完成写真'], ['x', '着手前及び完成写真x'], []]) expect(N.albumFirstKey(h)).toBe(R.albumFirstKey(h));
  });
  test('枠の大きさ・縮めた大きさ・番号の並び', () => {
    for (let t = 0; t < T; t++) {
      const paper = pick(Object.keys(R.ALBUM_PAPERS)), forms = R.albumForms(paper), form = pick(forms);
      expect(N.albumPaper(paper)).toEqual(R.albumPaper(paper));
      const heads = ri(5);
      expect(N.albumFrameRight(form, paper, heads)).toEqual(R.albumFrameRight(form, paper, heads));
      const wh = r() < 0.5;
      expect(N.albumFrameBelow(form, paper, wh)).toEqual(R.albumFrameBelow(form, paper, wh));
      expect(N.albumFrame(form.per, heads)).toEqual(R.albumFrame(form.per, heads));
      const iw = pick([0, 1, 640, 4000, 100000, 3.5]), ih = pick([0, 1, 480, 3000, 100000]), fw = r() * 200, fh = r() * 200, dpi = pick([72, 150, 300]);
      expect(N.albumPixels(iw, ih, fw, fh, dpi)).toEqual(R.albumPixels(iw, ih, fw, fh, dpi));
      const nos = Array.from({ length: ri(20) }, () => ri(15) + (r() < 0.2 ? 100 : 0));
      expect(N.albumNoRanges(nos)).toBe(R.albumNoRanges(nos));
    }
  });
});
