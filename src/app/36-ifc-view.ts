// =================================================================================================
// 【追加 0.543】IFC の階層と属性の表示 (IfcView。TextView の「階層」)
//
// 左に空間の階層の木 (事業 → 敷地 → 建物 → 階 → 部材)、右に選んだ物の属性・プロパティ・数量・材料・分類を出す。
// 何も選んでいないときの右は、ファイルの概要と種類ごとの件数。中身はすべて textContent で入れる (HTML として読まない)。
// 形状は描かない (35-ifc-read の注釈を参照)。
// =================================================================================================
import { IFC_SEARCH_HITS, IFC_TREE_PAGE } from '../common/limits';
import { IfcModel, IfcRow, ifcTypeJp, ifcTypeName, readIfc, valueText } from './35-ifc-read';

const el = (tag: string, cls?: string, text?: string) => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
};
const LOOSE = -1;   // 「階層に入っていない物」の見出しの番号

export const IfcView = {
  host: null as HTMLElement | null,
  wrap: null as HTMLElement | null,
  tree: null as HTMLElement | null,
  side: null as HTMLElement | null,
  count: null as HTMLElement | null,
  model: null as IfcModel | null,
  rows: new Map<number, HTMLElement>(),
  sel: null as number | null,
  hits: [] as number[],
  hit: -1,
  fontSize: 13,
  seq: 0,
  async show(host: HTMLElement, file: Blob, enc: string, alive: () => boolean, note: (m: string[]) => void) {
    IfcView.dispose();
    const seq = IfcView.seq;
    host.textContent = '';
    host.classList.add('md-map');
    IfcView.host = host;
    const wrap = el('div', 'ifc-wrap');
    wrap.style.fontSize = IfcView.fontSize + 'px';
    wrap.textContent = 'IFC を読んでいます…';
    host.appendChild(wrap);
    IfcView.wrap = wrap;
    let m: IfcModel | null = null;
    try {
      m = await readIfc(file, enc, () => alive() && seq === IfcView.seq, (done, all) => { wrap.textContent = 'IFC を読んでいます… ' + Math.round(done / all * 100) + ' %'; });
    } catch (e) {
      console.warn('IFC の読み取り:', e);
      if (seq === IfcView.seq) { wrap.textContent = ''; wrap.appendChild(el('div', 'ifc-msg', 'IFC を読み取れませんでした (' + ((e as Error).message || e) + ')。「文字」で中身を見られます。')); }
      return;
    }
    if (!m || seq !== IfcView.seq) return;
    IfcView.model = m;
    IfcView.layout();
    const notes = ['形状は描かず、属性と階層だけを表示しています'];
    if (m.over) notes.push('物が多いため、途中までを表示しています');
    if (!m.roots.length) notes.push('IfcProject がありません。階層に入っていない物だけを一覧にしています');
    note(notes);
  },
  layout() {
    const m = IfcView.model, wrap = IfcView.wrap;
    if (!m || !wrap) return;
    wrap.textContent = '';
    const bar = el('div', 'ifc-bar');
    const btn = (t: string, fn: () => void) => { const b = el('button', '', t) as HTMLButtonElement; b.type = 'button'; b.addEventListener('click', fn); bar.appendChild(b); return b; };
    btn('概要', () => IfcView.select(null));
    btn('全部閉じる', () => IfcView.closeAll());
    const find = el('input', 'ifc-find') as HTMLInputElement;
    find.type = 'search';
    find.placeholder = '名前・種類・GlobalId で探す';
    find.setAttribute('aria-label', '名前・種類・GlobalId で探す');
    find.addEventListener('keydown', ev => {
      ev.stopPropagation();   // 左右のキーでファイルが動かないように
      if (ev.key === 'Enter') { IfcView.search(find.value, ev.shiftKey ? -1 : 1); ev.preventDefault(); }
    });
    find.addEventListener('input', () => { IfcView.hits = []; IfcView.hit = -1; if (IfcView.count) IfcView.count.textContent = ''; });
    bar.appendChild(find);
    IfcView.count = el('span', 'ifc-count');
    bar.appendChild(IfcView.count);
    const body = el('div', 'ifc-body');
    const tree = el('div', 'ifc-tree');
    tree.setAttribute('role', 'tree');
    tree.setAttribute('aria-label', 'IFC の階層');
    tree.tabIndex = 0;
    tree.addEventListener('click', IfcView.onClick);
    tree.addEventListener('keydown', IfcView.onKey);
    const side = el('div', 'ifc-side');
    side.tabIndex = 0;
    body.append(tree, side);
    wrap.append(bar, body);
    IfcView.tree = tree;
    IfcView.side = side;
    IfcView.rows = new Map();
    IfcView.fill(tree, [...m.roots, ...(m.loose.length ? [LOOSE] : [])], 0);
    // 階の見えるところまで開く (部材は階ごとに多いので閉じておく)
    const open = (id: number, d: number) => {
      if (d > 4 || !m.kids(id).length) return;
      const ty = m.type(id);
      if (ty === 'IFCBUILDINGSTOREY' || ty === 'IFCSPACE') return;
      IfcView.setOpen(id, true);
      for (const k of m.kids(id).slice(0, 50)) open(k, d + 1);
    };
    for (const r of m.roots) open(r, 0);
    IfcView.select(null);
  },
  // 子の行を箱に入れる (多いときは数百件ずつ)
  fill(box: HTMLElement, ids: number[], from: number) {
    const end = Math.min(ids.length, from + IFC_TREE_PAGE);
    for (let i = from; i < end; i++) box.appendChild(IfcView.row(ids[i]));
    if (end < ids.length) {
      const more = el('button', 'ifc-more', '続きを出す (残り ' + (ids.length - end).toLocaleString() + ' 件)') as HTMLButtonElement;
      more.type = 'button';
      more.addEventListener('click', () => { more.remove(); IfcView.fill(box, ids, end); });
      box.appendChild(more);
    }
  },
  kidsOf(id: number) {
    const m = IfcView.model;
    if (!m) return [];
    return id === LOOSE ? m.loose : m.kids(id);
  },
  row(id: number) {
    const m = IfcView.model as IfcModel;
    const n = el('div', 'ifc-n');
    n.dataset.id = String(id);
    n.setAttribute('role', 'treeitem');
    const h = el('div', 'ifc-h');
    const kids = IfcView.kidsOf(id);
    h.appendChild(el('span', 'ifc-tg', kids.length ? '▸' : ''));
    if (id === LOOSE) {
      h.appendChild(el('span', 'ifc-name', '階層に入っていない物'));
    } else {
      const t = m.type(id);
      h.appendChild(el('span', 'ifc-ty', ifcTypeJp(t) || ifcTypeName(t)));
      h.appendChild(el('span', 'ifc-name', m.label(id)));
    }
    if (kids.length) { h.appendChild(el('span', 'ifc-cnt', String(kids.length))); n.setAttribute('aria-expanded', 'false'); }
    n.appendChild(h);
    IfcView.rows.set(id, n);
    return n;
  },
  setOpen(id: number, open: boolean) {
    const n = IfcView.rows.get(id);
    if (!n || !n.hasAttribute('aria-expanded')) return;
    n.setAttribute('aria-expanded', String(open));
    (n.querySelector(':scope > .ifc-h > .ifc-tg') as HTMLElement).textContent = open ? '▾' : '▸';
    let box = n.querySelector(':scope > .ifc-k') as HTMLElement | null;
    if (open && !box) {
      box = el('div', 'ifc-k');
      box.setAttribute('role', 'group');
      n.appendChild(box);
      IfcView.fill(box, IfcView.kidsOf(id), 0);
    }
    if (box) box.hidden = !open;
  },
  closeAll() {
    for (const [id, n] of IfcView.rows) if (n.getAttribute('aria-expanded') === 'true') IfcView.setOpen(id, false);
  },
  onClick(ev: Event) {
    const t = ev.target as HTMLElement;
    const h = t.closest && t.closest('.ifc-h');
    if (!h) return;
    const n = h.parentElement as HTMLElement;
    const id = Number(n.dataset.id);
    if (t.classList.contains('ifc-tg')) { IfcView.setOpen(id, n.getAttribute('aria-expanded') !== 'true'); return; }
    if (n.hasAttribute('aria-expanded') && (id === LOOSE || IfcView.sel === id)) IfcView.setOpen(id, n.getAttribute('aria-expanded') !== 'true');
    if (id !== LOOSE) IfcView.select(id);
  },
  // 上下で行を移る、左右で開け閉め。ファイルの移動のキーにしない
  onKey(ev: KeyboardEvent) {
    if (!['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(ev.key)) return;
    ev.preventDefault();
    ev.stopPropagation();
    const tree = IfcView.tree;
    if (!tree) return;
    const vis = Array.from(tree.querySelectorAll('.ifc-n')).filter(n => (n as HTMLElement).offsetParent !== null) as HTMLElement[];
    const cur = IfcView.sel === null ? null : IfcView.rows.get(IfcView.sel) || null;
    if (ev.key === 'ArrowLeft' || ev.key === 'ArrowRight') {
      if (cur && IfcView.sel !== null) {
        const open = cur.getAttribute('aria-expanded') === 'true';
        if (ev.key === 'ArrowRight' && !open) IfcView.setOpen(IfcView.sel, true);
        else if (ev.key === 'ArrowLeft' && open) IfcView.setOpen(IfcView.sel, false);
        else if (ev.key === 'ArrowLeft') { const p = IfcView.model?.parent.get(IfcView.sel); if (p !== undefined) IfcView.select(p); }
      }
      return;
    }
    const i = cur ? vis.indexOf(cur) : -1;
    const nx = vis[ev.key === 'ArrowDown' ? i + 1 : Math.max(0, i - 1)];
    if (nx && Number(nx.dataset.id) !== LOOSE) IfcView.select(Number(nx.dataset.id));
  },
  select(id: number | null) {
    const m = IfcView.model, side = IfcView.side;
    if (!m || !side) return;
    if (IfcView.sel !== null) IfcView.rows.get(IfcView.sel)?.classList.remove('ifc-sel');
    IfcView.sel = id;
    side.textContent = '';
    side.scrollTop = 0;
    if (id === null) { IfcView.overview(side); return; }
    const row = IfcView.reveal(id);
    if (row) { row.classList.add('ifc-sel'); (row.querySelector(':scope > .ifc-h') as HTMLElement).scrollIntoView({ block: 'nearest' }); }
    const d = m.detail(id);
    side.appendChild(el('h3', 'ifc-title', d.title));
    const path = el('div', 'ifc-path', m.pathOf(id).map(p => m.label(p)).join(' › '));
    side.appendChild(path);
    side.appendChild(IfcView.table(d.base));
    for (const s of d.sections) {
      side.appendChild(el('h4', 'ifc-sec', s.title));
      side.appendChild(s.rows.length ? IfcView.table(s.rows) : el('div', 'ifc-none', '(項目なし)'));
    }
    if (!d.sections.length) side.appendChild(el('div', 'ifc-none', 'プロパティ・数量・材料・分類は付いていません'));
  },
  // 親を開いて行を作る (閉じた箱の中は、開くまで行が無い)
  reveal(id: number) {
    const m = IfcView.model as IfcModel;
    const path = m.pathOf(id);
    if (!IfcView.rows.has(path[0]) && m.loose.includes(path[0])) IfcView.setOpen(LOOSE, true);
    for (const p of path.slice(0, -1)) IfcView.setOpen(p, true);
    let row = IfcView.rows.get(id);
    // 数百件ごとに切った続きの中にあるときは、そこまで出す
    if (!row) {
      const parent = path.length > 1 ? IfcView.rows.get(path[path.length - 2]) : IfcView.rows.get(LOOSE);
      const box = parent ? parent.querySelector(':scope > .ifc-k') : null;
      for (let more = box && box.querySelector(':scope > .ifc-more') as HTMLElement | null; more && !row; more = box && box.querySelector(':scope > .ifc-more') as HTMLElement | null) {
        more.click();
        row = IfcView.rows.get(id);
      }
    }
    return row || null;
  },
  table(rows: IfcRow[]) {
    const t = el('table', 'ifc-t');
    const body = el('tbody');
    for (const r of rows) {
      const tr = el('tr');
      const th = el('th', '', r.name) as HTMLTableCellElement;
      th.scope = 'row';
      const td = el('td', '', r.value + (r.unit ? ' ' + r.unit : ''));
      if (r.note) td.title = r.note;
      tr.append(th, td);
      body.appendChild(tr);
    }
    t.appendChild(body);
    return t;
  },
  // 右の欄の既定: ファイルの見出しと種類ごとの件数
  overview(side: HTMLElement) {
    const m = IfcView.model as IfcModel;
    side.appendChild(el('h3', 'ifc-title', 'IFC の概要'));
    const n = m.head.name, rows: IfcRow[] = [];
    const add = (name: string, v: unknown) => { const s = valueText(v); if (s) rows.push({ name, value: s }); };
    add('スキーマ (FILE_SCHEMA)', m.head.schema);
    add('ファイル名', n[0]); add('作成日時', n[1]); add('作成者', n[2]); add('組織', n[3]); add('処理系', n[4]); add('作成元', n[5]); add('承認', n[6]);
    add('説明', m.head.desc[0]);
    add('行の数', m.total.toLocaleString());
    const unit = (k: string) => m.unitOf(k);
    const us = [['長さ', 'LENGTHUNIT'], ['面積', 'AREAUNIT'], ['体積', 'VOLUMEUNIT'], ['角度', 'PLANEANGLEUNIT']].filter(u => unit(u[1])).map(u => u[0] + ' ' + unit(u[1])).join('、');
    if (us) rows.push({ name: '単位', value: us });
    side.appendChild(IfcView.table(rows));
    side.appendChild(el('h4', 'ifc-sec', '種類ごとの件数'));
    const list = Array.from(m.counts).sort((a, b) => b[1] - a[1]);
    const t = el('table', 'ifc-t ifc-types');
    const body = el('tbody');
    for (const [ty, c] of list) {
      const tr = el('tr');
      const th = el('th', '', ifcTypeName(ty) + (ifcTypeJp(ty) ? ' (' + ifcTypeJp(ty) + ')' : '')) as HTMLTableCellElement;
      th.scope = 'row';
      const td = el('td', 'ifc-num', c.toLocaleString());
      tr.append(th, td);
      body.appendChild(tr);
    }
    t.appendChild(body);
    side.appendChild(t);
  },
  search(q: string, dir: number) {
    const m = IfcView.model;
    if (!m) return;
    const qs = q.trim().toLowerCase();
    if (!qs) return;
    if (!IfcView.hits.length) {
      const seen = new Set<number>(), hits: number[] = [];
      let over = false;
      const walk = (start: number[]) => {
        const st = start.slice().reverse();
        while (st.length) {
          const id = st.pop() as number;
          if (seen.has(id)) continue;
          seen.add(id);
          if (m.searchText(id).toLowerCase().includes(qs)) {
            if (hits.length >= IFC_SEARCH_HITS) { over = true; return; }
            hits.push(id);
          }
          const k = m.kids(id);
          for (let i = k.length - 1; i >= 0; i--) st.push(k[i]);
        }
      };
      walk([...m.roots, ...m.loose]);
      IfcView.hits = hits;
      IfcView.hit = -1;
      if (over && IfcView.count) IfcView.count.title = '先頭の ' + IFC_SEARCH_HITS + ' 件だけ';
    }
    const n = IfcView.hits.length;
    if (!n) { if (IfcView.count) IfcView.count.textContent = '見つかりません'; return; }
    IfcView.hit = (IfcView.hit + dir + n) % n;
    if (IfcView.count) IfcView.count.textContent = (IfcView.hit + 1) + ' / ' + n;
    IfcView.select(IfcView.hits[IfcView.hit]);
  },
  zoomBy(f: number) {
    const s = Math.round(IfcView.fontSize * f);
    IfcView.fontSize = Math.max(9, Math.min(32, s === IfcView.fontSize ? s + (f > 1 ? 1 : -1) : s));
    if (IfcView.wrap) IfcView.wrap.style.fontSize = IfcView.fontSize + 'px';
  },
  fit() {
    IfcView.fontSize = 13;
    if (IfcView.wrap) IfcView.wrap.style.fontSize = '13px';
  },
  dispose() {
    IfcView.seq++;
    if (IfcView.host) IfcView.host.classList.remove('md-map');
    IfcView.host = null; IfcView.wrap = null; IfcView.tree = null; IfcView.side = null; IfcView.count = null; IfcView.model = null;
    IfcView.rows = new Map(); IfcView.sel = null; IfcView.hits = []; IfcView.hit = -1;
  }
};
