// =================================================================================================
// 【追加 0.543】IFC の階層と属性の表示 (IfcView。TextView の「階層」)
//
// 左に空間の階層の木 (事業 → 敷地 → 建物 → 階 → 部材)、右に選んだ物の属性・プロパティ・数量・材料・分類を出す。
// 何も選んでいないときの右は、ファイルの概要と種類ごとの件数。中身はすべて textContent で入れる (HTML として読まない)。
// 【追加 0.590】真ん中に形状の 3D (formats/ifc/ifc-gl)。木で選んだ物が光り、3D でクリックした物を木で選ぶ。形状の取り出しは formats/ifc/ifc-geom。
// =================================================================================================
import { FormatError, failText } from '../../../common/errors';   // 【追加 0.846】
import { IFC_GEOM_AUTO_BYTES, IFC_GEOM_FILE_BYTES, IFC_SEARCH_HITS, IFC_TREE_PAGE } from '../../../common/limits';
import { IfcModel, type IfcRow, ifcTypeJp, ifcTypeName, readIfc, ifcValueText } from './ifc-read';
import { addReserveElems, type IfcElem, type IfcGeomResult, mainBox } from './ifc-geom';
import { readIfcGeometryOffMain } from './ifc-geom-run';   // 【追加 0.3981】
import { retryWithIfcOpenShell } from './ifc-reserve';
import { IfcGl } from './ifc-gl';
import { Busy } from '../../base/busy';   // 【追加 0.864】
import { imeBusy } from '../../base/prelude';   // 【追加 0.1153】
import { normQuery } from '../../../common/fulltext';   // 【追加 0.1321】
import { GlNote } from '../../shell/gl-note';   // 【追加 0.1017】WebGL2 が使えない・止まったときの知らせ
import { htmlEl } from '../../../common/html';   // 【変更 0.1674】要素を作る小道具は common/html の htmlEl に 1 つ (0.1673 まではこのファイルに写しがあった)
import { mbText } from '../../../common/size-text';   // 【追加 0.1991】
import { yieldToMain } from '../../../common/yield-main';   // 【追加 0.3981】

const LOOSE = -1;   // 「階層に入っていない物」の見出しの番号

/**
 * 【追加 0.2281】階層の木の行 id を開く・閉じる (IfcView と StepView が分け合う。0.2261 までは同じ 13 行が両方に写してあった。48 回目のレビュー RF2)。
 * 子の箱 (.ifc-k) は初めて開いたときに作り、fillKids で中身を入れる。子の無い行 (aria-expanded の無いもの) は何もしない
 */
export function treeSetOpen(rows: Map<number, HTMLElement>, id: number, open: boolean, fillKids: (box: HTMLElement) => void) {
  const n = rows.get(id);
  if (!n || !n.hasAttribute('aria-expanded')) return;
  n.setAttribute('aria-expanded', String(open));
  (n.querySelector(':scope > .ifc-h > .ifc-tg') as HTMLElement).textContent = open ? '▾' : '▸';
  let box = n.querySelector(':scope > .ifc-k') as HTMLElement | null;
  if (open && !box) {
    box = htmlEl('div', 'ifc-k');
    box.setAttribute('role', 'group');
    n.appendChild(box);
    fillKids(box);
  }
  if (box) box.hidden = !open;
}
/**
 * 【追加 0.10811】木の行の目の印 (● 出している・○ 隠した・◐ 一部を隠した)。形の無い行は空。IfcView と StepView が使う。
 * total はその行の配下の形のある物の数、hidden はそのうち隠した数
 */
export function setEye(row: HTMLElement | undefined, total: number, hidden: number) {
  const e = row?.querySelector(':scope > .ifc-h > .ifc-eye') as HTMLElement | null | undefined;
  if (e) eyeState(e, total, hidden);
}
/** 【追加 0.10811】目の印の欄そのものに状態を書く */
export function eyeState(e: HTMLElement, total: number, hidden: number) {
  const t = total ? (hidden === 0 ? '●' : hidden >= total ? '○' : '◐') : '';
  if (e.textContent === t) return;
  e.textContent = t;
  e.title = !total ? '' : hidden === 0 ? '表示中 (押すと隠す)' : hidden >= total ? '隠しています (押すと出す)' : '一部を隠しています (押すと全部出す)';
  if (total) e.setAttribute('aria-label', e.title); else e.removeAttribute('aria-label');
  e.classList.toggle('ifc-eye-off', !!total && hidden > 0);
}
/** 【追加 0.10811】目の印の欄 (押すと隠す・出す。行を選ばない) */
export function eyeSpan(): HTMLElement {
  const e = htmlEl('span', 'ifc-eye');
  e.setAttribute('role', 'button');
  return e;
}
/** 【追加 0.10811】目の印を押したとき: 配下が全部出ていれば隠し、1 つでも隠れていれば全部出す */
export function toggleHidden(gl: IfcGl, ords: number[]) {
  if (!ords.length) return;
  gl.setHidden(ords, ords.every(o => !gl.isHidden(o)));
}
/** 【追加 0.5141】大きな 3D のファイルの「形状を読む」ボタンを、知らせの文 (info) のすぐ下に置く (IFC・STEP・3D メッシュで使う)。
 *  0.5121 までは文の上から 2.2em の決まった位置に置いたので、欄が狭く文が 2 行以上に折り返すと、2 行目の上にボタンが重なって文が読めなかった
 *  (100 MB の STL で「読むのに時間 [形状を読む] ます」)。文の高さが変わる (欄の幅を変える) たびに置き直す。押したらボタンを外して onLoad */
