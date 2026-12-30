// 【変更 0.561】24-data-tree.ts から分けた: 木の画面を組み立てる所 (中身は同じ。show を小さな部品に分けた)。
import { DataOpen } from './data-open';
import { DataRead, FMT_NAME, JsonNum, Xml } from './data-read';
import type { DataNode, Parsed } from './data-read';
import { DataRows } from './data-rows';
import { DataSearch } from './data-search';
import { DataTreeState } from './data-state';
import { LandXml } from '../landxml/landxml-summary';
import { htmlButton } from '../../../common/text/html';   // 【追加 0.1733】
import { DATA_COPY_CHARS, DATA_COPY_VALUES } from '../../../common/limits';   // 【追加 0.1931】

// 操作の帯 (開く・閉じる・検索・コピー)
function makeBar(p: Parsed) {
  const bar = document.createElement('div');
  bar.className = 'dt-bar';
  bar.setAttribute('role', 'toolbar');
  bar.setAttribute('aria-label', FMT_NAME[p.fmt] + ' の木の操作');
  const btn = htmlButton;   // 【変更 0.1733】common/html の htmlButton (0.1732 までは同じ働きの写し)
  const find = document.createElement('input');
  find.type = 'search';
  find.className = 'dt-find';
  find.placeholder = '木の中を検索';
  find.title = '名前と値を探します (Enter で次、Shift+Enter で前)';
  find.setAttribute('aria-label', '木の中を検索');
  const cnt = document.createElement('span');
  cnt.className = 'dt-count';
  cnt.setAttribute('role', 'status');
  // 【追加 0.862】探す所を選ぶ (名前と値・名前・値)。ツリーの検索の形式のボタンと同じ型 (押した状態は太字と下線も)
  const targets = document.createElement('span');
  targets.className = 'dt-targets';
  targets.setAttribute('role', 'group');
  targets.setAttribute('aria-label', '探す所');
  for (const [v, label, title] of [['both', '名前と値', '名前と値の両方を探す'], ['key', '名前', '名前 (キー・要素名) だけを探す'], ['value', '値', '値だけを探す']] as const) {
    const b = btn(label, title, () => {
      DataTreeState.target = v;
      targets.querySelectorAll('button').forEach(x => { const on = x === b; x.classList.toggle('active', on); x.setAttribute('aria-pressed', String(on)); });
      if (find.value.trim()) DataSearch.search(find.value);
    });
    const on = DataTreeState.target === v;
    b.classList.toggle('active', on);
    b.setAttribute('aria-pressed', String(on));
    targets.appendChild(b);
  }
  targets.addEventListener('keydown', ev => { if (ev.key === 'Enter' || ev.key === ' ') ev.stopPropagation(); });
  const path = document.createElement('span');
  path.className = 'dt-path';
  path.title = '選んだ行の道筋';
  bar.append(
    btn('すべて開く', 'すべての枝を開く', () => DataOpen.openAll()),
    btn('すべて閉じる', 'すべての枝を閉じる', () => DataOpen.closeAll()),
    find,
    targets,
    btn('◀ 前へ', '前の当たり (Shift+Enter)', () => DataSearch.step(-1)),   // 【変更 0.862】ツリーの検索の帯と同じ文言 (0.861 までは ▲ ▼)
    btn('次へ ▶', '次の当たり (Enter)', () => DataSearch.step(1)),
    cnt, path,
    btn('道筋をコピー', '選んだ行の道筋をコピー', () => DataShow.copy('path')),
    btn('値をコピー', '選んだ行の値をコピー', () => DataShow.copy('value')));
  find.addEventListener('input', () => {
    clearTimeout(DataTreeState.timer);
    DataTreeState.timer = window.setTimeout(() => DataSearch.search(find.value), 200);
  });
  find.addEventListener('keydown', ev => {
    ev.stopPropagation();
    // 【追加 0.694】日本語の変換中の Enter・Esc は変換に任せる (0.653 のレビューの X35)
    if (ev.isComposing || ev.keyCode === 229) return;
    // 【修正 0.769】探した語 (St.q) は前後の空白を除いたものなので、比べるときも除く。0.766 までは前後に空白があると毎回探し直し、
    // Enter・Shift+Enter がいつも最初の当たりに戻った (0.701 のレビューのデータ検索前後空白)
    if (ev.key === 'Enter') { ev.preventDefault(); clearTimeout(DataTreeState.timer); if (find.value.trim() !== DataTreeState.q) DataSearch.search(find.value); else DataSearch.step(ev.shiftKey ? -1 : 1); }
    if (ev.key === 'Escape' && find.value) { ev.preventDefault(); find.value = ''; DataSearch.search(''); }
  });
  return bar;
}
// 木の本体と、クリックの受け口
function makeBody(name: string) {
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
    const e = DataTreeState.entOf(h.parentElement);
    if (!e) return;
    DataOpen.select(e);
    // 文字を選んでいる途中 (ドラッグ) なら開閉しない
    const s = window.getSelection();
    if (s && !s.isCollapsed && h.contains(s.anchorNode)) return;
    if (DataRead.isBranch(e)) DataOpen.toggle(e);
  });
  return body;
}
// 最初に開く枝を決める
function openFirst(p: Parsed) {
  // 小さければすべて開く。大きければ上の段の枝を、作る行が OPEN_FIRST_MAX に収まる所まで開く
  const small = DataOpen.countUpTo(p.top, DataTreeState.SMALL) < DataTreeState.SMALL;
  if (small) DataOpen.openAll();
  else {
    let budget = DataTreeState.OPEN_FIRST_MAX;
    for (const e of p.top) {
      if (!e.el) break;
      if (!DataRead.isBranch(e)) continue;
      const n = Math.min(DataRead.kidCount(e), DataTreeState.CHUNK);
      if (n > budget) break;
      DataOpen.setOpen(e, true);
      budget -= n;
    }
  }
  if (p.top.length === 1 && !small) {
    for (const c of DataRead.kids(p.top[0]).slice(0, 50)) if (DataRead.isBranch(c) && DataRead.kids(c).length <= 50) DataOpen.setOpen(c, true);
  }
}

