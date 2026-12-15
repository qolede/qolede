// @vitest-environment happy-dom
// 【追加 0.4761】80 回目のコード全体レビュー (速さ 2/2) の試験。
// R1 データの木の概要の数 (DataShow.stats) を、XML ではまだ作っていない子の欄を作らずに DOM で数える (数・深さ・切れは今までどおり)
// R2 LandXML の図で名前の要素を探すとき、文書の全部の要素を配列に写さず getElementsByTagNameNS('*', 名前) で引く (同じ要素・同じ順)
import { describe, expect, test } from 'vitest';
import { DataRead, Xml } from '../../src/app/formats/data/data-read';
import type { DataNode } from '../../src/app/formats/data/data-read';
import { DataShow } from '../../src/app/formats/data/data-show';
import { DataTreeState } from '../../src/app/formats/data/data-state';

// 0.4741 までの数え方 (全部の欄を作って数える)
function oldStats(top: DataNode[]) {
  let n = 0, depth = 0, cut = false;
  const st: { ks: DataNode[]; i: number; d: number }[] = [{ ks: top, i: 0, d: 1 }];
  while (st.length) {
    const f = st[st.length - 1];
    if (f.i >= f.ks.length) { st.pop(); continue; }
    if (n >= DataTreeState.WALK_MAX) { n++; cut = true; break; }
    const e = f.ks[f.i++];
    n++;
    if (f.d > depth) depth = f.d;
    if (DataRead.isBranch(e)) st.push({ ks: DataRead.kids(e), i: 0, d: f.d + 1 });
  }
  return { nodes: n, depth, cut };
}
const show = (text: string) => {
  const p = DataRead.parse(text, 'xml');
  const host = document.createElement('div');
  document.body.appendChild(host);
  DataShow.show(host, p, 'a.xml');
  return { p, host };
};

describe('R1 XML の概要の数は欄を作らずに数えても今までどおり', () => {
  const samples = [
    '<a/>',
    '<a>text</a>',
    '<a>  </a>',
    '<a><!-- c --></a>',
    '<a>t<b/>u</a>',
    '<?xml version="1.0"?><!-- top --><r><?pi x?><x a="1"><y>1</y><y>2</y><z><w/><w>  </w></z></x>\n  <x/>t</r>',
    '<r>' + Array.from({ length: 50 }, (_, i) => '<p n="' + i + '"><q>' + i + '</q>' + (i % 3 ? '<s><t/></s>' : '') + '<!--' + i + '--></p>').join('\n') + '</r>',
  ];
  for (const s of samples) {
    test(s.slice(0, 40), () => {
      const { p, host } = show(s);
      const want = oldStats(DataRead.parse(s, 'xml').top);
      expect(DataShow.stats()).toMatchObject(want);
      host.remove();
      void p;
    });
  }
  test('数えても子の欄を作らない (前は全部作った)', () => {
    const { p, host } = show('<r>' + '<a><b>1</b><c><d/></c></a>'.repeat(100) + '</r>');
    const root = p.top[0];
    const had = !!root.kc;
    DataShow.stats();
    const r = DataRead.kids(root)[0] ?? root;
    // 根の下の 100 個の a のうち、表に出していないものは欄を持たない
    const as = (r.kc ?? []).filter(e => e.v instanceof Element && e.v.localName === 'a');
    expect(as.every(e => !e.kc)).toBe(true);
    void had;
    host.remove();
  });
  test('開いた (欄を作った) 枝と作っていない枝がまざっても同じ', () => {
    const s = '<r>' + Array.from({ length: 30 }, (_, i) => '<a><b>' + i + '</b><c><d/><e>x</e></c></a>').join('') + '</r>';
    const { p, host } = show(s);
    // いくつかの枝の欄を先に作る
    const walk = (e: DataNode, k: number) => { if (k <= 0 || !DataRead.isBranch(e)) return; for (const c of DataRead.kids(e).slice(0, 3)) walk(c, k - 1); };
    for (const e of p.top) walk(e, 3);
    expect(DataShow.stats()).toMatchObject(oldStats(DataRead.parse(s, 'xml').top));
    host.remove();
  });
  test('上限で切れる所も同じ', () => {
    // 【変更 0.4801】上限を小さくして試す (本当の上限 30 万個の XML は happy-dom で読むのに 40 秒を超え、全試験の中で時間切れになった)
    const keep = DataTreeState.WALK_MAX;
    (DataTreeState as { WALK_MAX: number }).WALK_MAX = 500;
    try {
      for (const s of ['<r>' + '<a/>'.repeat(550) + '</r>', '<r>' + '<a><b>1</b><c><d/></c></a>'.repeat(200) + '</r>']) {
        const { p, host } = show(s);
        const got = DataShow.stats();
        expect(got).toMatchObject({ nodes: 501, cut: true });
        expect(got).toMatchObject(oldStats(DataRead.parse(s, 'xml').top));
        host.remove();
        void p;
      }
    } finally { (DataTreeState as { WALK_MAX: number }).WALK_MAX = keep; }
  });   // 【変更 0.4801】節の多い XML を happy-dom で読むので、全試験を並べて回すと 5 秒を超えることがある
  test('Xml.kids は空白だけの文字を除く', () => {
    const d = new DOMParser().parseFromString('<a> <b/> x </a>', 'application/xml');
    expect(Xml.kids(d.documentElement).length).toBe(2);
  });
});

describe('R2 LandXML の図: 名前ごとの表を使っても、同じ図を作る', () => {
  test('同じ文書から 2 回作っても同じ (表を使い回す)', async () => {
    const { LandXmlDraw } = await import('../../src/app/formats/landxml/landxml-draw');
    const x = '<LandXML xmlns="http://www.landxml.org/schema/LandXML-1.2"><Units><Metric linearUnit="meter"/></Units><CgPoints><CgPoint name="BM1" code="BM">100 200 3</CgPoint>' +
      '<CgPoint name="P2">110 210 4</CgPoint></CgPoints><Alignments><Alignment name="A" length="10" staStart="0"><CoordGeom><Line><Start>0 0</Start><End>0 10</End></Line></CoordGeom></Alignment></Alignments></LandXML>';
    const doc = new DOMParser().parseFromString(x, 'application/xml');
    const a = LandXmlDraw.read(doc);
    const b = LandXmlDraw.read(doc);
    expect(JSON.stringify(a)).toBe(JSON.stringify(b));
  });
});
