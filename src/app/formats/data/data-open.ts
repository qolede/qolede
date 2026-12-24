// 【変更 0.560】24-data-tree.ts から分けた: 枝の開閉と行の選択 (中身は同じ)。
import { DataRead } from './data-read';
import type { DataNode } from './data-read';
import { DataRows } from './data-rows';
import { DataTreeState } from './data-state';
import { DATA_TREE_OPEN_DEPTH } from '../../../common/limits';

export const DataOpen = {
  /** 枝を開く・閉じる。DATA_TREE_OPEN_DEPTH 段より深い枝は開かず、偽を返す (【変更 0.4901】) */
  setOpen(e: DataNode, open: boolean): boolean {
    const n = e.el;
    if (!n || !DataRead.isBranch(e)) return false;
    if (open && e.d >= DATA_TREE_OPEN_DEPTH) { DataTreeState.note(DATA_TREE_OPEN_DEPTH + ' 段より深い枝は開きません'); return false; }
    const box = open ? DataRows.kidsBox(e) : n.querySelector(':scope > .dt-k') as HTMLElement | null;
    if (box) box.hidden = !open;
    n.setAttribute('aria-expanded', String(open));
    const tg = n.querySelector(':scope > .dt-h > .dt-tg');
    if (tg) tg.textContent = open ? '▾' : '▸';
    n.classList.toggle('dt-open', open);
    if (DataTreeState.sel === e) DataOpen.guide(e);
    return true;
  },
  // 選んだ行の入っている枝の縦の線を濃くする (開いた枝を選んだときは、その枝の線)
  guide(e: DataNode | null) {
    const body = DataTreeState.body;
    if (!body) return;
    body.querySelectorAll('.dt-guide-on').forEach(x => x.classList.remove('dt-guide-on'));
    if (!e || !e.el) return;
    const own = DataOpen.isOpen(e) ? e.el.querySelector(':scope > .dt-k') : null;
    const box = own || (e.el.parentElement?.classList.contains('dt-k') ? e.el.parentElement : null);
    if (box) box.classList.add('dt-guide-on');
  },
  isOpen(e: DataNode) { return !!e.el && e.el.getAttribute('aria-expanded') === 'true'; },   // 行が開いているか
  toggle(e: DataNode) { DataOpen.setOpen(e, !DataOpen.isOpen(e)); },
  // 節を max まで数える。【追加 0.407】積むと max に届く枝は、子を作らずにそこで max を返す。
  //   0.406 までは子を push(...子) で一度に積んでいたので、子が 15 万件ほどあると引数の数の上限で投げていた
  countUpTo(list: DataNode[], max: number) {
    if (list.length >= max) return max;
    let n = 0;
    const st = list.slice();
    while (st.length && n < max) {
      const e = st.pop() as DataNode;
      n++;
      if (!DataRead.isBranch(e)) continue;
      if (n + st.length + DataRead.kidCount(e) >= max) return max;
      for (const c of DataRead.kids(e)) st.push(c);
    }
    return n;
  },
  // 「すべて開く」。開く数の上限 (OPEN_ALL_MAX) までの子を開く
  openAll() {
    if (!DataTreeState.cur) return;
    let budget = DataTreeState.OPEN_ALL_MAX, deep = false;
    // 【修正 0.875】行が出ている子の数は、頭から番号で数える (行は頭から順に出る)。0.874 までは並びの写し・filter で全部の子を読み、
    // 1,000 件を超える配列の子を全部作った (0.848 のレビュー B5)
    const lead = (ks: DataNode[]) => { let n = 0; while (n < ks.length && ks[n].el) n++; return n; };
    const top = DataTreeState.cur.top, st: DataNode[] = [];
    for (let i = lead(top) - 1; i >= 0; i--) st.push(top[i]);
    while (st.length && budget > 0) {
      const e = st.pop() as DataNode;
      if (!DataRead.isBranch(e) || !e.el) continue;
      if (!DataOpen.setOpen(e, true)) { deep = true; continue; }   // 【変更 0.4901】深すぎる枝 (DATA_TREE_OPEN_DEPTH)
      const ks = DataRead.kids(e);
      // 【変更 0.694】「続きを」で出した行 (1001 件目から) も開く。0.680 までは先頭の CHUNK 件しか見ず、出した後の枝を開かなかった (0.653 のレビューの X18)
      const shown = Math.max(Math.min(ks.length, DataTreeState.CHUNK), lead(ks));
      budget -= shown;
      for (let i = shown - 1; i >= 0; i--) st.push(ks[i]);
    }
    if (budget <= 0) DataTreeState.note('大きいため、途中まで開きました');
    else if (deep) DataTreeState.note('深いため、' + DATA_TREE_OPEN_DEPTH + ' 段までを開きました');
  },
  closeAll() {   // 開いた行をすべて閉じる
    if (!DataTreeState.body) return;
    DataTreeState.body.querySelectorAll('.dt-n[aria-expanded="true"]').forEach(n => {
      const e = DataTreeState.entOf(n as HTMLElement);
      if (e) DataOpen.setOpen(e, false);
    });
  },
  select(e: DataNode) {   // 行を選ぶ
    if (DataTreeState.sel?.el) DataTreeState.sel.el.classList.remove('dt-sel');
    DataTreeState.sel = e;
    if (e.el) e.el.classList.add('dt-sel');
    DataOpen.guide(e);
    const p = DataTreeState.host && DataTreeState.host.querySelector('.dt-path');
    if (p) p.textContent = e.p || (e.v instanceof Node ? e.v.nodeName : '(全体)');
  },
};
