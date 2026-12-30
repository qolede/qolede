// 【追加 0.9837】Word の欄の命令 (EQ のルビ・囲い文字・分数など、PAGE の見分け) を rust/kernels/src/doc_eq.rs の doc_field にした。
// 0.9836 までの TypeScript (tests/unit/ref/doc-ts.ts の eqItems と PAGE の正規表現) と、乱数で作った命令で同じ結果になるかを比べる。
// 回数は KERNELS_FUZZ (既定 20,000)。とても深い入れ子は、前は RangeError、今は読める
import { describe, expect, test } from 'vitest';
import { docField } from '../../src/office-core/word/reader';
import * as Ref from './ref/doc-ts';

const N = Number(process.env.KERNELS_FUZZ || 20000);
let seed = 9837;
const rnd = (n: number) => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed % n; };
const R = { b: false } as unknown as Parameters<typeof Ref.eqItems>[1];
const ref = (s: string) => (/^\s*PAGE(\s|\\|$)/i.test(s) ? [{ pageNo: true, R }] : Ref.eqItems(s, R));
const PARTS = ['EQ', 'eq', 'Eq', 'EQ1', 'EQ_', 'PAGE', 'page', 'PAGEX', ' ', '  ', '\u3000', '\u00A0', '\uFEFF', '\t', '\n', '\\', '\\\\', '\\(', '\\)', '\\,',
  'o', 's', 'f', 'r', 'b', 'x', 'i', 'l', 'a', 'd', 'O', 'S', 'up', 'UP', 'do', 'ad', 'ac', 'lc', 'rc', 'bc', 'co', 'vs', 'hs', 'li', 'ai', 'di', 'fo', 'ba',
  '(', ')', ',', '[', ']', '{', '}', '<', '>', '○', '◯', '〇', '□', '◇', '△', '▽', '☆', '◎', '漢字', 'かんじ', '１', '9', '-', '-3', ' 12', '\\*', '"', 'Font:ＭＳ 明朝',
  'jc2', 'hps10', 'ſ', 'K', '\uD800', '√', 'ab'];
const gen = () => {
  let s = rnd(3) ? (rnd(4) ? 'EQ ' : ' PAGE') : '';
  for (let k = rnd(30); k > 0; k--) s += PARTS[rnd(PARTS.length)];
  return s;
};

describe('Word の欄の命令を Rust で読んだ結果が 0.9836 までの TypeScript と同じ', () => {
  test('決まった例', () => {
    for (const s of ['EQ \\* jc2 \\* "Font:ＭＳ 明朝" \\* hps10 \\o\\ad(\\s\\up 9(かんじ),漢字)', 'EQ \\o\\ac(○,１)', ' PAGE ', 'PAGE\\* MERGEFORMAT', 'HYPERLINK "x"',
      'EQ \\f(1,2)', 'EQ \\r(3,x)', 'EQ \\b\\lc\\[(a)', 'EQ \\b\\rc\\}(a)', 'EQ \\x(枠)', 'EQ \\l(a,b)', 'EQ \\a(a,b)', 'EQ \\i(x)', 'EQ \\d\\fo10()', 'EQ', 'EQ \\', 'eq\u3000\\o(a,b)'])
      expect(docField(s, R), s).toEqual(ref(s));
  });
  test('乱数の命令', () => {
    for (let t = 0; t < N; t++) { const s = gen(); expect(docField(s, R), s).toEqual(ref(s)); }
  });
  test('入れ子', () => {
    for (const d of [10, 500, 1000]) { const s = 'EQ ' + '\\o('.repeat(d) + 'a' + ',b)'.repeat(d); expect(docField(s, R)).toEqual(ref(s)); }
    for (const d of [10, 1500]) { const s = 'EQ ' + '('.repeat(d) + 'x'; expect(docField(s, R)).toEqual(ref(s)); }
    // とても深い入れ子: 0.9836 までは RangeError (呼び出しが深すぎる) で読めなかった。Rust は繰り返しで読むので読める
    const s = 'EQ ' + '\\o('.repeat(200000) + 'a' + ',b)'.repeat(200000);
    expect(() => ref(s)).toThrow(RangeError);
    expect(docField(s, R)?.[0].text).toBe('a' + 'b'.repeat(200000));
  });
});