/*
 * 【追加 0.769】木の値 (配列・オブジェクト・数) を写すための文字。数の無限大・NaN は YAML の書き方 (.inf・-.inf・.nan) にする。
 * 循環する値は null (文字にできない)。【追加 0.1931】大きすぎる値は false (値の数が DATA_COPY_VALUES、文字列の合計が DATA_COPY_CHARS を超える)。
 * 0.1911 までは上限が無く、YAML の別名で同じ値を何度も指す値 (別名の爆弾) を写すと、別名 7 段で 6 秒後にスタックあふれ、12 段では止まったままになり、
 * あふれたときも「循環する」と知らせていた (36 回目のレビュー R3)
 */
export function dataValueText(v: unknown): string | null | false {
  if (typeof v === 'number' && !Number.isFinite(v)) return Number.isNaN(v) ? '.nan' : (v > 0 ? '.inf' : '-.inf');
  const mark = '\u0000QDNUM:';
  let values = 0, chars = 0;
  const big = new Error('too big');
  try {
    const s = JSON.stringify(v, (k, x) => {
      if (++values > DATA_COPY_VALUES) throw big;
      chars += k.length + (typeof x === 'string' ? x.length : 0);
      if (chars > DATA_COPY_CHARS) throw big;
      return typeof x === 'number' && !Number.isFinite(x) ? mark + (Number.isNaN(x) ? '.nan' : (x > 0 ? '.inf' : '-.inf')) : x;
    }, 2);
    if (s === undefined) return String(v);
    return s.replace(/"\\u0000QDNUM:([^"]*)"/g, '$1');
  } catch (e) {
    // 循環は TypeError。スタックあふれ (RangeError、深すぎる入れ子) と文字列の長さの上限 (RangeError: Invalid string length) は大きすぎる側
    return e === big || e instanceof RangeError ? false : null;
  }
}
export const DataShow = {
  // ---- 画面 ----
  // host (#view-md) に木を出す。p は parse の結果
  show(host: HTMLElement, p: Parsed, name: string) {
    DataShow.dispose();
    DataTreeState.cur = p;
    DataTreeState.host = host;
    const wrap = document.createElement('div');
    wrap.className = 'dt-wrap';
    wrap.append(makeBar(p));
    if (p.landxml?.length) wrap.appendChild(LandXml.box(p.landxml));   // 【追加 0.479】LandXML の概要
    const body = makeBody(name);
    wrap.append(body);
    host.textContent = '';
    host.appendChild(wrap);
    DataTreeState.body = body;
    // 【追加 0.407】上の段も、見えない根の子として CHUNK 件ずつ出す。0.406 までは全部の行を一度に作っていた
    //   (ファイル全体が配列の JSON や NDJSON は、中身がそのまま上の段になる)
    const root: DataNode = { k: null, v: null, p: '', d: -1, kc: p.top, el: wrap };
    DataTreeState.root = root;
    DataTreeState.ents.set(wrap, root);
    DataRows.fill(root, body, DataTreeState.CHUNK);
    openFirst(p);
  },
  dispose() {   // データの木を片付ける
    clearTimeout(DataTreeState.timer);
    DataTreeState.cur = null;
    DataTreeState.body = null;
    DataTreeState.root = null;
    DataTreeState.host = null;
    DataTreeState.sel = null;
    DataTreeState.q = '';
    DataTreeState.hits = [];
    DataTreeState.hitAt = -1;
    DataTreeState.ents = new WeakMap();
  },
  // 選んだ行の道筋か値をコピーする
  async copy(what: 'path' | 'value') {
    const e = DataTreeState.sel;
    if (!e) { DataTreeState.note('先に行を選んでください'); return; }
    let t = '';
    if (what === 'path') t = e.p;
    else if (e.v instanceof Node) {
      const lt = Xml.leafText(e.v);
      // 【変更 0.694】xml:space="preserve" の葉は前後の空白も写す (X33)
      t = lt !== null ? (Xml.preserve(e.v) ? (e.v.textContent || '') : lt) : (e.v.nodeType === 1 ? new XMLSerializer().serializeToString(e.v) : (e.v.nodeValue || ''));
    } else if (typeof e.v === 'string') t = e.v;
    else if (e.v instanceof JsonNum) t = e.v.raw;   // 【追加 0.649】字面のまま写す (D04)
    else {
      // 【修正 0.769】YAML の無限大・NaN は null にせず、YAML の書き方 (.inf・-.inf・.nan) で写す。0.766 までは JSON.stringify が null にした
      // (0.701 のレビューの YAML 特殊数値コピー)。循環する値 (アンカーの自己参照) は文字にできないので、[object Object] を写さずに知らせる
      // (0.701 のレビューの YAML 循環値コピー)
      const r = dataValueText(e.v);
      if (r === null) { DataTreeState.note('値が自分自身を含む (循環する) ため、文字にできませんでした。元の文字の表示から写してください'); return; }
      if (r === false) { DataTreeState.note('値が大きすぎる (別名で同じ値を何度も指すなど) ため、文字にできませんでした。元の文字の表示から写してください'); return; }   // 【追加 0.1931】R3
      t = r;
    }
    // 【変更 0.694】両方の道でコピーできなかったときは「できませんでした」と知らせる。0.680 までは結果を見ずに「コピーしました」と出した (0.653 のレビューの X34)
    let ok = true;
    try {
      await navigator.clipboard.writeText(t);
    } catch {
      const ta = document.createElement('textarea');
      ta.value = t;
      ta.style.position = 'fixed'; ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      try { ok = document.execCommand('copy') === true; } catch { ok = false; }
      ta.remove();
    }
    DataTreeState.note(!ok ? 'コピーできませんでした (ブラウザーがクリップボードを使わせませんでした)' : what === 'path' ? '道筋をコピーしました' : '値をコピーしました');
  },
  // 属性の欄に出す概要 (形式・節の数・深さ)
  stats() {
    const p = DataTreeState.cur;
    if (!p) return null;
    let n = 0, depth = 0, cut = false;
    // 【修正 0.875】子は番号で 1 つずつ読み、上限に届いたら次の子を読む前に止める。0.874 までは枝の子を全部積んでから上限を見たので、
    // 1,000 件を超える配列の「読まれた番号の子だけを作る」(0.785) が効かず、属性の欄を出すだけで全部の子を作った (0.848 のレビュー B5)
    // 【変更 0.4761】XML の節で、まだ子の欄 (DataNode) を作っていない所は DOM の子をそのまま数える。
    //   0.4741 までは数えるだけのために全部の節の欄 (道筋の文字・同じ名前の数の表) を作っていた (LandXML 5.8 MB で 0.16 秒)。
    //   数える節・順・深さは同じ (子は Xml.kids、枝は isBranch と同じ「葉の文字が無い要素か文書」)
    type Frame = { ks: DataNode[]; i: number; d: number; dom: false } | { ks: Node[]; i: number; d: number; dom: true };
    // 【変更 0.5341】子が無いか、文字 (CDATA) 1 つだけの要素は、子の配列を作らずに葉と分かる (結果は同じ)。0.5321 までは葉ごとに配列を作り、
    //   空白の文字を正規表現で調べていた (面の点 9 万・三角形 18 万の LandXML 8.6 MB で 0.23 秒)
    const domKids = (v: Node) => {
      if (v.nodeType !== 9) {
        if (v.nodeType !== 1) return null;
        const c = v.firstChild;
        if (!c || (c === v.lastChild && (c.nodeType === 3 || c.nodeType === 4))) return null;
      }
      const ks = Xml.kids(v); return (v.nodeType === 9 || (v.nodeType === 1 && !(ks.length === 0 || (ks.length === 1 && (ks[0].nodeType === 3 || ks[0].nodeType === 4))))) ? ks : null;
    };
    const st: Frame[] = [{ ks: p.top, i: 0, d: 1, dom: false }];
    while (st.length) {
      const f = st[st.length - 1];
      if (f.i >= f.ks.length) { st.pop(); continue; }
      if (n >= DataTreeState.WALK_MAX) { n++; cut = true; break; }
      n++;
      if (f.d > depth) depth = f.d;
      if (f.dom) {
        const ks = domKids(f.ks[f.i++]);
        if (ks) st.push({ ks, i: 0, d: f.d + 1, dom: true });
        continue;
      }
      const e = f.ks[f.i++];
      if (!DataRead.isBranch(e)) continue;
      if (!e.kc && e.v instanceof Node) st.push({ ks: Xml.kids(e.v), i: 0, d: f.d + 1, dom: true });
      else st.push({ ks: DataRead.kids(e), i: 0, d: f.d + 1, dom: false });
    }
    return { fmt: p.landxml ? 'LandXML (3 次元設計データの XML)' : FMT_NAME[p.fmt], nodes: n, depth, cut };   // 【変更 0.479】LandXML
  }
};
