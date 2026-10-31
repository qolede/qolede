// =================================================================================================
// 【追加 0.389】JSON・YAML・XML を木の形で見る (DataTree)
//
// TextView の「整形」で使う。読み取りは JSON.parse・js-yaml (同梱)・DOMParser (application/xml)。
//   ・木はすべて textContent で作る (中身を HTML として読まない)。DOMParser は外部の DTD・XSL・実体を読みに行かない。
//   ・開いた枝の子だけを作る (遅延)。子が多い枝は CHUNK 件ずつ出し、「続き」のボタンを置く。
//   ・検索は画面ではなく読み取った中身を辿り、当たった所の枝を開いて印を付ける (閉じた枝は Ctrl+F では見つからないため)。
//   ・読み取れないときは parse が投げる。TextView が文字の表示に切り替えて理由を出す。
// =================================================================================================
import { DATA_TREE_BYTES, DATA_TREE_YAML_BYTES } from '../common/limits';   // 【変更 0.516】上限は台帳から
import { DataParse, FMT_NAME, Xml, isObj } from './24-data-parse';   // 【変更 0.559】型と読み取りは 24-data-parse.ts
import type { Ent, Fmt, Parsed } from './24-data-parse';
import { DataOpen } from './24-data-open';   // 【変更 0.560】行・開閉・検索・状態は別のファイルに分けた
import { DataRows } from './24-data-rows';
import { DataSearch } from './24-data-search';
import { St } from './24-data-state';
import { LandXml } from './24-landxml-summary';   // 【変更 0.558】0.559 まではこのファイルにあった
import { XmlInTree } from './24-xml-in-tree';

export { LandXml, XmlInTree };

