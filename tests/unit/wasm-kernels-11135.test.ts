// 【追加 0.11135】MathML の木を文字 (mathString) と数式の SVG (mathSvg) にする所を rust/kernels/src/odf_math_svg.rs の odf_math_svg にした
// (odf-math.ts は木を字に並べて渡し、返った文字を受けるだけ)。0.11134 の TypeScript (tests/unit/ref/odf-math-svg-ts.ts に凍結) と、
// 乱数の木 (全部の要素・空の文字・空白だけの文字・< & " を含む文字と値・深い入れ子・変な大きさ) で文字をそのまま比べる
import { describe, expect, test } from 'vitest';
import { mathString, mathSvg } from '../../src/office-core/odf-math';
import type { MNode } from '../../src/office-core/odf-math';
import { refMathString, refMathSvg } from './ref/odf-math-svg-ts';

let seed = 21;
const r = () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296;
const ri = (n: number) => Math.floor(r() * n);
const pick = <T>(a: T[]): T => a[ri(a.length)];
const TAGS = ['math', 'mrow', 'mi', 'mn', 'mo', 'ms', 'mtext', 'mspace', 'msub', 'msup', 'msubsup', 'mfrac', 'msqrt', 'mroot', 'munder', 'mover', 'munderover', 'mtable', 'mtr', 'mtd', 'mstyle', 'mmultiscripts', 'mprescripts', 'none', 'mlabeledtr', 'menclose'];
const TEXTS = ['x', '', ' ', '  a  ', '+', '12', '日本語', '😀𝑥', 'a<b>&c', '"q"', '\u00a0', '\u3000z', 'abcdefghijklmnopqrstuvwxyz'];
const AT = ['mathvariant', 'display', 'fence', 'width', 'notation'];
const AV = ['bold', 'block', 'true', '1em', 'a"b', 'a<b&c>', '', '日本'];
let budget = 0;
function node(d: number): MNode {
  const tag = pick(TAGS);
  const attrs: [string, string][] = [];
  for (let i = ri(3); i > 0; i--) attrs.push([pick(AT), pick(AV)]);
  const kids: (MNode | string)[] = [];
  if (budget-- > 0) for (let i = ri(d > 70 ? 1 : 4); i > 0; i--) kids.push(r() < 0.35 ? pick(TEXTS) : node(d + 1));
  return { tag, attrs, kids };
}
const N = Number(process.env.KERNELS_FUZZ || 3000);
const SIZES = [227, 60, 0, NaN, -5, 1e9, 19.5, 300, 16, Infinity, 1e-3, 123.456];
describe('MathML の木を文字・SVG にする所を rust/kernels に (0.11135)', () => {
  test('乱数の木で 0.11134 の TypeScript と同じ文字', () => {
    for (let i = 0; i < N; i++) {
      budget = 30;
      const m = node(0);
      expect(mathString(m), JSON.stringify(m)).toBe(refMathString(m));
      const w = pick(SIZES), h = pick(SIZES);
      expect(mathSvg(m, w, h), JSON.stringify([m, w, h])).toBe(refMathSvg(m, w, h));
    }
  }, 300000);
  test('深い入れ子 (上限 64 の外は大きさの数え方が変わる) も同じ', () => {
    let m: MNode = { tag: 'mi', attrs: [], kids: ['x'] };
    for (let i = 0; i < 90; i++) m = { tag: i % 2 ? 'mfrac' : 'mrow', attrs: [], kids: [m, 'y'] };
    expect(mathSvg(m, 400, 100)).toBe(refMathSvg(m, 400, 100));
    expect(mathString(m)).toBe(refMathString(m));
  });
});
