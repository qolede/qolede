// =================================================================================================
// 【追加 0.1061】PDF のしおり (目次)。他の電子納品ビューアにある機能_1011 の E1 (通しの実装計画の #12b)。
// PDFium で描いている PDF のしおりを、レイヤの欄 (#overlay-layers) に木で出し、押すとそのページへ送る。
// 0.1060 までは、しおりは標準PDF (ブラウザ内蔵の表示) のツールバーを出したときにしか見られなかった。報告書の PDF は
// 要領でしおりを付けることになっているので、章を探して送る操作が多い。
//   ・読み取りは PDF を開いた後に 1 回 (PdfiumDocument.getOutlineQd)。しおりが無ければ何も出さない (ボタンは「レイヤ」のまま使えない)。
//   ・ボタンは「レイヤ」と同じもの (L キー)。PDF を出しているときは「しおり」と書き換える (history-nav)。
//   ・この部品は画面を読まない (pdf-view が current を差し替え、layer-page-bars が描く)。
// =================================================================================================
import { html } from '../../../common/text/html';
import type { SafeHtml } from '../../../common/text/html';

export interface PdfOutlineItem { title: string; page: number; items: PdfOutlineItem[] }   // しおり 1 つ
export interface PdfOutlineState { token: number; items: PdfOutlineItem[]; truncated: boolean; count: number; index(): number; go(i: number): unknown }   // 今の PDF のしおりの状態

export const PdfOutline = {
  /* 今出している PDF のしおり。無い・まだ読んでいない・PDF でないときは null */
  current: null as PdfOutlineState | null,
  set(st: PdfOutlineState | null) { PdfOutline.current = st?.items.length ? st : null; },   // しおりを替える (空なら無しにする)
  available() { return !!PdfOutline.current; },   // しおりがあるか
  /* しおりの数 (入れ子も数える) */
  countOf(items: PdfOutlineItem[]): number { let n = 0; for (const it of items) n += 1 + PdfOutline.countOf(it.items); return n; },
  /* 欄の中身の HTML。今のページを指すしおりの中で、いちばん後ろのもの (ページの番号が今以下で最大) に印を付ける */
  html(st: PdfOutlineState): SafeHtml {
    const cur = st.index();
    let mark = -1, seq = 0, best = -1;
    const flat: { it: PdfOutlineItem; depth: number; n: number }[] = [];
    const walk = (items: PdfOutlineItem[], depth: number) => { for (const it of items) { flat.push({ it, depth, n: seq++ }); walk(it.items, depth + 1); } };   // しおりの木を、深さと通し番号つきの 1 列に並べる
    walk(st.items, 0);
    for (const f of flat) if (f.it.page >= 0 && f.it.page <= cur && f.it.page >= best) { best = f.it.page; mark = f.n; }
    const rows = flat.map(f => {
      const p = f.it.page, here = f.n === mark;
      const title = f.it.title.trim() || '(題の無いしおり)';
      const tip = title + ' (' + (p >= 0 ? (p + 1) + ' ページ' : '行き先なし') + ')';
      return p >= 0
        ? html`<button type="button" class="lp-item po-item${here ? ' po-here' : ''}" data-outline-page="${p}" style="padding-left:${8 + f.depth * 14}px" title="${tip}"${here ? html` aria-current="true"` : ''}><span class="lp-name">${title}</span><span class="lp-num">${p + 1}</span></button>`
        : html`<button type="button" class="lp-item po-item" disabled style="padding-left:${8 + f.depth * 14}px" title="${tip}"><span class="lp-name">${title}</span><span class="lp-num">—</span></button>`;
    });
    return html`<div class="lp-head">しおり<span class="lp-count">${st.count} 件${st.truncated ? ' (多すぎるので途中まで)' : ''}</span><button type="button" class="lp-close" data-close="1" title="しおりを閉じる (L・Esc)">閉じる</button></div><div class="lp-list po-list">${rows}</div>`;
  }
};
