// 【変更 0.560】24-data-tree.ts から分けた: 木の中の検索 (中身は同じ)。LandXML の日本語の名前でも探すかは引数の cur で決める。
import { DataOpen } from './data-open';
import { DataRead, JsonNum, Xml, attrPairs } from './data-read';
import type { DataNode, Parsed } from './data-read';
import { DataRows } from './data-rows';
import { DataTreeState } from './data-state';
import { normQuery } from '../../../common/delivery/fulltext';   // 【追加 0.1321】
import { LandXml } from '../landxml/landxml-summary';

export const DataSearch = {
  // 検索に使う、行の文字
  textOf(e: DataNode, cur: Parsed | null) {
    const v = e.v;
    if (v instanceof Node) {
      if (v.nodeType === 1) {
        let s = v.nodeName;
        if (cur?.landxml) s += ' ' + LandXml.hint(v as Element) + ' ' + LandXml.prop((v as Element).getAttribute('label') || '');   // 【追加 0.479】日本語の名前でも探せる
        for (const [an, av] of attrPairs(v as Element)) s += ' ' + an + '=' + av;   // 【変更 0.12241】
        const t = Xml.leafText(v);
        return t ? s + ' ' + t : s;
      }
      return v.nodeValue || (v.nodeType === 10 ? (v as DocumentType).name : '');
    }
    const s = (e.k !== null ? e.k + ' ' : '');
    if (v === null || typeof v !== 'object' || v instanceof JsonNum) return s + String(v);   // 【変更 0.649】字面の数でも探せる (D04)
    return s;
  },
  // 【追加 0.862】探す所 (St.target) に合わせた文字。名前だけ・値だけでも探せる (改良案 U20。ツリーの検索の形式の絞り込みにあたる)
  targetText(e: DataNode, p: Parsed | null): string {
    const all = DataSearch.textOf(e, p);
    if (DataTreeState.target === 'both') return all;
    // 【追加 0.953】XML の要素は名前 (k) を持たないので、要素名・属性の名前を「名前」、属性の値・中の文字を「値」とする。
    // 0.952 までは XML で「名前」を選ぶと何も見つからず、「値」で要素名にも当たった (0.952 のレビュー M-2)
    const v = e.v;
    if (v instanceof Node) {
      if (v.nodeType !== 1) return DataTreeState.target === 'key' ? '' : all;
      const el = v as Element, attrs = attrPairs(el);   // 【変更 0.12241】
      if (DataTreeState.target === 'key') {
        let s = el.nodeName;
        if (p?.landxml) s += ' ' + LandXml.hint(el);
        for (const a of attrs) s += ' ' + a[0];
        return s;
      }
      let s = attrs.map(a => a[1]).join(' ');
      const t = Xml.leafText(el);
      if (t) s += (s ? ' ' : '') + t;
      return s;
    }
    const key = e.k !== null && e.k !== undefined ? String(e.k) : '';
    if (DataTreeState.target === 'key') return key;
    return key && all.startsWith(key + ' ') ? all.slice(key.length + 1) : (key && all === key ? '' : all);
  },
  // ---- 検索 ----
  search(q: string) {
    DataTreeState.q = q = q.trim();
    DataTreeState.hits = [];
    DataTreeState.hitAt = -1;
    DataTreeState.hitCut = false;
    const body = DataTreeState.body, p = DataTreeState.cur;
    if (!body || !p) return;
    body.querySelectorAll('.dt-h').forEach(h => DataRows.markHead(h as HTMLElement));
    body.querySelectorAll('.dt-cur').forEach(x => x.classList.remove('dt-cur'));
    if (!q) { DataTreeState.note(''); return; }
    const low = normQuery(q);   // 【変更 0.1321】NFKC・大文字小文字・空白を見ない (R2)
    if (!low) { DataTreeState.note(''); return; }
    let seen = 0;
    // 深さ優先で辿る。【追加 0.407】行の並びは当たったときだけ親から作る (0.406 までは 1 段ごとに並びを写していた)
    // 【修正 0.875】子は番号で 1 つずつ読み、上限に届いたら次の子を読む前に止める (辿る順は今までと同じ)。0.874 までは枝の子を全部積んだので、
    // 1,000 件を超える配列の子を全部作った (0.848 のレビュー B5)
    const st: { ks: DataNode[]; i: number }[] = [{ ks: p.top, i: 0 }];
    while (st.length) {
      const f = st[st.length - 1];
      if (f.i >= f.ks.length) { st.pop(); continue; }
      if (seen >= DataTreeState.WALK_MAX) { DataTreeState.hitCut = true; break; }
      const e = f.ks[f.i++];
      seen++;
      if (normQuery(DataSearch.targetText(e, p)).includes(low)) {
        DataTreeState.hits.push(DataRead.chainOf(e));
        if (DataTreeState.hits.length >= DataTreeState.HIT_MAX) { DataTreeState.hitCut = true; break; }
      }
      if (DataRead.isBranch(e)) st.push({ ks: DataRead.kids(e), i: 0 });
    }
    if (!DataTreeState.hits.length) {
      // 【追加 0.407】途中で打ち切ったときは、無いとは言わない
      DataTreeState.note(DataTreeState.hitCut ? '大きいため ' + DataTreeState.WALK_MAX.toLocaleString('ja-JP') + ' 節まで探しましたが、見つかりません' : '見つかりません');
      return;
    }
    DataSearch.step(1);
  },
  step(dir: number) {   // 前・次の見つかった所へ移る
    const n = DataTreeState.hits.length;
    if (!n) return;
    DataTreeState.hitAt = (DataTreeState.hitAt + dir + n) % n;
    const chain = DataTreeState.hits[DataTreeState.hitAt];
    DataSearch.reveal(chain);
    const e = chain[chain.length - 1];
    if (DataTreeState.body) DataTreeState.body.querySelectorAll('.dt-cur').forEach(x => x.classList.remove('dt-cur'));
    if (e.el) {
      const h = e.el.querySelector(':scope > .dt-h');
      if (h) { h.classList.add('dt-cur'); h.scrollIntoView({ block: 'center' }); }
      DataOpen.select(e);
    }
    DataTreeState.note((DataTreeState.hitAt + 1).toLocaleString('ja-JP') + ' / ' + n.toLocaleString('ja-JP') + (DataTreeState.hitCut ? ' 以上' : '') + ' 件' + (e.el ? '' : ' (深い所のため開けません)'));
  },
  // 【追加 0.875】子の並びの中の位置。配列の子は自分の番号を持つので、それで引く。indexOf は頭から 1 つずつ読むので、
  // 1,000 件を超える配列では、当たりより前の子を全部作っていた (0.848 のレビュー B5)
  at(ks: DataNode[], c: DataNode) {
    if (c.idx && c.k !== null) { const i = +c.k; if (i < ks.length && ks[i] === c) return i; }
    return ks.indexOf(c);
  },
  // 上から順に枝を開き、行を作る
  reveal(chain: DataNode[]) {
    // 【追加 0.407】上の段の行がまだ無ければ (CHUNK 件より後ろ)、根から出す
    const root = DataTreeState.root, top = chain[0];
    if (top && !top.el && root && DataTreeState.body) {
      const at = root.kc ? DataSearch.at(root.kc, top) : -1;
      if (at >= 0) DataRows.fill(root, DataTreeState.body, Math.ceil((at + 1) / DataTreeState.CHUNK) * DataTreeState.CHUNK);
    }
    for (let i = 0; i < chain.length - 1; i++) {
      const e = chain[i], next = chain[i + 1];
      if (!DataOpen.setOpen(e, true)) break;   // 【変更 0.4901】深すぎる枝 (DATA_TREE_OPEN_DEPTH) は開かず、その下の行も作らない
      if (!next.el) {
        const box = DataRows.kidsBox(e);
        const at = DataSearch.at(DataRead.kids(e), next);
        if (box && at >= 0) DataRows.fill(e, box, Math.ceil((at + 1) / DataTreeState.CHUNK) * DataTreeState.CHUNK);
      }
    }
  },
};