export function addGeomLoadButton(info: HTMLElement, onLoad: () => void): HTMLButtonElement {
  const b = htmlEl('button', 'ifc-gl-load', '形状を読む') as HTMLButtonElement;
  b.type = 'button';
  const place = () => { if (b.isConnected) b.style.top = (info.offsetTop + info.offsetHeight + 4) + 'px'; };   // ボタンを知らせの文のすぐ下に置く
  const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(() => { if (!b.isConnected) { ro?.disconnect(); return; } place(); }) : null;
  b.addEventListener('click', () => { ro?.disconnect(); b.remove(); onLoad(); });
  (info.parentElement as HTMLElement).appendChild(b);
  place();
  ro?.observe(info);
  return b;
}
/** 【追加 0.2281】属性の表 (名前・値 + 単位。注があれば値の title に)。IfcView と StepView が分け合う (48 回目のレビュー RF2) */
export function propTable(rows: IfcRow[]): HTMLTableElement {
  const t = htmlEl('table', 'ifc-t');
  const body = htmlEl('tbody');
  for (const r of rows) {
    const tr = htmlEl('tr');
    const th = htmlEl('th', '', r.name) as HTMLTableCellElement;
    th.scope = 'row';
    const td = htmlEl('td', '', r.value + (r.unit ? ' ' + r.unit : ''));
    if (r.note) td.title = r.note;
    tr.append(th, td);
    body.appendChild(tr);
  }
  t.appendChild(body);
  return t;
}
export const IfcView = {
  host: null as HTMLElement | null,
  wrap: null as HTMLElement | null,
  tree: null as HTMLElement | null,
  side: null as HTMLElement | null,
  count: null as HTMLElement | null,
  model: null as IfcModel | null,
  rows: new Map<number, HTMLElement>(),
  visCount: new Map<number, [number, number]>(),   // 【追加 0.10811】行 → [配下の形のある物の数, 隠した数]
  sel: null as number | null,
  hits: [] as number[],
  hit: -1,
  fontSize: 13,
  seq: 0,
  // 【追加 0.590】形状
  gl: null as IfcGl | null,
  glInfo: null as HTMLElement | null,
  elems: [] as IfcElem[],            // 通し番号 → 物
  ordOf: new Map<number, number>(),  // STEP の番号 → 通し番号
  noShape: new Set<number>(),        // 取り出しを試して形が無かった物
  file: null as Blob | null,
  note: null as ((m: string[]) => void) | null,
  // IFC を読んで木と表を出す。形状は後で別に読む
  async show(host: HTMLElement, file: Blob, enc: string, alive: () => boolean, note: (m: string[]) => void) {
    IfcView.dispose();
    const seq = IfcView.seq;
    host.textContent = '';
    host.classList.add('md-map');
    IfcView.host = host;
    const wrap = htmlEl('div', 'ifc-wrap');
    wrap.style.fontSize = IfcView.fontSize + 'px';
    wrap.textContent = 'IFC を読んでいます…';
    host.appendChild(wrap);
    IfcView.wrap = wrap;
    let m: IfcModel | null = null;
    try {
      m = await readIfc(file, enc, () => alive() && seq === IfcView.seq, frac => { wrap.textContent = 'IFC を読んでいます… ' + Math.round(frac * 100) + ' %'; });
    } catch (e) {
      console.warn('IFC の読み取り:', e);
      if (seq === IfcView.seq) { wrap.textContent = ''; wrap.appendChild(htmlEl('div', 'ifc-msg', failText('この IFC', e) + '「文字」で中身を見られます。')); }
      return;
    }
    if (!m || seq !== IfcView.seq) return;
    // 【追加 0.8431】記述 (#番号=…) が 1 つも無いもの (IFC でない・壊れた・頭だけ) は、空の概要でなく理由を出す。0.8421 までは「形状を持つ物がありません」
    //   「行の数 0」の概要が出て、ファイルが壊れているのか中身の無いモデルなのか分からなかった
    if (!m.total) { wrap.textContent = ''; wrap.appendChild(htmlEl('div', 'ifc-msg', failText('この IFC', new FormatError('IFC の記述 (#番号=…) が 1 つもありません')) + '「文字」で中身を見られます。')); return; }
    IfcView.model = m;
    IfcView.file = file;
    IfcView.note = note;
    IfcView.layout();
    const notes: string[] = [];
    if (m.over) notes.push('物が多いため、途中までを表示しています');
    if (!m.roots.length) notes.push('IfcProject がありません。階層に入っていない物だけを一覧にしています');
    if (notes.length) note(notes);
    void IfcView.startGeom();
  },
  // 帯 (探す・開く・閉じる)・木・属性の欄を並べる
  layout() {
    const m = IfcView.model, wrap = IfcView.wrap;
    if (!m || !wrap) return;
    wrap.textContent = '';
    const bar = htmlEl('div', 'ifc-bar');
    const btn = (t: string, fn: () => void) => { const b = htmlEl('button', '', t) as HTMLButtonElement; b.type = 'button'; b.addEventListener('click', fn); bar.appendChild(b); return b; };   // 道具のボタンを 1 つ作って並べる
    btn('概要', () => IfcView.select(null));
    btn('全部閉じる', () => IfcView.closeAll());
    btn('全体を見る', () => { if (IfcView.gl) { IfcView.gl.touched = false; IfcView.gl.refit(); } });
    btn('選んだ物へ寄る', () => IfcView.focusSel());
    const find = htmlEl('input', 'ifc-find') as HTMLInputElement;
    find.type = 'search';
    find.placeholder = '名前・種類・GlobalId で探す';
    find.setAttribute('aria-label', '名前・種類・GlobalId で探す');
    find.addEventListener('keydown', ev => {
      ev.stopPropagation();   // 左右のキーでファイルが動かないように
      if (ev.key === 'Enter' && !imeBusy(ev)) { IfcView.search(find.value, ev.shiftKey ? -1 : 1); ev.preventDefault(); }
    });
    find.addEventListener('input', () => { IfcView.hits = []; IfcView.hit = -1; if (IfcView.count) IfcView.count.textContent = ''; });
    bar.appendChild(find);
    IfcView.count = htmlEl('span', 'ifc-count');
    bar.appendChild(IfcView.count);
    const body = htmlEl('div', 'ifc-body');
    const tree = htmlEl('div', 'ifc-tree');
    tree.setAttribute('role', 'tree');
    tree.setAttribute('aria-label', 'IFC の階層');
    tree.tabIndex = 0;
    tree.addEventListener('click', IfcView.onClick);
    tree.addEventListener('keydown', IfcView.onKey);
    const side = htmlEl('div', 'ifc-side');
    side.tabIndex = 0;
    const glBox = htmlEl('div', 'ifc-gl');
    IfcView.glInfo = htmlEl('div', 'ifc-gl-info');
    IfcView.glInfo.setAttribute('role', 'status');
    glBox.appendChild(IfcView.glInfo);
    body.append(tree, glBox, side);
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
      const more = htmlEl('button', 'ifc-more', '続きを出す (残り ' + (ids.length - end).toLocaleString('ja-JP') + ' 件)') as HTMLButtonElement;
      more.type = 'button';
      more.addEventListener('click', () => { more.remove(); IfcView.fill(box, ids, end); });
      box.appendChild(more);
    }
  },
  kidsOf(id: number) {   // 部材 id の子の番号
    const m = IfcView.model;
    if (!m) return [];
    return id === LOOSE ? m.loose : m.kids(id);
  },
  // 木の 1 行 (開く印・種類・名前) を作る
  row(id: number) {
    const m = IfcView.model as IfcModel;
    const n = htmlEl('div', 'ifc-n');
    n.dataset.id = String(id);
    n.setAttribute('role', 'treeitem');
    const h = htmlEl('div', 'ifc-h');
    const kids = IfcView.kidsOf(id);
    h.appendChild(htmlEl('span', 'ifc-tg', kids.length ? '▸' : ''));
    h.appendChild(eyeSpan());   // 【追加 0.10811】
    if (id === LOOSE) {
      h.appendChild(htmlEl('span', 'ifc-name', '階層に入っていない物'));
    } else {
      const t = m.type(id);
      h.appendChild(htmlEl('span', 'ifc-ty', ifcTypeJp(t) || ifcTypeName(t)));
      h.appendChild(htmlEl('span', 'ifc-name', m.label(id)));
    }
    if (kids.length) { h.appendChild(htmlEl('span', 'ifc-cnt', String(kids.length))); n.setAttribute('aria-expanded', 'false'); }
    n.appendChild(h);
    IfcView.rows.set(id, n);
    const c = IfcView.visCount.get(id);   // 【追加 0.10811】
    if (c) setEye(n, c[0], c[1]);
    return n;
  },
  setOpen(id: number, open: boolean) {   // 部材の行を開く・閉じる
    treeSetOpen(IfcView.rows, id, open, box => IfcView.fill(box, IfcView.kidsOf(id), 0));
  },
  /**
   * 【追加 0.10811】行ごとの「配下の形のある物の数・隠した数」を数え直して、出ている行の目の印を直す。
   * 木を 1 回だけ下から上へなめる (行ごとに配下をなめると、大きなモデルで行の数 × 物の数になる)
   */
  refreshEyes() {
    const m = IfcView.model, gl = IfcView.gl;
    if (!m) return;
    const cnt = new Map<number, [number, number]>();
    if (gl) {
      const own = (id: number): [number, number] => { const o = IfcView.ordOf.get(id); return o === undefined ? [0, 0] : [1, gl.isHidden(o) ? 1 : 0]; };   // その物に形があるか・隠しているかを数にする
      const seen = new Set<number>();
      // 子を全部数え終えてから親を足す (積み木の順)。同じ物が 2 か所に出るときは、先に出た所だけで数える
      const tops = [...m.roots, ...m.loose];
      const st: [number, boolean][] = tops.toReversed().map(id => [id, false]);
      while (st.length) {
        const [id, done] = st.pop() as [number, boolean];
        if (done) {
          const c = own(id);
          for (const k of m.kids(id)) { const x = cnt.get(k); if (x) { c[0] += x[0]; c[1] += x[1]; } }
          cnt.set(id, c);
          continue;
        }
        if (seen.has(id)) continue;
        seen.add(id);
        st.push([id, true]);
        const k = m.kids(id);
        for (let i = k.length - 1; i >= 0; i--) if (!seen.has(k[i])) st.push([k[i], false]);
      }
      const lo: [number, number] = [0, 0];
      for (const id of m.loose) { const x = cnt.get(id); if (x) { lo[0] += x[0]; lo[1] += x[1]; } }
      cnt.set(LOOSE, lo);
    }
    IfcView.visCount = cnt;
    for (const [id, row] of IfcView.rows) { const c = cnt.get(id) || [0, 0]; setEye(row, c[0], c[1]); }
    IfcView.syncTypeEyes();
  },
  /** 【追加 0.10811】種類 (IFCWALL など) の形のある物の通し番号 */
  ordsOfType(ty: string) {
    const m = IfcView.model, out: number[] = [];
    if (!m) return out;
    for (const e of IfcView.elems) if (e && m.type(e.id) === ty) out.push(e.ord);
    return out;
  },
  /** 【追加 0.10811】概要の種類ごとの件数の表の目の印を直す */
  syncTypeEyes() {
    const side = IfcView.side, gl = IfcView.gl;
    if (!side) return;
    const m = IfcView.model, c = new Map<string, [number, number]>();
    if (gl && m) for (const e of IfcView.elems) {   // 種類ごとの数を 1 回なめて数える
      if (!e) continue;
      const ty = m.type(e.id), x = c.get(ty) || [0, 0];
      x[0]++; if (gl.isHidden(e.ord)) x[1]++;
      c.set(ty, x);
    }
    for (const tr of Array.from(side.querySelectorAll('tr[data-ty]')) as HTMLElement[]) {
      const e = tr.querySelector('.ifc-eye') as HTMLElement | null;
      const x = c.get(tr.dataset.ty as string) || [0, 0];
      if (e) eyeState(e, x[0], x[1]);
    }
  },
  closeAll() {   // 開いた行をすべて閉じる
    for (const [id, n] of IfcView.rows) if (n.getAttribute('aria-expanded') === 'true') IfcView.setOpen(id, false);
  },
  onClick(ev: Event) {   // 木の行を押したとき
    const t = ev.target as HTMLElement;
    const h = t.closest && t.closest('.ifc-h');
    if (!h) return;
    const n = h.parentElement as HTMLElement;
    const id = Number(n.dataset.id);
    if (t.classList.contains('ifc-tg')) { IfcView.setOpen(id, n.getAttribute('aria-expanded') !== 'true'); return; }
    if (t.classList.contains('ifc-eye')) {   // 【追加 0.10811】目の印は隠す・出すだけ (行を選ばない)
      if (IfcView.gl && t.textContent) toggleHidden(IfcView.gl, id === LOOSE ? (IfcView.model as IfcModel).loose.flatMap(k => IfcView.ordsUnder(k)) : IfcView.ordsUnder(id));
      return;
    }
    if (n.hasAttribute('aria-expanded') && (id === LOOSE || IfcView.sel === id)) IfcView.setOpen(id, n.getAttribute('aria-expanded') !== 'true');
    if (id !== LOOSE) IfcView.select(id);
  },
  // 上下で行を移る、左右で開け閉め。ファイルの移動のキーにしない
  onKey(ev: KeyboardEvent) {
    // 【変更 0.769】Home・End も階層の中で扱う (先頭・末尾の行へ)。0.766 までは全体のキー操作に届き、Home で IFC の表示を閉じて
    // 一番上のフォルダへ戻った (0.680 のレビューの IFC 階層の Home 操作)
    if (!['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(ev.key)) return;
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
    // 【修正 0.769】「階層の外」の見出しの行 (選べない) は飛ばして、その中の物へ移る。閉じていれば開く。0.766 までは見出しで止まり、
    // 階層の外の物へ矢印で行けなかった (0.680 のレビューの IFC 階層外要素のキーボード操作)
    const isLoose = (n: HTMLElement | undefined) => !!n && Number(n.dataset.id) === LOOSE;
    const step = ev.key === 'ArrowDown' || ev.key === 'Home' ? 1 : -1;
    const i = ev.key === 'Home' ? -1 : ev.key === 'End' ? vis.length : (cur ? vis.indexOf(cur) : -1);
    let j = i + step;
    while (isLoose(vis[j])) {
      const lo = vis[j];
      if (step > 0 && lo.getAttribute('aria-expanded') === 'false') {
        IfcView.setOpen(LOOSE, true);
        const again = Array.from(tree.querySelectorAll('.ifc-n')).filter(n => (n as HTMLElement).offsetParent !== null) as HTMLElement[];
        vis.splice(0, vis.length, ...again);
        j = vis.indexOf(lo);
      }
      j += step;
    }
    if (ev.key === 'ArrowUp' && j < 0 && cur) return;   // 先頭より上は動かない
    const nx = vis[j];
    if (nx) IfcView.select(Number(nx.dataset.id));
  },
  // 木で選んだ物の属性 (プロパティ・数量・型) を欄に出し、3D でも色を付ける
  select(id: number | null) {
    const m = IfcView.model, side = IfcView.side;
    if (!m || !side) return;
    if (IfcView.sel !== null) {
      const old = IfcView.rows.get(IfcView.sel);
      if (old) { old.classList.remove('ifc-sel'); old.setAttribute('aria-selected', 'false'); }
    }
    IfcView.sel = id;
    side.textContent = '';
    side.scrollTop = 0;
    IfcView.lightUp(id);
    if (id === null) { IfcView.overview(side); return; }
    const row = IfcView.reveal(id);
    // 【修正 0.769】選んだ行を支援技術にも伝える (aria-selected と、階層の aria-activedescendant)。0.766 までは見た目の色だけだった
    // (0.680 のレビューの IFC 階層の選択状態)
    if (row) {
      row.classList.add('ifc-sel');
      row.setAttribute('aria-selected', 'true');
      if (!row.id) row.id = 'ifc-row-' + id;
      IfcView.tree?.setAttribute('aria-activedescendant', row.id);
      (row.querySelector(':scope > .ifc-h') as HTMLElement).scrollIntoView({ block: 'nearest' });
    }
    const d = m.detail(id);
    side.appendChild(htmlEl('h3', 'ifc-title', d.title));
    const path = htmlEl('div', 'ifc-path', m.pathOf(id).map(p => m.label(p)).join(' › '));
    side.appendChild(path);
    side.appendChild(IfcView.table(d.base));
    for (const s of d.sections) {
      side.appendChild(htmlEl('h4', 'ifc-sec', s.title));
      side.appendChild(s.rows.length ? IfcView.table(s.rows) : htmlEl('div', 'ifc-none', '(項目なし)'));
    }
    if (!d.sections.length) side.appendChild(htmlEl('div', 'ifc-none', 'プロパティ・数量・材料・分類は付いていません'));
    if (IfcView.noShape.has(id)) side.appendChild(htmlEl('div', 'ifc-none', 'この物の形状は web-ifc で面にできませんでした (線だけの形状など)。3D には出ていません'));
  },
  // 【追加 0.590】選んだ物と、その配下で形のある物の通し番号
  ordsUnder(id: number) {
    const m = IfcView.model, out: number[] = [];
    if (!m) return out;
    const seen = new Set<number>(), st = [id];
    while (st.length) {
      const k = st.pop() as number;
      if (seen.has(k)) continue;
      seen.add(k);
      const o = IfcView.ordOf.get(k);
      if (o !== undefined) out.push(o);
      for (const c of m.kids(k)) st.push(c);
    }
    return out;
  },
  lightUp(id: number | null) {   // 3D で部材 id (の下の形) を光らせる
    if (IfcView.gl) IfcView.gl.setSelected(id === null ? [] : IfcView.ordsUnder(id));
  },
  /** 【追加 0.10815】階 (IfcBuildingStorey) ごとの床の高さ (3D の座標)。床は、階の物の下端で一番多い高さ (壁・柱は床から立つ)。
   *  Elevation の値は使わない (読み込みで原点を寄せるので 3D の座標と合わない)。次の階の床まで (一番上の階は物の上端まで) を階の高さにする */
  storeyLevels(): { name: string; z0: number; z1: number }[] {
    const m = IfcView.model;
    if (!m) return [];
    const ids: number[] = [], st = [...m.roots], seen = new Set<number>();
    while (st.length) {
      const id = st.pop() as number;
      if (seen.has(id)) continue;
      seen.add(id);
      if (m.type(id) === 'IFCBUILDINGSTOREY') { ids.push(id); continue; }   // 階の中の階は見ない
      for (const k of m.kids(id)) st.push(k);
    }
    const out: { name: string; z0: number; z1: number; top: number }[] = [];
    for (const id of ids) {
      const boxes = IfcView.ordsUnder(id).map(o => IfcView.elems[o]?.box).filter(b => !!b) as number[][];
      if (!boxes.length) continue;
      let lo = Infinity, hi = -Infinity;
      for (const b of boxes) { lo = Math.min(lo, b[2]); hi = Math.max(hi, b[5]); }
      const q = Math.max(1e-6, (hi - lo) * 1e-3), cnt = new Map<number, number>();
      for (const b of boxes) { const k = Math.round(b[2] / q); cnt.set(k, (cnt.get(k) ?? 0) + 1); }
      let best = 0, bk = 0;
      for (const [k, c] of cnt) if (c > best || c === best && k < bk) { best = c; bk = k; }
      out.push({ name: m.label(id), z0: bk * q, z1: hi, top: hi });
    }
    out.sort((a, b) => a.z0 - b.z0);
    for (let i = 0; i + 1 < out.length; i++) if (out[i + 1].z0 > out[i].z0) out[i].z1 = out[i + 1].z0;
    return out.map(x => ({ name: x.name, z0: x.z0, z1: x.z1 }));
  },
  /** 【追加 0.10812】選んだ物 (配下の形のある物) の範囲。無ければ null (0.10811 までは focusSel の中) */
  selBox(): number[] | null {
    if (IfcView.sel === null) return null;
    const ords = IfcView.ordsUnder(IfcView.sel);
    const b = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
    for (const o of ords) {
      const x = IfcView.elems[o]?.box;
      if (!x) continue;
      for (let i = 0; i < 3; i++) { b[i] = Math.min(b[i], x[i]); b[i + 3] = Math.max(b[i + 3], x[i + 3]); }
    }
    return b[3] >= b[0] ? b : null;
  },
  focusSel() {   // 選んだ部材へ寄る
    const gl = IfcView.gl, b = IfcView.selBox();
    if (!gl || !b) return;
    gl.focus(b);
    gl.touched = true;
  },
  // 【追加 0.590】形状を読み始める。大きなファイルはボタンを押してから (wasm の中の解析は途中で手を離せない)
  // 【変更 0.3981】形を取り出す相手 (products) を拾う前に画面へ手を離す (59 回目のレビュー、速さ)。0.3961 までは木を作るのと同じ 1 回の処理で
  //   拾ったので、50 MB の IFC でその処理が 0.45 秒続いた (拾うだけで 0.18 秒)
  async startGeom() {
    const seq = IfcView.seq;
    await yieldToMain();
    const m = IfcView.model, file = IfcView.file, info = IfcView.glInfo;
    if (!m || !file || !info || seq !== IfcView.seq) return;
    const ids = m.products();
    if (!ids.length) { info.textContent = '形状を持つ物がありません'; return; }
    if (file.size > IFC_GEOM_FILE_BYTES) { info.textContent = 'ファイルが大きすぎるので形状は読みません (' + mbText(IFC_GEOM_FILE_BYTES) + ' まで)。階層と属性は見られます'; return; }
    if (file.size <= IFC_GEOM_AUTO_BYTES) { void IfcView.loadGeom(ids); return; }
    // 【変更 0.3981】形状は Worker で読むので、画面は止まらない。0.3961 までは「読んでいる間、画面が止まることがあります」
    info.textContent = '大きなファイル (' + mbText(file.size) + ') なので、形状はまだ読んでいません。読むとメモリーを多く使い、時間がかかります';
    addGeomLoadButton(info, () => void IfcView.loadGeom(ids));
  },
  // 形状を Worker で三角形にして 3D に出す (少しずつ届いたものから足す)
  async loadGeom(ids: number[]) {
    const m = IfcView.model, file = IfcView.file, info = IfcView.glInfo;
    if (!m || !file || !info) return;
    const box = info.parentElement as HTMLElement;
    const gl = new IfcGl(box, info);
    if (!gl.ready) {
      info.textContent = GlNote.unavailable('形状', gl.err) + ' 階層と属性は見られます。';   // 【変更 0.1017】
      gl.dispose();
      return;
    }
    IfcView.gl = gl;
    const seq = IfcView.seq, alive = () => seq === IfcView.seq;
    gl.onPick = ord => { const e = IfcView.elems[ord]; IfcView.select(e ? e.id : null); };
    gl.onVis = () => IfcView.refreshEyes();   // 【追加 0.10811】
    gl.selBox = () => IfcView.selBox();   // 【追加 0.10812】箱で切るときの「選んだ物の範囲」
    info.textContent = '';
    // 【変更 0.864】待ちの表示を共通の型 (Busy) にした。割合は取り出した数から出す
    const busy = Busy.show(box, '形状の部品を用意しています');
    await new Promise(r => setTimeout(r, 30));   // 木を先に見せる
    if (!alive()) return;
    let res: IfcGeomResult | null = null;
    let lastFit = 0;
    try {
      // 【変更 0.3981】Worker で取り出す (ファイルは File のまま渡す)。0.3961 までは本体で回し、画面が止まった
      res = await readIfcGeometryOffMain(file, ids, m.counts.has('IFCALIGNMENT'), {
        alive,
        batch: b => gl.addBatch(b),
        element: e => {
          IfcView.elems[e.ord] = e;
          IfcView.ordOf.set(e.id, e.ord);
          gl.reserve(e.ord + 1);
          gl.grow(e.box[0], e.box[1], e.box[2], e.box[3], e.box[4], e.box[5]);
        },
        progress: (done, total) => {
          busy.set(total ? done / total : null, done ? done.toLocaleString('ja-JP') + ' / ' + total.toLocaleString('ja-JP') : '(解析しています)');
          const now = performance.now();
          if (now - lastFit > 500) { lastFit = now; gl.refit(); }
        },
      });
    } catch (e) {
      console.warn('IFC の形状:', e);
      busy.done();
      if (alive()) info.textContent = failText('形状', e) + '階層と属性は見られます';
      return;
    }
    busy.done();
    if (!res || !alive()) return;
    for (const d of res.lines) gl.addLine(d);
    gl.refit();
    IfcView.refreshEyes();   // 【追加 0.10811】形のある行に目の印を出す
    gl.setStoreys(IfcView.storeyLevels());   // 【追加 0.10815】断面「階」
    const main = gl.touched ? null : mainBox(IfcView.elems);
    if (main) gl.focus(main);
    if (IfcView.sel !== null) IfcView.lightUp(IfcView.sel);
    for (const id of res.empty) IfcView.noShape.add(id);
    const r = res;
    // 表示の下の数の知らせ (物・三角形・線形の数と、extra の知らせ)
    const infoText = (extra: string) => r.elems.toLocaleString('ja-JP') + ' 物 ・ ' + r.tris.toLocaleString('ja-JP') + ' 三角形' + (r.lines.length ? ' ・ 線形 ' + r.lines.length + ' 本 (橙)' : '') + (main ? ' ・ 離れた小さな物は最初の視野から外しました (「全体を見る」で全部)' : '') + extra + ' ・ ドラッグで回す、Shift+ドラッグで動かす、ホイールで拡大縮小、クリックで選ぶ';
    info.textContent = infoText('');
    // 【追加 0.1128】web-ifc で形が取れなかった物を IfcOpenShell で取り直す (Worker。画面は止まらない)。知らせは取り直した後に出す
    const retry = res.stopped || !res.coord ? [] : [...IfcView.shapeless(res), ...res.failed];
    if (retry.length) {
      info.textContent = infoText(' ・ 形の取れなかった ' + retry.length.toLocaleString('ja-JP') + ' 件を IfcOpenShell で取り直しています…');
      const got = new Set<number>();
      try {
        const bytes = new Uint8Array(await file.arrayBuffer());   // 【変更 0.3981】取り直すときだけ読む
        if (!alive()) return;
        const rr = await retryWithIfcOpenShell(bytes, retry, res.coord as number[], alive, e => {
          const add = addReserveElems([e], r.elems, {
            alive, batch: b => gl.addBatch(b), progress: () => {},
            element: x => { IfcView.elems[x.ord] = x; IfcView.ordOf.set(x.id, x.ord); gl.reserve(x.ord + 1); gl.grow(x.box[0], x.box[1], x.box[2], x.box[3], x.box[4], x.box[5]); },
          });
          if (!add.elems) return;
          r.elems += add.elems; r.tris += add.tris;
          got.add(e.id); IfcView.noShape.delete(e.id);
          IfcView.refreshEyes();   // 【追加 0.10811】
          if (IfcView.sel === e.id) IfcView.lightUp(e.id);
        });
        if (!rr || !alive()) return;
      } catch (e) {
        console.warn('IFC の形の取り直し (IfcOpenShell):', e);
      }
      if (!alive()) return;
      r.empty = r.empty.filter(id => !got.has(id));
      r.failed = r.failed.filter(id => !got.has(id));
      r.ios = got.size;
      info.textContent = infoText('');
    }
    const notes = IfcView.geomNotes(res);
    if (notes.length && IfcView.note) IfcView.note(notes);
  },
  /** 【追加 0.1128】面にできなかった物のうち、線で描いた線形を除いたもの */
  shapeless(res: IfcGeomResult) {
    const m = IfcView.model as IfcModel;
    return res.lines.length ? res.empty.filter(id => !/^IFCALIGNMENT/.test(m.type(id))) : res.empty;
  },
  // 【追加 0.590】描けなかったものを帯で知らせる
  geomNotes(res: IfcGeomResult) {
    const m = IfcView.model as IfcModel, out: string[] = [];
    const byType = (ids: number[]) => {   // 種類ごとの数を、多い順に 6 つまで並べる
      const c = new Map<string, number>();
      for (const id of ids) { const t = ifcTypeName(m.type(id)); c.set(t, (c.get(t) || 0) + 1); }
      return Array.from(c).sort((a, b) => b[1] - a[1]).slice(0, 6).map(x => x[0] + ' ' + x[1].toLocaleString('ja-JP')).join('、') + (c.size > 6 ? ' ほか' : '');
    };
    // 線形は線で描いたので、面にならなくても知らせない
    const empty = IfcView.shapeless(res);
    if (empty.length) out.push('形状を面にできなかった物が ' + empty.length.toLocaleString('ja-JP') + ' 件あります: ' + byType(empty) + ' (線だけの形状や、web-ifc が扱わない形状)');
    if (res.ios) out.push('web-ifc で形が取れなかった物のうち ' + res.ios.toLocaleString('ja-JP') + ' 件は、予備の IfcOpenShell で取り直して描いています');
    if (res.failed.length) out.push('形状の取り出しに失敗した物が ' + res.failed.length.toLocaleString('ja-JP') + ' 件あります: ' + byType(res.failed));
    if (res.stopped) out.push('web-ifc が途中で止まったため、形状は途中までです (' + res.stopped + ')');
    if (res.rest > 0) out.push('形状が多いため、' + res.rest.toLocaleString('ja-JP') + ' 件は読んでいません');
    if (m.over) out.push('行が多く、形状を試したのは途中までの物だけです');
    if (m.counts.has('IFCRELVOIDSELEMENT')) out.push('開口の切り抜きは web-ifc の計算の結果です。計算できない形では切り抜かれずに出ることがあり、それは見分けられません');
    // 【追加 0.1112】予備の形の計算部品で作り直した引き算
    if (res.reserve?.kept) out.push('開口などの引き算 ' + res.reserve.kept.toLocaleString('ja-JP') + ' 件は、web-ifc の計算では面が抜けたので、予備の計算 (geokernel) の結果で描いています');
    if (m.counts.has('IFCSEGMENTEDREFERENCECURVE')) out.push('IfcSegmentedReferenceCurve (カントを含む線) は web-ifc が扱えないので、それに沿う形状は描けず、線形にカントは入りません');
    if (m.counts.has('IFCIMAGETEXTURE') || m.counts.has('IFCPIXELTEXTURE') || m.counts.has('IFCBLOBTEXTURE')) out.push('テクスチャは貼らず、色だけで描いています');
    return out;
  },
  // 親を開いて行を作る (閉じた箱の中は、開くまで行が無い)
  reveal(id: number) {
    const m = IfcView.model as IfcModel;
    const path = m.pathOf(id);
    // 【変更 0.826】上から 1 段ずつ、親を開き、その段の行がまだ無ければ「続きを出す」を押して出してから下る。0.825 までは、いちばん下の親の
    // 続きしか出さなかったので、途中の親が続きの後ろ (同じ親の子が IFC_TREE_PAGE を超えた後ろ) にあると、木が開かず選んだ行も出なかった
    // (部品を持つ組立てが数千ある階、階層に入っていない物が多い IFC など)
    const chain = !m.roots.includes(path[0]) && m.loose.includes(path[0]) ? [LOOSE, ...path] : path;
    for (let k = 0; k < chain.length; k++) {
      if (k > 0) IfcView.setOpen(chain[k - 1], true);
      if (IfcView.rows.has(chain[k])) continue;
      const box = k === 0 ? IfcView.tree : IfcView.rows.get(chain[k - 1])?.querySelector(':scope > .ifc-k') as HTMLElement | null | undefined;
      if (!box) break;
      for (let more = box.querySelector(':scope > .ifc-more') as HTMLElement | null; more && !IfcView.rows.has(chain[k]); more = box.querySelector(':scope > .ifc-more') as HTMLElement | null) more.click();
      if (!IfcView.rows.has(chain[k])) break;
    }
    return IfcView.rows.get(id) || null;
  },
  table(rows: IfcRow[]) { return propTable(rows); },
  // 右の欄の既定: ファイルの見出しと種類ごとの件数
  overview(side: HTMLElement) {
    const m = IfcView.model as IfcModel;
    side.appendChild(htmlEl('h3', 'ifc-title', 'IFC の概要'));
    const n = m.head.name, rows: IfcRow[] = [];
    const add = (name: string, v: unknown) => { const s = ifcValueText(v); if (s) rows.push({ name, value: s }); };   // 属性の行を足す
    add('スキーマ (FILE_SCHEMA)', m.head.schema);
    add('ファイル名', n[0]); add('作成日時', n[1]); add('作成者', n[2]); add('組織', n[3]); add('処理系', n[4]); add('作成元', n[5]); add('承認', n[6]);
    add('説明', m.head.desc[0]);
    add('行の数', m.total.toLocaleString('ja-JP'));
    const unit = (k: string) => m.unitOf(k);   // その種類の単位の記号 (無ければ空)
    const us = [['長さ', 'LENGTHUNIT'], ['面積', 'AREAUNIT'], ['体積', 'VOLUMEUNIT'], ['角度', 'PLANEANGLEUNIT']].filter(u => unit(u[1])).map(u => u[0] + ' ' + unit(u[1])).join('、');
    if (us) rows.push({ name: '単位', value: us });
    side.appendChild(IfcView.table(rows));
    side.appendChild(htmlEl('h4', 'ifc-sec', '種類ごとの件数'));
    // 【変更 0.825】件数の多い 200 種類までを出し、残りは 1 行にまとめる。0.824 までは種類名の数だけ行を作り、種類名がすべて違う細工で
    // 数十万行の表になって固まった
    const all = Array.from(m.counts).sort((a, b) => b[1] - a[1]);
    const list = all.slice(0, 200);
    const t = htmlEl('table', 'ifc-t ifc-types');
    const body = htmlEl('tbody');
    if (all.length > list.length) {
      let rest = 0;
      for (let i = list.length; i < all.length; i++) rest += all[i][1];
      list.push(['ほか ' + (all.length - list.length).toLocaleString('ja-JP') + ' 種類', rest]);
    }
    for (const [ty, c] of list) {
      const tr = htmlEl('tr');
      const th = htmlEl('th', '', ifcTypeName(ty) + (ifcTypeJp(ty) ? ' (' + ifcTypeJp(ty) + ')' : '')) as HTMLTableCellElement;
      th.scope = 'row';
      const td = htmlEl('td', 'ifc-num', c.toLocaleString('ja-JP'));
      // 【追加 0.10811】種類ごとに隠す・出す目の印 (名前の前。形のある種類だけ印が出る)
      if (IfcView.model?.counts.has(ty)) {
        tr.dataset.ty = ty;
        const e = eyeSpan();
        e.addEventListener('click', () => { if (IfcView.gl && e.textContent) toggleHidden(IfcView.gl, IfcView.ordsOfType(ty)); });
        th.prepend(e);
      }
      tr.append(th, td);
      body.appendChild(tr);
    }
    t.appendChild(body);
    side.appendChild(t);
    IfcView.syncTypeEyes();   // 【追加 0.10811】
  },
  // 木の名前を探して次・前の当たりへ動く (全角半角・大文字小文字・空白を見ない)
  search(q: string, dir: number) {
    const m = IfcView.model;
    if (!m) return;
    const qs = normQuery(q);   // 【変更 0.1321】NFKC・大文字小文字・空白を見ない (日本語の名前の「ＧＬ」「１階」も。R2)
    if (!qs) return;
    if (!IfcView.hits.length) {
      const seen = new Set<number>(), hits: number[] = [];
      let over = false;
      const walk = (start: number[]) => {   // 子孫をたどって、合う物を集める
        const st = start.toReversed();
        while (st.length) {
          const id = st.pop() as number;
          if (seen.has(id)) continue;
          seen.add(id);
          if (normQuery(m.searchText(id)).includes(qs)) {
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
  zoomBy(f: number) {   // 文字の大きさを変える (9〜32)
    const s = Math.round(IfcView.fontSize * f);
    IfcView.fontSize = Math.max(9, Math.min(32, s === IfcView.fontSize ? s + (f > 1 ? 1 : -1) : s));
    if (IfcView.wrap) IfcView.wrap.style.fontSize = IfcView.fontSize + 'px';
  },
  fit() {   // 全体を見る向きと文字の大きさを元に戻す
    if (IfcView.gl) { IfcView.gl.touched = false; IfcView.gl.refit(); }
    IfcView.fontSize = 13;
    if (IfcView.wrap) IfcView.wrap.style.fontSize = '13px';
  },
  dispose() {   // IFC の表示を片付ける
    IfcView.seq++;
    if (IfcView.gl) { IfcView.gl.dispose(); IfcView.gl = null; }
    IfcView.glInfo = null; IfcView.elems = []; IfcView.ordOf = new Map(); IfcView.noShape = new Set(); IfcView.file = null; IfcView.note = null;
    if (IfcView.host) IfcView.host.classList.remove('md-map');
    IfcView.host = null; IfcView.wrap = null; IfcView.tree = null; IfcView.side = null; IfcView.count = null; IfcView.model = null;
    IfcView.rows = new Map(); IfcView.visCount = new Map(); IfcView.sel = null; IfcView.hits = []; IfcView.hit = -1;
  }
};
