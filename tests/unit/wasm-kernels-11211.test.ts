// @vitest-environment happy-dom
// 【追加 0.11211】Word の数式 (OMML) を MathML の木にする所を rust/kernels/src/omml.rs の omml_math にした (omml.ts は渡して受けるだけ)。
// 0.11132 の TypeScript (tests/unit/ref/omml-ts.ts に凍結) と、乱数の式 (全部の要素・書式・変な値・文字の種類・深い入れ子) で木を比べる
import { beforeAll, describe, expect, test } from 'vitest';
import { ommlParaMaths, ommlToMath } from '../../src/office-core/dml/omml';
import { ommlParaMaths as refPara, ommlToMath as refMath } from './ref/omml-ts';
import { fixNs, patchHappyDom } from './xlsx-gen';

const M = 'http://schemas.openxmlformats.org/officeDocument/2006/math';
let seed = 9;
const r = () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296;
const ri = (n: number) => Math.floor(r() * n);
const pick = <T>(a: T[]): T => a[ri(a.length)];
let budget = 0;
const esc = (s: string) => s.replaceAll('&', '&amp;').replaceAll('<', '&lt;');
const TEXTS = ['x', 'abc', '12', '3.14', '1.', '.5', 'a1b2', '+', '=', ' ', 'x y', '∑', 'α', 'αβγ', '𝑥', '😀', '日本語', 'sin', '\u00a0', '٣', 'ǅ', '\u0301', '', '1.2.3', '9\u3000z', 'a\u2028b', '\ufeff'];
const CHRS = ['', '∑', '∫', '∬', '∏', '⋃', '\u0302', '\u0301', '\u20d7', '\u0300', '\u0303', '\u0304', '\u0305', '\u0306', '\u0307', '\u0308', '\u030c', '\u20d6', '\u20e1', '\u20d0', '\u20d1', '⏞', '⏟', '(', '[', '|', '{', '‖', '\u2a0b', 'x'];
const VALS = ['off', '0', 'false', 'on', '1', 'true', '', 'subSup', 'undOvr', 'top', 'bot', 'lin', 'skw', 'noBar', 'bar', 'p', 'b', 'bi', 'i'];
const val = (name: string, v: string) => '<m:' + name + ' m:val="' + esc(v) + '"/>';
const pr = (tag: string, kids: string) => r() < 0.8 ? '<m:' + tag + '>' + kids + '</m:' + tag + '>' : '';
const arg = (name: string, d: number): string => r() < 0.9 ? '<m:' + name + '>' + body(d + 1) + '</m:' + name + '>' : '';
function item(d: number): string {
  if (budget-- <= 0) return '<m:r><m:t>x</m:t></m:r>';
  const k = ri(d > 70 ? 2 : 24);
  switch (k) {
    case 0: case 1: return '<m:r>' + pr('rPr', (r() < 0.5 ? val('sty', pick(VALS)) : '') + (r() < 0.3 ? val('nor', pick(VALS)) : '')) + (r() < 0.9 ? '<m:t>' + esc(pick(TEXTS)) + '</m:t>' : '') + (r() < 0.3 ? '<m:t>' + esc(pick(TEXTS)) + '</m:t>' : '') + (r() < 0.2 ? '<m:t><m:x>q</m:x></m:t>' : '') + '</m:r>';
    case 2: return '<m:f>' + pr('fPr', val('type', pick(VALS))) + arg('num', d) + arg('den', d) + '</m:f>';
    case 3: return '<m:sSub>' + arg('e', d) + arg('sub', d) + '</m:sSub>';
    case 4: return '<m:sSup>' + arg('e', d) + arg('sup', d) + '</m:sSup>';
    case 5: return '<m:sSubSup>' + arg('e', d) + arg('sub', d) + arg('sup', d) + '</m:sSubSup>';
    case 6: return '<m:sPre>' + arg('sub', d) + arg('sup', d) + arg('e', d) + '</m:sPre>';
    case 7: return '<m:rad>' + pr('radPr', val('degHide', pick(VALS))) + arg('deg', d) + arg('e', d) + '</m:rad>';
    case 8: case 9: return '<m:nary>' + pr('naryPr', (r() < 0.7 ? val('chr', pick(CHRS)) : '') + (r() < 0.5 ? val('limLoc', pick(VALS)) : '') + (r() < 0.3 ? val('subHide', pick(VALS)) : '') + (r() < 0.3 ? val('supHide', pick(VALS)) : '')) + arg('sub', d) + arg('sup', d) + arg('e', d) + '</m:nary>';
    case 10: return '<m:d>' + pr('dPr', (r() < 0.5 ? val('begChr', pick(CHRS)) : '') + (r() < 0.5 ? val('endChr', pick(CHRS)) : '') + (r() < 0.5 ? val('sepChr', pick(CHRS)) : '')) + arg('e', d) + arg('e', d) + (r() < 0.5 ? arg('e', d) : '') + '</m:d>';
    case 11: return '<m:func>' + arg('fName', d) + arg('e', d) + '</m:func>';
    case 12: return '<m:acc>' + pr('accPr', r() < 0.7 ? val('chr', pick(CHRS)) : '') + arg('e', d) + '</m:acc>';
    case 13: return '<m:bar>' + pr('barPr', val('pos', pick(VALS))) + arg('e', d) + '</m:bar>';
    case 14: return '<m:groupChr>' + pr('groupChrPr', val('pos', pick(VALS)) + (r() < 0.5 ? val('chr', pick(CHRS)) : '')) + arg('e', d) + '</m:groupChr>';
    case 15: return '<m:limLow>' + arg('e', d) + arg('lim', d) + '</m:limLow>';
    case 16: return '<m:limUpp>' + arg('e', d) + arg('lim', d) + '</m:limUpp>';
    case 17: return '<m:m>' + Array.from({ length: ri(3) }, () => '<m:mr>' + Array.from({ length: ri(3) }, () => arg('e', d)).join('') + '</m:mr>').join('') + '</m:m>';
    case 18: return '<m:eqArr>' + arg('e', d) + arg('e', d) + '</m:eqArr>';
    case 19: return '<m:box>' + arg('e', d) + '</m:box>';
    case 20: return '<m:borderBox>' + arg('e', d) + '</m:borderBox>';
    case 21: return '<m:phant>' + pr('phantPr', r() < 0.7 ? val('show', pick(VALS)) : '') + arg('e', d) + '</m:phant>';
    case 22: return pick(['<m:ctrlPr/>', '<m:bookmarkStart/>', '<m:proofErr/>', '<m:xyzPr><m:r><m:t>no</m:t></m:r></m:xyzPr>', '<m:unknown><m:r><m:t>u</m:t></m:r></m:unknown>']);
    default: return '<m:unknown>' + body(d + 1) + '</m:unknown>';
  }
}
function body(d: number): string { let s = ''; for (let i = ri(4); i > 0; i--) s += item(d); return s; }
const mk = (para: boolean) => { budget = 40; const x = body(0) || item(0); const t = para ? '<m:oMathPara>' + '<m:oMath>' + x + '</m:oMath><m:oMath>' + body(0) + '</m:oMath>' + '</m:oMathPara>' : '<m:oMath>' + x + '</m:oMath>'; return '<m:root xmlns:m="' + M + '">' + t + '</m:root>'; };
beforeAll(() => patchHappyDom());
const parse = (t: string) => fixNs(new DOMParser().parseFromString(t, 'application/xml'));
const N = Number(process.env.KERNELS_FUZZ || 3000);
const LIMS = [null, undefined, { int: 'undOvr', nary: 'subSup' }, { int: 'subSup', nary: 'undOvr' }, { int: 'x', nary: 'undOvr' }];
describe('Word の数式を rust/kernels に (0.11211)', () => {
  test('乱数の式で 0.11132 の TypeScript と同じ木', () => {
    for (let i = 0; i < N; i++) {
      const para = i % 3 === 0;
      const xml = mk(para);
      const doc = parse(xml);
      const root = doc.documentElement.firstElementChild!;
      const lim = pick(LIMS);
      const disp = r() < 0.5;
      const a = para ? refPara(root, lim) : refMath(root, disp, lim);
      const b = para ? ommlParaMaths(root, lim) : ommlToMath(root, disp, lim);
      expect(JSON.stringify(b), xml).toBe(JSON.stringify(a));
    }
  }, 300000);
  test('深い入れ子 (上限 64 の外は消える) も同じ', () => {
    const D = 90;
    const xml = '<m:root xmlns:m="' + M + '"><m:oMath>' + '<m:sSup><m:e>'.repeat(D) + '<m:r><m:t>x</m:t></m:r>' + '</m:e></m:sSup>'.repeat(D) + '</m:oMath></m:root>';
    const root = parse(xml).documentElement.firstElementChild!;
    expect(JSON.stringify(ommlToMath(root, false))).toBe(JSON.stringify(refMath(root, false)));
  });
});
