// =================================================================================================
// 【追加 0.389】JSON・YAML・XML を木の形で見る (DataTree)
//
// TextView の「整形」で使う。読み取りは JSON.parse・js-yaml (同梱)・DOMParser (application/xml)。
//   ・木はすべて textContent で作る (中身を HTML として読まない)。DOMParser は外部の DTD・XSL・実体を読みに行かない。
//   ・開いた枝の子だけを作る (遅延)。子が多い枝は CHUNK 件ずつ出し、「続き」のボタンを置く。
//   ・検索は画面ではなく読み取った中身を辿り、当たった所の枝を開いて印を付ける (閉じた枝は Ctrl+F では見つからないため)。
//   ・読み取れないときは parse が投げる。TextView が文字の表示に切り替えて理由を出す。
// =================================================================================================
import { DATA_TREE_BYTES, DATA_TREE_HITS, DATA_TREE_OPEN_ALL_ROWS, DATA_TREE_OPEN_FIRST_ROWS, DATA_TREE_VALUE_CHARS, DATA_TREE_WALK_NODES, DATA_TREE_YAML_BYTES } from '../common/limits';   // 【変更 0.516】上限は台帳から
import { DataParse, FMT_NAME, Xml, isObj } from './24-data-parse';   // 【変更 0.559】型と読み取りは 24-data-parse.ts
import type { Ent, Fmt, Parsed } from './24-data-parse';
import { LandXml } from './24-landxml-summary';   // 【変更 0.558】0.558 まではこのファイルにあった
import { XmlInTree } from './24-xml-in-tree';

export { LandXml, XmlInTree };

