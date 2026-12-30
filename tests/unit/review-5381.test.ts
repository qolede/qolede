// @vitest-environment happy-dom
// 【追加 0.5381】106 回目のコード全体レビュー (誤り・安定 2/2、12 巡目) で直した所の試験。採否は docs/changes/5381.md
// 表の入れ子の上限 (WORD_NEST_DEPTH) の知らせは、Chrome で 300・1,000・5,000 段の docx を開いて確かめた (happy-dom は docx の名前空間を読めない)
import { describe, expect, test } from 'vitest';
import { DocxDoc, blocksOf, descendants, paraItems } from '../../src/office-core/ooxml/docx';
import '../../src/office-core/common/page-flow';
import { ooxmlChild, ooxmlChildren } from '../../src/office-core/common/prelude';

const P: any = DocxDoc.prototype;
const parse = (body: string) => new DOMParser().parseFromString('<body xmlns="urn:w">' + body + '</body>', 'application/xml').documentElement;
// 0.5361 までの書き方 (入れ物ごとに自分を呼ぶ)
const oldFlatten = (el: Element | null, out: Element[]): Element[] => {
  for (const c of ooxmlChildren(el)) {
    switch (c.localName) {
      case 'p': case 'tbl': out.push(c); break;
      case 'sdt': oldFlatten(ooxmlChild(c, 'sdtContent'), out); break;
      case 'customXml': case 'ins': case 'moveTo': oldFlatten(c, out); break;
      case 'AlternateContent': oldFlatten(ooxmlChild(c, 'Choice') || ooxmlChild(c, 'Fallback'), out); break;
    }
  }
  return out;
};
const oldInline = (parent: Element | null, out: Element[]): Element[] => {
  for (const c of ooxmlChildren(parent)) {
    switch (c.localName) {
      case 'ins': case 'moveTo': case 'smartTag': case 'customXml': case 'dir': case 'bdo': oldInline(c, out); break;
      case 'sdt': oldInline(ooxmlChild(c, 'sdtContent'), out); break;
      case 'AlternateContent': oldInline(ooxmlChild(c, 'Choice') || ooxmlChild(c, 'Fallback'), out); break;
      default: out.push(c);
    }
  }
  return out;
};
let seed = 3;
const rnd = (k: number) => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed % k; };
let id = 0;
const tree = (d: number): string => {
  let s = '';
  for (let i = rnd(4); i > 0; i--) {
    const r = d > 5 ? rnd(3) : rnd(11);
    if (r === 0) s += '<p n="' + (id++) + '"/>';
    else if (r === 1) s += '<tbl n="' + (id++) + '"/>';
    else if (r === 2) s += '<r n="' + (id++) + '"/>';
    else if (r === 3) s += '<sdt><sdtPr/><sdtContent>' + tree(d + 1) + '</sdtContent></sdt>';
    else if (r === 4) s += '<AlternateContent><Choice>' + tree(d + 1) + '</Choice><Fallback>' + tree(d + 1) + '</Fallback></AlternateContent>';
    else if (r === 5) s += '<AlternateContent><Fallback>' + tree(d + 1) + '</Fallback></AlternateContent>';
    else if (r === 6) s += '<hyperlink n="' + (id++) + '">' + tree(d + 1) + '</hyperlink>';
    else s += '<' + ['ins', 'moveTo', 'customXml', 'smartTag', 'dir', 'bdo'][rnd(6)] + '>' + tree(d + 1) + '</x>';
  }
  return s;
};
const fix = (s: string) => { const st: string[] = []; return s.replace(/<(\/?)([A-Za-z]+)([^>]*)>/g, (m, close, name, rest) => { if (rest.endsWith('/')) return m; if (!close) { st.push(name); return m; } const n = st.pop(); return '</' + n + '>'; }); };
const ids = (a: Element[]) => a.map(e => e.localName + (e.getAttribute('n') || ''));
const inlineOld = (parent: Element): string[] => oldInline(parent, []).flatMap(e => e.localName === 'r' ? ['r' + e.getAttribute('n')] : e.localName === 'hyperlink' ? ['h', ...inlineOld(e)] : []);
const inlineNow = (parent: Element): string[] => { const els = descendants(parent); return paraItems(parent).flatMap(o => o[0] === 'r' ? ['r' + els[o[1]].getAttribute('n')] : o[0] === 'h' ? ['h'] : []); };

describe('S1 Word の内蔵の表示で入れ物 (sdt・ins など) を呼び出しを重ねずにほどく', () => {
  test('乱数の入れ子 500 通りで 0.5361 と同じ並び', () => {
    for (let k = 0; k < 500; k++) {
      const root = parse(fix(tree(0)));
      expect(ids(blocksOf(root, true))).toEqual(ids(oldFlatten(root, [])));
      // 【変更 0.11031】段落の中のほどきは rust/kernels/src/docx.rs の para_items (並びのランとハイパーリンクの順を比べる)
      expect(inlineNow(root)).toEqual(inlineOld(root));
    }
  });
  test('2 万段の入れ物でも落ちない (0.5361 までは RangeError で文書ごと開けなかった)', () => {
    const D = 20000;
    const a = '<sdt><sdtContent>'.repeat(D) + '<p n="1"/>' + '</sdtContent></sdt>'.repeat(D);
    const b = '<ins>'.repeat(D) + '<r n="2"/>' + '</ins>'.repeat(D);
    const ra = new DOMParser().parseFromString('<body>' + a + '</body>', 'application/xml').documentElement;
    const rb = new DOMParser().parseFromString('<body>' + b + '</body>', 'application/xml').documentElement;
    expect(ids(blocksOf(ra, true))).toEqual(['p1']);
    expect(inlineNow(rb)).toEqual(['r2']);
  });
});
