// =================================================================================================
// 【追加 0.2221】表示の欄ごと 90 度ずつ回す (ViewTurn)
//
// 写真・TIFF・図面・PDF (PDFium) は、それぞれの描き手が自分で回す (ImageView・CadRenderer・PdfPane)。
// それ以外の 2D の表示 (Word・Excel・PowerPoint・一太郎・文字・Markdown・表・木・LandXML の図・柱状図・EPUB・動画・標準PDF) は、
// 表示の欄 (#view-office など) を CSS の transform で回す。90・270 度のときは、欄の幅と高さを右の表示の欄の高さと幅に入れ替え、
// 回した後にちょうど右の表示の欄を埋めるようにする (#content-pane は中身を真ん中に置く flex なので、回す中心は欄の真ん中)。
// 回すのは見え方だけで、ファイルは変わらない。ファイルを替えると 0 度に戻す (写真・図面と同じ)。
//
// 回した欄の中で、指・マウスの位置を自前で図の座標に直す所 (LandXML の図・つかんで動かす) は local・vec で欄の向きに直す。
// 画面の部品を import しない (formats からも使うため)
// =================================================================================================
export const ViewTurn = {
  deg: 0,                       // 0・90・180・270 (時計回り)
  el: null as HTMLElement | null,   // 今回している欄
  ro: null as ResizeObserver | null,
  // 回す角度を変える。el は今の表示の欄
  rotateBy(el: HTMLElement, d: number) {
    ViewTurn.deg = ((((ViewTurn.deg + d) % 360) + 360) % 360);
    ViewTurn.apply(el);
  },
  // el に今の角度を付ける (前に回していた別の欄からは外す)。el が null なら外すだけ
  apply(el: HTMLElement | null) {
    const prev = ViewTurn.el;
    if (prev && prev !== el) ViewTurn.clear(prev);
    if (!el || !ViewTurn.deg) { if (el) ViewTurn.clear(el); ViewTurn.el = null; return; }
    ViewTurn.el = el;
    const pane = el.parentElement;
    if (pane && !ViewTurn.ro && typeof ResizeObserver === 'function') {
      // 右の表示の欄の大きさが変わったら (窓・ツリーの幅)、回した欄の大きさを合わせ直す
      ViewTurn.ro = new ResizeObserver(() => { if (ViewTurn.el) ViewTurn.size(ViewTurn.el); });
      ViewTurn.ro.observe(pane);
    }
    el.classList.add('qd-turn');
    el.classList.toggle('qd-turn-side', ViewTurn.deg % 180 !== 0);
    el.style.setProperty('--qd-turn', ViewTurn.deg + 'deg');
    ViewTurn.size(el);
  },
  size(el: HTMLElement) {   // 回した欄の幅と高さを、親の高さと幅に合わせる
    const pane = el.parentElement;
    if (!pane) return;
    el.style.setProperty('--qd-turn-w', pane.clientHeight + 'px');
    el.style.setProperty('--qd-turn-h', pane.clientWidth + 'px');
  },
  clear(el: HTMLElement) {   // 回転をやめる
    el.classList.remove('qd-turn', 'qd-turn-side');
    el.style.removeProperty('--qd-turn');
    el.style.removeProperty('--qd-turn-w');
    el.style.removeProperty('--qd-turn-h');
  },
  // ファイルを替えたとき
  reset() {
    ViewTurn.deg = 0;
    ViewTurn.apply(null);
  },
  // 今 el (またはその中) が回っている角度
  degOf(el: Element | null): number {
    const t = ViewTurn.el;
    return t && el && t.contains(el) ? ViewTurn.deg : 0;
  },
  // 画面の座標 (clientX・clientY) を、回した欄の中の要素 el の左上からの位置 (回す前の向き) に直す
  local(el: Element, x: number, y: number): [number, number] {
    const r = el.getBoundingClientRect();
    const deg = ViewTurn.degOf(el);
    if (!deg) return [x - r.left, y - r.top];
    const [w, h] = ViewTurn.boxOf(el, r);
    const [dx, dy] = ViewTurn.vec(el, x - (r.left + r.width / 2), y - (r.top + r.height / 2));
    return [dx + w / 2, dy + h / 2];
  },
  // 画面の上の動き (dx・dy) を、el の向きの動きに直す
  vec(el: Element | null, dx: number, dy: number): [number, number] {
    switch (ViewTurn.degOf(el)) {
      case 90: return [dy, -dx];
      case 180: return [-dx, -dy];
      case 270: return [-dy, dx];
      default: return [dx, dy];
    }
  },
  // 回す前の el の幅・高さ (getBoundingClientRect は回した後の外枠なので、横に倒しているときは入れ替える)
  boxOf(el: Element, r = el.getBoundingClientRect()): [number, number] {
    return ViewTurn.degOf(el) % 180 !== 0 ? [r.height, r.width] : [r.width, r.height];
  }
};
