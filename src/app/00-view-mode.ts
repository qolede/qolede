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
export type ViewModeName = 'draw' | 'doc';
export const ViewMode = {
  pref: 'auto' as 'auto' | ViewModeName,
  pdfDraw: false,   // 表示中の PDF の 1 ページ目が図面向きか (05-pdf-view が入れる)
  listeners: [] as (() => void)[],
  // kind: 'image' | 'cad' | 'pdf' | 'office' | 'text' | 'gallery' など
  autoFor(kind: string): ViewModeName {
    if (kind === 'image' || kind === 'cad') return 'draw';
    if (kind === 'pdf') return ViewMode.pdfDraw ? 'draw' : 'doc';
    return 'doc';
  },
  of(kind: string): ViewModeName {
    return ViewMode.pref === 'auto' ? ViewMode.autoFor(kind) : ViewMode.pref;
  },
  set(p: 'auto' | ViewModeName) {
    ViewMode.pref = p;
    for (const f of ViewMode.listeners) { try { f(); } catch (e) {} }
  },
  // ホイールの量を画面の画素に直す (行・ページ単位で来るものもある)
  pixels(e: WheelEvent, pageH: number) {
    const k = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? pageH : 1;
    let dx = e.deltaX * k, dy = e.deltaY * k;
    if (e.shiftKey && !dx) { dx = dy; dy = 0; }   // Shift + ホイールは左右
    return { dx, dy };
  }
};