export const DataTree = {
  ...DataParse,
  CHUNK: 1000,              // 1 つの枝で一度に出す子の数
  OPEN_ALL_MAX: DATA_TREE_OPEN_ALL_ROWS,      // 「すべて開く」で作る行の上限
  SMALL: 400,               // これより節が少なければ最初からすべて開く
  WALK_MAX: DATA_TREE_WALK_NODES,         // 検索で辿る節の上限 (YAML の別名で膨らむもの対策)
  OPEN_FIRST_MAX: DATA_TREE_OPEN_FIRST_ROWS,     // 【追加 0.407】最初に上の段の枝を開くとき、作る行の上限
  HIT_MAX: DATA_TREE_HITS,
  LIMIT: <Record<Fmt, number>>{ json: DATA_TREE_BYTES, ndjson: DATA_TREE_BYTES, xml: DATA_TREE_BYTES, yaml: DATA_TREE_YAML_BYTES },
  cur: null as Parsed | null,
  host: null as HTMLElement | null,
  body: null as HTMLElement | null,
  sel: null as Ent | null,
  q: '',
  hits: [] as Ent[][],
  hitAt: -1,
  hitCut: false,
  timer: 0,
  root: null as Ent | null,   // 【追加 0.407】上の段を子に持つ見えない根 (上の段も CHUNK 件ずつ出すため)
  // 検索に使う、行の文字
  textOf(e: Ent) {
    const v = e.v;
    if (v instanceof Node) {
      if (v.nodeType === 1) {
        let s = v.nodeName;
        if (DataTree.cur && DataTree.cur.landxml) s += ' ' + LandXml.hint(v as Element) + ' ' + (LandXml.PROPS[(v as Element).getAttribute('label') || ''] || '');   // 【追加 0.479】日本語の名前でも探せる
        for (const a of Array.from((v as Element).attributes)) s += ' ' + a.name + '=' + a.value;
        const t = Xml.leafText(v);
        return t ? s + ' ' + t : s;
      }
      return v.nodeValue || (v.nodeType === 10 ? (v as DocumentType).name : '');
    }
    const s = (e.k !== null ? e.k + ' ' : '');
    if (v === null || typeof v !== 'object') return s + String(v);
    return s;
  },
  // ---- 行の見た目 ----
  span(cls: string, t: string) {
    const s = document.createElement('span');
    s.className = cls;
    s.textContent = t.length > DATA_TREE_VALUE_CHARS ? t.slice(0, DATA_TREE_VALUE_CHARS) + ' …(全 ' + t.length.toLocaleString() + ' 文字)' : t;
    return s;
  },
  valueSpans(v: unknown): HTMLElement[] {
    const S = DataTree.span;
    if (v === null || v === undefined) return [S('dt-lit', 'null')];
    if (typeof v === 'string') return [S('dt-str', '"' + v + '"')];
    if (typeof v === 'number' || typeof v === 'bigint') return [S('dt-num', String(v))];
    if (typeof v === 'boolean') return [S('dt-lit', String(v))];
    if (v instanceof Date) return [S('dt-str', isNaN(v.getTime()) ? String(v) : v.toISOString())];
    if (Array.isArray(v)) return [S('dt-punc', '[ ]')];
    if (isObj(v)) return [S('dt-punc', '{ }')];
    return [S('dt-str', String(v))];
  },
  headSpans(e: Ent): HTMLElement[] {
    const S = DataTree.span;
    const v = e.v;
    const out: HTMLElement[] = [];
    if (v instanceof Node) {
      switch (v.nodeType) {
        case 1: {
          const el = v as Element;
          out.push(S('dt-key', el.nodeName));
          // 【追加 0.479】LandXML: 要素の名前に日本語の名前を添える。Property は「label = value」の 1 行に
          const lx = DataTree.cur && DataTree.cur.landxml ? LandXml.hint(el) : '';
          if (lx) out.push(S('dt-note', ' ' + lx));
          if (lx && el.localName === 'Property' && el.hasAttribute('label')) {
            const lb = el.getAttribute('label') || '', jp = LandXml.PROPS[lb];
            out.push(S('dt-punc', ' '), S('dt-attr', lb), S('dt-note', jp ? ' ' + jp : ''), S('dt-punc', ' = '), S('dt-str', el.getAttribute('value') || ''));
            break;
          }
          for (const a of Array.from(el.attributes)) out.push(S('dt-attr', ' ' + a.name + '='), S('dt-str', '"' + a.value + '"'));
          const t = Xml.leafText(v);
          if (t === '') out.push(S('dt-punc', ' (空)'));
          else if (t !== null) out.push(S('dt-punc', ' : '), S('dt-str', t));
          break;
        }
        case 3: case 4: out.push(S('dt-str', (v.nodeValue || '').trim())); break;
        case 7: out.push(S('dt-punc', '<?' + (v as ProcessingInstruction).target + ' ' + (v.nodeValue || '') + '?>')); break;
        case 8: out.push(S('dt-punc', '<!-- ' + (v.nodeValue || '').trim() + ' -->')); break;
        case 10: {
          const dt = v as DocumentType;
          out.push(S('dt-punc', 'DOCTYPE ' + dt.name + (dt.publicId ? ' PUBLIC "' + dt.publicId + '"' : '') + (dt.systemId ? ' SYSTEM "' + dt.systemId + '"' : '')),
            S('dt-note', '  外部の DTD は読みません'));
          break;
        }
        default: out.push(S('dt-punc', v.nodeName));
      }
      return out;
    }
    if (e.k !== null) out.push(S(e.idx ? 'dt-idx' : 'dt-key', e.k), S('dt-punc', ': '));
    if (e.bad) { out.push(S('dt-str', String(v)), S('dt-bad', '  読み取れない行: ' + e.bad)); return out; }
    if (e.loop) { out.push(S('dt-punc', '↻ '), S('dt-note', (e.loop.p || '(全体)') + ' と同じ (循環しているため開きません)')); return out; }
    if (!DataTree.isBranch(e)) out.push(...DataTree.valueSpans(v));
    else out.push(S('dt-punc dt-ob', Array.isArray(v) ? '[' : '{'));   // 開いているときだけ見える
    return out;
  },
  // ---- 画面 ----
  // host (#view-md) に木を出す。p は parse の結果
  show(host: HTMLElement, p: Parsed, name: string) {
    DataTree.dispose();
    DataTree.cur = p;
    DataTree.host = host;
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
      btn('すべて開く', 'すべての枝を開く', () => DataTree.openAll()),
      btn('すべて閉じる', 'すべての枝を閉じる', () => DataTree.closeAll()),
      find,
      btn('▲', '前の当たり (Shift+Enter)', () => DataTree.step(-1)),
      btn('▼', '次の当たり (Enter)', () => DataTree.step(1)),
      cnt, path,
      btn('道筋をコピー', '選んだ行の道筋をコピー', () => DataTree.copy('path')),
      btn('値をコピー', '選んだ行の値をコピー', () => DataTree.copy('value')));
    find.addEventListener('input', () => {
      clearTimeout(DataTree.timer);
      DataTree.timer = window.setTimeout(() => DataTree.search(find.value), 200);
    });
    find.addEventListener('keydown', ev => {
      ev.stopPropagation();
      if (ev.key === 'Enter') { ev.preventDefault(); clearTimeout(DataTree.timer); if (find.value !== DataTree.q) DataTree.search(find.value); else DataTree.step(ev.shiftKey ? -1 : 1); }
      if (ev.key === 'Escape' && find.value) { ev.preventDefault(); find.value = ''; DataTree.search(''); }
    });
    const body = document.createElement('div');
    body.className = 'dt-body';
    body.setAttribute('role', 'tree');
    body.setAttribute('aria-label', name);
    body.addEventListener('click', ev => {
      const t = ev.target as HTMLElement;
      const more = t.closest('.dt-more') as HTMLElement | null;
      if (more) { DataTree.moreOf(more); return; }
      const h = t.closest('.dt-h') as HTMLElement | null;
      if (!h || !h.parentElement) return;
      const e = DataTree.entOf(h.parentElement);
      if (!e) return;
      DataTree.select(e);
      // 文字を選んでいる途中 (ドラッグ) なら開閉しない
      const s = window.getSelection();
      if (s && !s.isCollapsed && h.contains(s.anchorNode)) return;
      if (DataTree.isBranch(e)) DataTree.toggle(e);
    });
    wrap.append(bar);
    if (p.landxml && p.landxml.length) wrap.appendChild(LandXml.box(p.landxml));   // 【追加 0.479】LandXML の概要
    wrap.append(body);
    host.textContent = '';
    host.appendChild(wrap);
    DataTree.body = body;
    // 【追加 0.407】上の段も、見えない根の子として CHUNK 件ずつ出す。0.406 までは全部の行を一度に作っていた
    //   (ファイル全体が配列の JSON や NDJSON は、中身がそのまま上の段になる)
    const root: Ent = { k: null, v: null, p: '', d: -1, kc: p.top, el: wrap };
    DataTree.root = root;
    DataTree.ents.set(wrap, root);
    DataTree.fill(root, body, DataTree.CHUNK);
    // 小さければすべて開く。大きければ上の段の枝を、作る行が OPEN_FIRST_MAX に収まる所まで開く
    const small = DataTree.countUpTo(p.top, DataTree.SMALL) < DataTree.SMALL;
    if (small) DataTree.openAll();
    else {
      let budget = DataTree.OPEN_FIRST_MAX;
      for (const e of p.top) {
        if (!e.el) break;
        if (!DataTree.isBranch(e)) continue;
        const n = Math.min(DataTree.kidCount(e), DataTree.CHUNK);
        if (n > budget) break;
        DataTree.setOpen(e, true);
        budget -= n;
      }
    }
    if (p.top.length === 1 && !small) {
      for (const c of DataTree.kids(p.top[0]).slice(0, 50)) if (DataTree.isBranch(c) && DataTree.kids(c).length <= 50) DataTree.setOpen(c, true);
    }
  },
  dispose() {
    clearTimeout(DataTree.timer);
    DataTree.cur = null;
    DataTree.body = null;
    DataTree.root = null;
    DataTree.host = null;
    DataTree.sel = null;
    DataTree.q = '';
    DataTree.hits = [];
    DataTree.hitAt = -1;
    DataTree.ents = new WeakMap();
  },
  ents: new WeakMap<HTMLElement, Ent>(),
  entOf(el: HTMLElement) { return DataTree.ents.get(el) || null; },
  row(e: Ent) {
    const n = document.createElement('div');
    n.className = 'dt-n';
    n.setAttribute('role', 'treeitem');
    const h = document.createElement('div');
    h.className = 'dt-h';
    const tg = document.createElement('span');
    tg.className = 'dt-tg';
    tg.setAttribute('aria-hidden', 'true');
    const br = DataTree.isBranch(e);
    tg.textContent = br ? '▸' : '';
    h.appendChild(tg);
    h.append(...DataTree.headSpans(e));
    if (br) {
      n.setAttribute('aria-expanded', 'false');
      h.appendChild(DataTree.span('dt-sum', ' ' + DataTree.summary(e)));
    }
    n.appendChild(h);
    e.el = n;
    DataTree.ents.set(n, e);
    if (DataTree.q) DataTree.markHead(h);
    return n;
  },
  kidsBox(e: Ent) {
    const n = e.el;
    if (!n) return null;
    let box = n.querySelector(':scope > .dt-k') as HTMLElement | null;
    if (!box) {
      box = document.createElement('div');
      box.className = 'dt-k';
      box.setAttribute('role', 'group');
      n.appendChild(box);
      DataTree.fill(e, box, DataTree.CHUNK);
    }
    return box;
  },
  // 子を upto 件目まで出す (続きのボタンは付け直す)
  fill(e: Ent, box: HTMLElement, upto: number) {
    const ks = DataTree.kids(e);
    const old = box.querySelector(':scope > .dt-more');
    if (old) old.remove();
    const have = box.childElementCount;
    const end = Math.min(ks.length, Math.max(upto, have));
    const frag = document.createDocumentFragment();
    for (let i = have; i < end; i++) frag.appendChild(DataTree.row(ks[i]));
    box.appendChild(frag);
    if (end < ks.length) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'dt-more';
      const n = Math.min(DataTree.CHUNK, ks.length - end);
      b.textContent = '続きを ' + n.toLocaleString() + ' 件 (残り ' + (ks.length - end).toLocaleString() + ' 件)';
      box.appendChild(b);
    }
  },
  moreOf(b: HTMLElement) {
    const box = b.parentElement;
    const n = box && box.parentElement;
    const e = n && DataTree.entOf(n);
    if (!box || !e) return;
    DataTree.fill(e, box, box.querySelectorAll(':scope > .dt-n').length + DataTree.CHUNK);
  },
  setOpen(e: Ent, open: boolean) {
    const n = e.el;
    if (!n || !DataTree.isBranch(e)) return;
    const box = open ? DataTree.kidsBox(e) : n.querySelector(':scope > .dt-k') as HTMLElement | null;
    if (box) box.hidden = !open;
    n.setAttribute('aria-expanded', String(open));
    const tg = n.querySelector(':scope > .dt-h > .dt-tg');
    if (tg) tg.textContent = open ? '▾' : '▸';
    n.classList.toggle('dt-open', open);
    if (DataTree.sel === e) DataTree.guide(e);
  },
  // 選んだ行の入っている枝の縦の線を濃くする (開いた枝を選んだときは、その枝の線)
  guide(e: Ent | null) {
    const body = DataTree.body;
    if (!body) return;
    body.querySelectorAll('.dt-guide-on').forEach(x => x.classList.remove('dt-guide-on'));
    if (!e || !e.el) return;
    const own = DataTree.isOpen(e) ? e.el.querySelector(':scope > .dt-k') : null;
    const box = own || (e.el.parentElement && e.el.parentElement.classList.contains('dt-k') ? e.el.parentElement : null);
    if (box) box.classList.add('dt-guide-on');
  },
  isOpen(e: Ent) { return !!e.el && e.el.getAttribute('aria-expanded') === 'true'; },
  toggle(e: Ent) { DataTree.setOpen(e, !DataTree.isOpen(e)); },
  // 節を max まで数える。【追加 0.407】積むと max に届く枝は、子を作らずにそこで max を返す。
  //   0.406 までは子を push(...子) で一度に積んでいたので、子が 15 万件ほどあると引数の数の上限で投げていた
  countUpTo(list: Ent[], max: number) {
    if (list.length >= max) return max;
    let n = 0;
    const st = list.slice();
    while (st.length && n < max) {
      const e = st.pop() as Ent;
      n++;
      if (!DataTree.isBranch(e)) continue;
      if (n + st.length + DataTree.kidCount(e) >= max) return max;
      for (const c of DataTree.kids(e)) st.push(c);
    }
    return n;
  },
  openAll() {
    if (!DataTree.cur) return;
    let budget = DataTree.OPEN_ALL_MAX;
    const st = DataTree.cur.top.slice().reverse();
    while (st.length && budget > 0) {
      const e = st.pop() as Ent;
      if (!DataTree.isBranch(e) || !e.el) continue;
      DataTree.setOpen(e, true);
      const ks = DataTree.kids(e);
      budget -= Math.min(ks.length, DataTree.CHUNK);
      for (let i = Math.min(ks.length, DataTree.CHUNK) - 1; i >= 0; i--) st.push(ks[i]);
    }
    if (budget <= 0) DataTree.note('大きいため、途中まで開きました');
  },
  closeAll() {
    if (!DataTree.body) return;
    DataTree.body.querySelectorAll('.dt-n[aria-expanded="true"]').forEach(n => {
      const e = DataTree.entOf(n as HTMLElement);
      if (e) DataTree.setOpen(e, false);
    });
  },
  note(t: string) {
    const c = DataTree.host && DataTree.host.querySelector('.dt-count');
    if (c) c.textContent = t;
  },
  select(e: Ent) {
    if (DataTree.sel && DataTree.sel.el) DataTree.sel.el.classList.remove('dt-sel');
    DataTree.sel = e;
    if (e.el) e.el.classList.add('dt-sel');
    DataTree.guide(e);
    const p = DataTree.host && DataTree.host.querySelector('.dt-path');
    if (p) p.textContent = e.p || (e.v instanceof Node ? e.v.nodeName : '(全体)');
  },
  // 選んだ行の道筋か値をコピーする
  async copy(what: 'path' | 'value') {
    const e = DataTree.sel;
    if (!e) { DataTree.note('先に行を選んでください'); return; }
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
    DataTree.note(what === 'path' ? '道筋をコピーしました' : '値をコピーしました');
  },
  // ---- 検索 ----
  search(q: string) {
    DataTree.q = q = q.trim();
    DataTree.hits = [];
    DataTree.hitAt = -1;
    DataTree.hitCut = false;
    const body = DataTree.body, p = DataTree.cur;
    if (!body || !p) return;
    body.querySelectorAll('.dt-h').forEach(h => DataTree.markHead(h as HTMLElement));
    body.querySelectorAll('.dt-cur').forEach(x => x.classList.remove('dt-cur'));
    if (!q) { DataTree.note(''); return; }
    const low = q.toLowerCase();
    let seen = 0;
    // 深さ優先で辿る。【追加 0.407】行の並びは当たったときだけ親から作る (0.406 までは 1 段ごとに並びを写していた)
    const st: Ent[] = p.top.slice().reverse();
    while (st.length) {
      const e = st.pop() as Ent;
      if (++seen > DataTree.WALK_MAX) { DataTree.hitCut = true; break; }
      if (DataTree.textOf(e).toLowerCase().indexOf(low) >= 0) {
        DataTree.hits.push(DataTree.chainOf(e));
        if (DataTree.hits.length >= DataTree.HIT_MAX) { DataTree.hitCut = true; break; }
      }
      if (DataTree.isBranch(e)) {
        const ks = DataTree.kids(e);
        for (let i = ks.length - 1; i >= 0; i--) st.push(ks[i]);
      }
    }
    if (!DataTree.hits.length) {
      // 【追加 0.407】途中で打ち切ったときは、無いとは言わない
      DataTree.note(DataTree.hitCut ? '大きいため ' + DataTree.WALK_MAX.toLocaleString() + ' 節まで探しましたが、見つかりません' : '見つかりません');
      return;
    }
    DataTree.step(1);
  },
  step(dir: number) {
    const n = DataTree.hits.length;
    if (!n) return;
    DataTree.hitAt = (DataTree.hitAt + dir + n) % n;
    const chain = DataTree.hits[DataTree.hitAt];
    DataTree.reveal(chain);
    const e = chain[chain.length - 1];
    if (DataTree.body) DataTree.body.querySelectorAll('.dt-cur').forEach(x => x.classList.remove('dt-cur'));
    if (e.el) {
      const h = e.el.querySelector(':scope > .dt-h');
      if (h) { h.classList.add('dt-cur'); h.scrollIntoView({ block: 'center' }); }
      DataTree.select(e);
    }
    DataTree.note((DataTree.hitAt + 1).toLocaleString() + ' / ' + n.toLocaleString() + (DataTree.hitCut ? ' 以上' : '') + ' 件');
  },
  // 上から順に枝を開き、行を作る
  reveal(chain: Ent[]) {
    // 【追加 0.407】上の段の行がまだ無ければ (CHUNK 件より後ろ)、根から出す
    const root = DataTree.root, top = chain[0];
    if (top && !top.el && root && DataTree.body) {
      const at = root.kc ? root.kc.indexOf(top) : -1;
      if (at >= 0) DataTree.fill(root, DataTree.body, Math.ceil((at + 1) / DataTree.CHUNK) * DataTree.CHUNK);
    }
    for (let i = 0; i < chain.length - 1; i++) {
      const e = chain[i], next = chain[i + 1];
      DataTree.setOpen(e, true);
      if (!next.el) {
        const box = DataTree.kidsBox(e);
        const at = DataTree.kids(e).indexOf(next);
        if (box && at >= 0) DataTree.fill(e, box, Math.ceil((at + 1) / DataTree.CHUNK) * DataTree.CHUNK);
      }
    }
  },
  // 行の中の当たりに印を付ける (付け直す)
  markHead(h: HTMLElement) {
    h.querySelectorAll('mark').forEach(m => m.replaceWith(document.createTextNode(m.textContent || '')));
    h.normalize();
    const q = DataTree.q;
    if (!q) return;
    const low = q.toLowerCase();
    h.querySelectorAll('span:not(.dt-tg):not(.dt-sum)').forEach(s => {
      const tn = s.firstChild;
      if (!tn || tn.nodeType !== 3) return;
      const t = tn.nodeValue || '';
      let i = t.toLowerCase().indexOf(low);
      if (i < 0) return;
      const frag = document.createDocumentFragment();
      let at = 0;
      while (i >= 0) {
        if (i > at) frag.appendChild(document.createTextNode(t.slice(at, i)));
        const m = document.createElement('mark');
        m.textContent = t.slice(i, i + q.length);
        frag.appendChild(m);
        at = i + q.length;
        i = t.toLowerCase().indexOf(low, at);
      }
      if (at < t.length) frag.appendChild(document.createTextNode(t.slice(at)));
      s.textContent = '';
      s.appendChild(frag);
    });
  },
  // 属性の欄に出す概要 (形式・節の数・深さ)
  stats() {
    const p = DataTree.cur;
    if (!p) return null;
    let n = 0, depth = 0, cut = false;
    const st: [Ent, number][] = p.top.map(e => [e, 1]);
    while (st.length) {
      const [e, d] = st.pop() as [Ent, number];
      if (++n > DataTree.WALK_MAX) { cut = true; break; }
      if (d > depth) depth = d;
      if (DataTree.isBranch(e)) for (const c of DataTree.kids(e)) st.push([c, d + 1]);
    }
    return { fmt: p.landxml ? 'LandXML (3 次元設計データの XML)' : FMT_NAME[p.fmt], nodes: n, depth, cut };   // 【変更 0.479】LandXML
  }
};
