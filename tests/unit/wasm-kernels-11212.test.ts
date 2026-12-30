// @vitest-environment happy-dom
// 【追加 0.11212】OpenDocument の数式 (MathML) を許した要素・属性だけで作り直す所を rust/kernels/src/odf_math.rs の odf_math_clean にした
// (odf-math.ts の cleanMath は math 要素を渡して木を受けるだけ)。0.11133 の TypeScript (tests/unit/ref/odf-math-ts.ts に凍結) と、
// 乱数の MathML (許す・許さない要素と属性、mfenced の open・close・separators、semantics、深い入れ子、変な文字) で木を比べる
import { describe, expect, test } from 'vitest';
import { cleanMath } from '../../src/office-core/odf-math';
import { refCleanMath } from './ref/odf-math-ts';

const NS = 'http://www.w3.org/1998/Math/MathML';
let seed = 5;
const r = () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296;
const ri = (n: number) => Math.floor(r() * n);
const pick = <T>(a: T[]): T => a[ri(a.length)];
let budget = 0;
const esc = (s: string) => s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('"', '&quot;');
// 【変更】maction は、選ばれた子を出すようにした (仕様どおり) ので、比べる名前に入れない。確かめは tests/unit/odf-spec.test.ts
const TAGS = ['mrow', 'mi', 'mn', 'mo', 'ms', 'mtext', 'mspace', 'msub', 'msup', 'msubsup', 'mfrac', 'msqrt', 'mroot', 'munder', 'mover', 'munderover', 'mtable', 'mtr', 'mtd', 'mstyle', 'mpadded', 'mphantom',
  'merror', 'mmultiscripts', 'mprescripts', 'none', 'semantics', 'menclose', 'mfenced', 'mlabeledtr', 'annotation', 'annotation-xml', 'script', 'unknown'];
const ATTRS = ['mathvariant', 'display', 'stretchy', 'fence', 'separator', 'lspace', 'width', 'mathcolor', 'bevelled', 'notation', 'onclick', 'style', 'href', 'class', 'open', 'close', 'separators', 'columnspan', 'largeop'];
const VALS = ['red', '#fff', '1em', '50%', 'url(x)', 'javascript:1', 'a b', '', 'x'.repeat(64), 'x'.repeat(65), 'true', '日本', '-1.5', 'a_b', '(', ')', '[', '{', ',', ';', ' , ;', '|', '〈〉', '😀', '123456789', '  ( ', '\u00a0x', ' '];
const TEXTS = ['x', ' ', '', '  a  ', '+', '12', '日本', '😀', '\n', '\u00a0', 'a<b'];
function attrs(): string { let s = ''; const used = new Set<string>(); for (let i = ri(4); i > 0; i--) { const a = pick(ATTRS); if (used.has(a)) continue; used.add(a); s += ' ' + a + '="' + esc(pick(VALS)) + '"'; } return s; }
function el(d: number): string {
  if (budget-- <= 0) return '<mi>x</mi>';
  const t = pick(TAGS);
  let inner = '';
  for (let i = ri(d > 70 ? 1 : 4); i > 0; i--) inner += r() < 0.35 ? esc(pick(TEXTS)) : el(d + 1);
  return '<' + t + attrs() + '>' + inner + '</' + t + '>';
}
const mk = () => { budget = 40; return '<math xmlns="' + NS + '"' + attrs() + '>' + el(0) + (r() < 0.5 ? el(0) : '') + '</math>'; };
const N = Number(process.env.KERNELS_FUZZ || 3000);
describe('OpenDocument の数式の作り直しを rust/kernels に (0.11212)', () => {
  test('乱数の MathML で 0.11133 の TypeScript と同じ木', () => {
    for (let i = 0; i < N; i++) {
      const xml = mk();
      const doc = new DOMParser().parseFromString(xml, 'application/xml');
      const root = doc.documentElement;
      if (root.localName !== 'math' && !/math$/.test(root.nodeName)) continue;
      const a = refCleanMath(root), b = cleanMath(root);
      expect(JSON.stringify(b), xml).toBe(JSON.stringify(a));
    }
  }, 300000);
  test('深い入れ子 (上限 64 の外は消える) も同じ', () => {
    const D = 90;
    const xml = '<math xmlns="' + NS + '">' + '<mrow>'.repeat(D) + '<mi>x</mi>' + '</mrow>'.repeat(D) + '</math>';
    const root = new DOMParser().parseFromString(xml, 'application/xml').documentElement;
    expect(JSON.stringify(cleanMath(root))).toBe(JSON.stringify(refCleanMath(root)));
  });
  test('math 以外の根は null', () => {
    const root = new DOMParser().parseFromString('<foo xmlns="' + NS + '"><mi>x</mi></foo>', 'application/xml').documentElement;
    expect(cleanMath(root)).toBe(refCleanMath(root));
  });
});
