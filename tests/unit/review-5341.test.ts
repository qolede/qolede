// @vitest-environment happy-dom
// 【追加 0.5341】104 回目のコード全体レビュー (速さ 2/2、12 巡目) で直した所の試験。採否は docs/changes/5341.md
import { afterEach, describe, expect, test } from 'vitest';
import { DataTree } from '../../src/app/formats/data/data-tree';

// 0.5321 までの数え方 (子は空白の文字を除いた配列、葉は「子が無いか文字・CDATA 1 つ」) を DOM の上で直に
const NON_BLANK = /\S/;
const kidsOf = (n: Node) => { const out: Node[] = []; for (let c = n.firstChild; c; c = c.nextSibling) { if (c.nodeType === 3 && !NON_BLANK.test(c.nodeValue || '')) continue; out.push(c); } return out; };
const oldKids = (v: Node) => { const ks = kidsOf(v); return (v.nodeType === 9 || (v.nodeType === 1 && !(ks.length === 0 || (ks.length === 1 && (ks[0].nodeType === 3 || ks[0].nodeType === 4))))) ? ks : null; };
const count = (doc: Document) => {
  let n = 0, depth = 0;
  const walk = (ks: Node[], d: number) => { for (const k of ks) { n++; if (d > depth) depth = d; const c = oldKids(k); if (c) walk(c, d + 1); } };
  walk(kidsOf(doc), 1);
  return { n, depth };
};

describe('R1 XML の木の概要 (節の数・深さ) を葉の配列を作らずに数える', () => {
  afterEach(() => { DataTree.dispose(); document.body.textContent = ''; });
  let seed = 11;
  const rnd = (k: number) => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed % k; };
  const piece = (d: number): string => {
    const r = rnd(9);
    if (d > 4 || r === 0) return '';
    if (r === 1) return 'x' + rnd(9);
    if (r === 2) return '  \n ';
    if (r === 3) return '<?pi ' + rnd(9) + '?>';   // CDATA は happy-dom の XML の読みが通さないので、処理命令で 1 つの子の別の形を試す
    if (r === 4) return '<!--k-->';
    if (r === 5) return '<e/>';
    let s = '';
    for (let i = rnd(4); i > 0; i--) s += piece(d + 1);
    const nm = 'n' + rnd(3);
    return '<' + nm + '>' + s + '</' + nm + '>';
  };
  test('乱数の XML 400 個で 0.5321 の数え方と同じ', () => {
    for (let k = 0; k < 400; k++) {
      let body = '';
      for (let i = 1 + rnd(4); i > 0; i--) body += piece(1);
      const text = '<?xml version="1.0"?>\n<r a="1">' + body + '</r>';
      const fixed = text;
      const host = document.createElement('div');
      document.body.appendChild(host);
      let p: any; try { p = DataTree.parse(fixed, 'xml'); } catch (e) { throw new Error(fixed + ' / ' + e); }
      DataTree.show(host, p, 'a.xml');
      const st: any = DataTree.stats();
      const doc = new DOMParser().parseFromString(fixed, 'application/xml');
      const want = count(doc);
      expect([st.nodes, st.depth]).toEqual([want.n, want.depth]);
      DataTree.dispose(); host.remove();
    }
  });
});
