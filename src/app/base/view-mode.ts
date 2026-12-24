import { devLog } from '../../common/ignore';   // 【追加 0.562】
// =================================================================================================
// 【追加 0.514】表示の動かし方 (操作のモード)。操作性の改善案_0418 の 2-B、UI改善提案_Qolede0455 の 5、
// UI操作設計提案_0454 の 6。ファイルの種類 (表示の仕方) とは別に、ホイールとドラッグの意味だけを決める。
//   'draw' (図面・写真) … ホイールで拡大縮小、ドラッグで全方向に移動
//   'doc'  (文書)       … ホイールで上下にスクロール (Shift + ホイールで左右)、Ctrl + ホイールで拡大縮小
// どちらでも Ctrl + ホイールは拡大縮小、← → は前後のファイル。
// pref が 'auto' のときは種類から選ぶ (写真・図面は図面、Office・文字・一覧は文書、PDF は 1 ページ目が横長か A3 以上なら図面)。
// 操作盤で選んだら、この閲覧の間は次のファイルでも同じにする (保存はしない)。「自動」で種類から選ぶのに戻る。
// 読み合いを増やさないよう、ここは何も読まない。種類 (kind) は呼ぶ側が渡す。
// =================================================================================================
export type ViewModeName = 'draw' | 'doc';   // 見せ方の区分 (図面・文書)
const PDF_DRAW_LONG_PT = 1000;
export const ViewMode = {
  pref: 'auto' as 'auto' | ViewModeName,
  pdfDraw: false,   // 表示中の PDF の 1 ページ目が図面向きか (setPdfPage が入れる)
  pdfSize: null as { w: number, h: number } | null,   // 【追加 0.528】判定に使った 1 ページ目の大きさ (pt)。描くまでは null
  listeners: [] as (() => void)[],
  // kind: 'image' | 'cad' | 'pdf' | 'office' | 'text' | 'gallery' など
  autoFor(kind: string): ViewModeName {
    if (kind === 'image' || kind === 'cad') return 'draw';
    if (kind === 'pdf') return ViewMode.pdfDraw ? 'draw' : 'doc';
    return 'doc';
  },
  of(kind: string): ViewModeName {   // 種類 kind で使うモード (選んでいなければ自動)
    return ViewMode.pref === 'auto' ? ViewMode.autoFor(kind) : ViewMode.pref;
  },
  // 【追加 0.528】PDF の判定をここに集めた (これまでは 05-pdf-view)。理由を why で同じ基準から言うため。null は判定を消す。
  // 1 ページ目が横長か、長い辺が 1000 pt (A3 の短い辺より長い) を超えれば図面
  setPdfPage(size: { w: number, h: number } | null) {
    ViewMode.pdfSize = size;
    ViewMode.pdfDraw = !!size && (size.w > size.h || Math.max(size.w, size.h) > PDF_DRAW_LONG_PT);
  },
  label(m: ViewModeName) { return m === 'draw' ? '図面・写真' : '文書'; },
  // 【追加 0.528】自動ならなぜそのモードになるのか (ツールチップに出す)
  why(kind: string) {
    if (kind === 'image') return '写真・画像なので図面・写真';
    if (kind === 'cad') return '図面なので図面・写真';
    if (kind === 'office') return 'Office・一太郎などの文書なので文書';
    if (kind === 'text') return '文字のファイルなので文書';
    if (kind !== 'pdf') return '';
    const z = ViewMode.pdfSize;
    if (!z) return 'PDF の 1 ページ目を描くまでは文書';
    const mm = (pt: number) => Math.round(pt * 25.4 / 72);   // ポイントを mm にする (整数に丸める)
    const page = 'PDF の 1 ページ目は ' + mm(z.w) + ' × ' + mm(z.h) + ' mm: ';
    const limit = mm(PDF_DRAW_LONG_PT) + ' mm';
    if (z.w > z.h) return page + '横長なので図面・写真';
    if (Math.max(z.w, z.h) > PDF_DRAW_LONG_PT) return page + '長い辺が ' + limit + ' を超えるので図面・写真';
    return page + '横長でなく長い辺が ' + limit + ' 以内なので文書';
  },
  set(p: 'auto' | ViewModeName) {   // モードを替えて知らせる
    ViewMode.pref = p;
    for (const f of ViewMode.listeners) { try { f(); } catch (e) { devLog('ViewMode のリスナー', e); } }
  },
  // ホイールの量を画面の画素に直す (行・ページ単位で来るものもある)
  pixels(e: WheelEvent, pageH: number) {
    const k = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? pageH : 1;
    let dx = e.deltaX * k, dy = e.deltaY * k;
    if (e.shiftKey && !dx) { dx = dy; dy = 0; }   // Shift + ホイールは左右
    return { dx, dy };
  }
};
