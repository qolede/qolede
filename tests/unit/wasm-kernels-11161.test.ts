// @vitest-environment happy-dom
// 【追加 0.11161】入れ物 (本文・セル・テキストボックス・ヘッダー・脚注) の中の段落と表の並び (sdt・customXml・ins・AlternateContent を開く) を
// rust/kernels/src/office/ooxml/docx.rs の blocks_json にした (docx.ts の blocksOf)。0.11131 の TypeScript (tests/unit/ref/docx-blocks-ts.ts に凍結) と、
// 乱数の入れ子で比べる (部品ごとにまとめて読ませた場合 docxPropsOf と、1 つずつ読ませた場合の両方)
import { beforeAll, describe, expect, test } from 'vitest';
import { blocksOf, docxPropsOf } from '../../src/office-core/ooxml/docx';
import { refBlocks, refFlatten } from './ref/docx-blocks-ts';
import { fixNs, patchHappyDom } from './xlsx-gen';

const W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
let seed = 77;
const r = () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296;
const ri = (n: number) => Math.floor(r() * n);
let id = 0, budget = 0;
const tree = (d: number): string => {
  let s = '';
  for (let i = ri(5); i > 0 && budget-- > 0; i--) {
    const k = d > 5 || budget < 20 ? ri(4) : ri(16);
    const n = 'n="' + id++ + '"';
    if (k === 0) s += '<w:p ' + n + '/>';
    else if (k === 1) s += '<w:tbl ' + n + '><w:tr><w:tc>' + tree(d + 2) + '</w:tc></w:tr></w:tbl>';
    else if (k === 2) s += '<w:r ' + n + '/>';
    else if (k === 3) s += '<w:sdt><w:sdtContent>' + tree(d + 1) + '</w:sdtContent></w:sdt>';
    else if (k === 4) s += '<w:sdt>' + tree(d + 1) + '</w:sdt>';
    else if (k === 5) s += '<mc:AlternateContent><mc:Choice>' + tree(d + 1) + '</mc:Choice><mc:Fallback>' + tree(d + 1) + '</mc:Fallback></mc:AlternateContent>';
    else if (k === 6) s += '<mc:AlternateContent><mc:Fallback>' + tree(d + 1) + '</mc:Fallback></mc:AlternateContent>';
    else if (k === 7) s += '<mc:AlternateContent>' + tree(d + 1) + '</mc:AlternateContent>';
    else if (k === 8) s += '<w:hyperlink ' + n + '>' + tree(d + 1) + '</w:hyperlink>';
    else if (k === 9) s += '<w:txbxContent>' + tree(d + 1) + '</w:txbxContent>';
    else if (k === 10) s += '<w:tc>' + tree(d + 1) + '</w:tc>';
    else { const t = ['ins', 'moveTo', 'customXml', 'smartTag', 'del'][ri(5)]; s += '<w:' + t + '>' + tree(d + 1) + '</w:' + t + '>'; }
  }
  return s;
};
const make = (): string => {
  budget = 60;
  const x = tree(0);
  const root = ['document', 'hdr', 'ftr'][ri(3)];
  return ('<w:' + root + ' xmlns:w="' + W + '" xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006">' + (root === 'document' ? '<w:body>' + x + '</w:body>' : x) + '</w:' + root + '>');
};
beforeAll(() => patchHappyDom());
const parse = (t: string) => fixNs(new DOMParser().parseFromString(t, 'application/xml'));
const N = Number(process.env.KERNELS_FUZZ || 1500);
const sig = (a: Element[]) => a.map(e => e.localName + (e.getAttribute('n') ?? ''));
function check(i: number, batch: boolean): string | null {
  const xml = make();
  const doc = parse(xml);
  if (batch) docxPropsOf(doc, xml);
  for (const el of Array.from(doc.getElementsByTagName('*'))) {
    const ln = el.localName;
    if (!['body', 'tc', 'txbxContent', 'hdr', 'ftr', 'document'].includes(ln)) continue;
    const a = sig(refBlocks(Array.from(el.children))), b = sig(blocksOf(el));
    if (a.join() !== b.join()) return 'i=' + i + ' ' + ln + ' ' + a.join() + ' ≠ ' + b.join() + '\n' + xml;
    if (ln === 'body') {
      const fa = sig(refFlatten(el, [])), fb = sig(blocksOf(el, true));
      if (fa.join() !== fb.join()) return 'i=' + i + ' flat ' + fa.join() + ' ≠ ' + fb.join() + '\n' + xml;
    }
  }
  return null;
}
describe('入れ物の中の段落と表の並びを rust/kernels に (0.11161)', () => {
  test('部品ごとにまとめて読ませても、0.11131 の TypeScript と同じ', () => {
    const ex: string[] = [];
    for (let i = 0; i < N && ex.length < 2; i++) { const e = check(i, true); if (e) ex.push(e); }
    expect(ex).toEqual([]);
  }, 300000);
  test('1 つずつ読ませても同じ', () => {
    const ex: string[] = [];
    for (let i = 0; i < N && ex.length < 2; i++) { const e = check(i, false); if (e) ex.push(e); }
    expect(ex).toEqual([]);
  }, 300000);
});
