// 【変更 0.560】24-data-tree.ts から分けた: 枝の開閉と行の選択 (中身は同じ)。
import { DataParse } from './24-data-parse';
import type { Ent } from './24-data-parse';
import { DataRows } from './24-data-rows';
import { St } from './24-data-state';

export const DataOpen = {
  setOpen(e: Ent, open: boolean) {
    const n = e.el;
    if (!n || !DataParse.isBranch(e)) return;
    const box = open ? DataRows.kidsBox(e) : n.querySelector(':scope > .dt-k') as HTMLElement | null;
    if (box) box.hidden = !open;
    n.setAttribute('aria-expanded', String(open));
    const tg = n.querySelector(':scope > .dt-h > .dt-tg');
    if (tg) tg.textContent = open ? '▾' : '▸';
    n.classList.toggle('dt-open', open);
    if (St.sel === e) DataOpen.guide(e);
  },
  // 選んだ行の入っている枝の縦の線を濃くする (開いた枝を選んだときは、その枝の線)
  guide(e: Ent | null) {
    const body = St.body;
    if (!body) return;
    body.querySelectorAll('.dt-guide-on').forEach(x => x.classList.remove('dt-guide-on'));
    if (!e || !e.el) return;
    const own = DataOpen.isOpen(e) ? e.el.querySelector(':scope > .dt-k') : null;
    const box = own || (e.el.parentElement && e.el.parentElement.classList.contains('dt-k') ? e.el.parentElement : null);
    if (box) box.classList.add('dt-guide-on');
  },
  isOpen(e: Ent) { return !!e.el && e.el.getAttribute('aria-expanded') === 'true'; },
  toggle(e: Ent) { DataOpen.setOpen(e, !DataOpen.isOpen(e)); },
  // 節を max まで数える。【追加 0.407】積むと max に届く枝は、子を作らずにそこで max を返す。
  //   0.406 までは子を push(...子) で一度に積んでいたので、子が 15 万件ほどあると引数の数の上限で投げていた
  countUpTo(list: Ent[], max: number) {
    if (list.length >= max) return max;
    let n = 0;
    const st = list.slice();
    while (st.length && n < max) {
      const e = st.pop() as Ent;
      n++;
      if (!DataParse.isBranch(e)) continue;
      if (n + st.length + DataParse.kidCount(e) >= max) return max;
      for (const c of DataParse.kids(e)) st.push(c);
    }
    return n;
  },
  openAll() {
    if (!St.cur) return;
    let budget = St.OPEN_ALL_MAX;
    const st = St.cur.top.slice().reverse();
    while (st.length && budget > 0) {
      const e = st.pop() as Ent;
      if (!DataParse.isBranch(e) || !e.el) continue;
      DataOpen.setOpen(e, true);
      const ks = DataParse.kids(e);
      // 【変更 0.694】「続きを」で出した行 (1001 件目から) も開く。0.680 までは先頭の CHUNK 件しか見ず、出した後の枝を開かなかった (0.653 のレビューの X18)
      const shown = Math.max(Math.min(ks.length, St.CHUNK), ks.filter(c => !!c.el).length);
      budget -= shown;
      for (let i = shown - 1; i >= 0; i--) st.push(ks[i]);
    }
    if (budget <= 0) St.note('大きいため、途中まで開きました');
  },
  closeAll() {
    if (!St.body) return;
    St.body.querySelectorAll('.dt-n[aria-expanded="true"]').forEach(n => {
      const e = St.entOf(n as HTMLElement);
      if (e) DataOpen.setOpen(e, false);
    });
  },
  select(e: Ent) {
    if (St.sel && St.sel.el) St.sel.el.classList.remove('dt-sel');
    St.sel = e;
    if (e.el) e.el.classList.add('dt-sel');
    DataOpen.guide(e);
    const p = St.host && St.host.querySelector('.dt-path');
    if (p) p.textContent = e.p || (e.v instanceof Node ? e.v.nodeName : '(全体)');
  },
};