export const DataTree = {
  ...DataParse,
  ...DataRows,
  ...DataOpen,
  ...DataSearch,
  CHUNK: St.CHUNK,
  OPEN_ALL_MAX: St.OPEN_ALL_MAX,
  SMALL: St.SMALL,
  WALK_MAX: St.WALK_MAX,
  OPEN_FIRST_MAX: St.OPEN_FIRST_MAX,
  HIT_MAX: St.HIT_MAX,
  entOf: St.entOf,
  note: St.note,
  // 状態は St に持つ。試験と外の部品は今までどおりここから読める
  get cur() { return St.cur; },
  set cur(v) { St.cur = v; },
  get host() { return St.host; },
  set host(v) { St.host = v; },
  get body() { return St.body; },
  set body(v) { St.body = v; },
  get sel() { return St.sel; },
  set sel(v) { St.sel = v; },
  get q() { return St.q; },
  set q(v) { St.q = v; },
  get hits() { return St.hits; },
  set hits(v) { St.hits = v; },
  get hitAt() { return St.hitAt; },
  set hitAt(v) { St.hitAt = v; },
  get hitCut() { return St.hitCut; },
  set hitCut(v) { St.hitCut = v; },
  get timer() { return St.timer; },
  set timer(v) { St.timer = v; },
  get root() { return St.root; },
  set root(v) { St.root = v; },
  get ents() { return St.ents; },
  set ents(v) { St.ents = v; },
  LIMIT: <Record<Fmt, number>>{ json: DATA_TREE_BYTES, ndjson: DATA_TREE_BYTES, xml: DATA_TREE_BYTES, yaml: DATA_TREE_YAML_BYTES },
  // ---- 画面 ----
  // host (#view-md) に木を出す。p は parse の結果
  show(host: HTMLElement, p: Parsed, name: string) {
    DataTree.dispose();
    St.cur = p;
    St.host = host;
    const wrap = document.createElement('div');
    wrap.className = 'dt-wrap';
    const bar = document.createElement('div');
    bar.className = 'dt-bar';
    bar.setAttribute('role', 'toolbar');
    bar.setAttribute('aria-label', FMT_NAME[p.fmt] + ' の木の操作');
    const btn = (label: string, title: string, fn: () => void) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.textContent = label;
      b.title = title;
      b.addEventListener('click', fn);
      return b;
    };
    const find = document.createElement('input');
    find.type = 'search';
    find.className = 'dt-find';
    find.placeholder = '木の中を検索';
    find.title = '名前と値を探します (Enter で次、Shift+Enter で前)';
    find.setAttribute('aria-label', '木の中を検索');
    const cnt = document.createElement('span');
    cnt.className = 'dt-count';
    cnt.setAttribute('role', 'status');
    const path = document.createElement('span');
    path.className = 'dt-path';
    path.title = '選んだ行の道筋';
    bar.append(
      btn('すべて開く', 'すべての枝を開く', () => DataOpen.openAll()),
      btn('すべて閉じる', 'すべての枝を閉じる', () => DataOpen.closeAll()),
      find,
      btn('▲', '前の当たり (Shift+Enter)', () => DataSearch.step(-1)),
      btn('▼', '次の当たり (Enter)', () => DataSearch.step(1)),
      cnt, path,
      btn('道筋をコピー', '選んだ行の道筋をコピー', () => DataTree.copy('path')),
      btn('値をコピー', '選んだ行の値をコピー', () => DataTree.copy('value')));
    find.addEventListener('input', () => {
      clearTimeout(St.timer);
      St.timer = window.setTimeout(() => DataSearch.search(find.value), 200);
    });
    find.addEventListener('keydown', ev => {
      ev.stopPropagation();
      if (ev.key === 'Enter') { ev.preventDefault(); clearTimeout(St.timer); if (find.value !== St.q) DataSearch.search(find.value); else DataSearch.step(ev.shiftKey ? -1 : 1); }
      if (ev.key === 'Escape' && find.value) { ev.preventDefault(); find.value = ''; DataSearch.search(''); }
    });
    const body = document.createElement('div');
    body.className = 'dt-body';
    body.setAttribute('role', 'tree');
    body.setAttribute('aria-label', name);
    body.addEventListener('click', ev => {
      const t = ev.target as HTMLElement;
      const more = t.closest('.dt-more') as HTMLElement | null;
      if (more) { DataRows.moreOf(more); return; }
      const h = t.closest('.dt-h') as HTMLElement | null;
      if (!h || !h.parentElement) return;
      const e = St.entOf(h.parentElement);
      if (!e) return;
      DataOpen.select(e);
      // 文字を選んでいる途中 (ドラッグ) なら開閉しない
      const s = window.getSelection();
      if (s && !s.isCollapsed && h.contains(s.anchorNode)) return;
      if (DataParse.isBranch(e)) DataOpen.toggle(e);
    });
    wrap.append(bar);
    if (p.landxml && p.landxml.length) wrap.appendChild(LandXml.box(p.landxml));   // 【追加 0.479】LandXML の概要
    wrap.append(body);
    host.textContent = '';
    host.appendChild(wrap);
    St.body = body;
    // 【追加 0.407】上の段も、見えない根の子として CHUNK 件ずつ出す。0.406 までは全部の行を一度に作っていた
    //   (ファイル全体が配列の JSON や NDJSON は、中身がそのまま上の段になる)
    const root: Ent = { k: null, v: null, p: '', d: -1, kc: p.top, el: wrap };
    St.root = root;
    St.ents.set(wrap, root);
    DataRows.fill(root, body, St.CHUNK);
    // 小さければすべて開く。大きければ上の段の枝を、作る行が OPEN_FIRST_MAX に収まる所まで開く
    const small = DataOpen.countUpTo(p.top, St.SMALL) < St.SMALL;
    if (small) DataOpen.openAll();
    else {
      let budget = St.OPEN_FIRST_MAX;
      for (const e of p.top) {
        if (!e.el) break;
        if (!DataParse.isBranch(e)) continue;
        const n = Math.min(DataParse.kidCount(e), St.CHUNK);
        if (n > budget) break;
        DataOpen.setOpen(e, true);
        budget -= n;
      }
    }
    if (p.top.length === 1 && !small) {
      for (const c of DataParse.kids(p.top[0]).slice(0, 50)) if (DataParse.isBranch(c) && DataParse.kids(c).length <= 50) DataOpen.setOpen(c, true);
    }
  },
  dispose() {
    clearTimeout(St.timer);
    St.cur = null;
    St.body = null;
    St.root = null;
    St.host = null;
    St.sel = null;
    St.q = '';
    St.hits = [];
    St.hitAt = -1;
    St.ents = new WeakMap();
  },
  // 選んだ行の道筋か値をコピーする
  async copy(what: 'path' | 'value') {
    const e = St.sel;
    if (!e) { St.note('先に行を選んでください'); return; }
    let t = '';
    if (what === 'path') t = e.p;
    else if (e.v instanceof Node) {
      const lt = Xml.leafText(e.v);
      t = lt !== null ? lt : (e.v.nodeType === 1 ? new XMLSerializer().serializeToString(e.v) : (e.v.nodeValue || ''));
    } else if (typeof e.v === 'string') t = e.v;
    else { try { t = JSON.stringify(e.v, null, 2); } catch (err) { t = String(e.v); } }
    try {
      await navigator.clipboard.writeText(t);
    } catch (err) {
      const ta = document.createElement('textarea');
      ta.value = t;
      ta.style.position = 'fixed'; ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      try { document.execCommand('copy'); } catch (err2) {}
      ta.remove();
    }
    St.note(what === 'path' ? '道筋をコピーしました' : '値をコピーしました');
  },
  // 属性の欄に出す概要 (形式・節の数・深さ)
  stats() {
    const p = St.cur;
    if (!p) return null;
    let n = 0, depth = 0, cut = false;
    const st: [Ent, number][] = p.top.map(e => [e, 1]);
    while (st.length) {
      const [e, d] = st.pop() as [Ent, number];
      if (++n > St.WALK_MAX) { cut = true; break; }
      if (d > depth) depth = d;
      if (DataParse.isBranch(e)) for (const c of DataParse.kids(e)) st.push([c, d + 1]);
    }
    return { fmt: p.landxml ? 'LandXML (3 次元設計データの XML)' : FMT_NAME[p.fmt], nodes: n, depth, cut };   // 【変更 0.479】LandXML
  }
};
