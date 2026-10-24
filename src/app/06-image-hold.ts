import { pageEl } from './00-prelude';
// =================================================================================================
// 【追加 0.461】次の写真を描けるまで前の写真を残す (操作性の改善案_0418 の 1-B)。
//   holdPrevious … showPreview が前の写真を消さずに残すときに呼ぶ。0.15 秒たっても次が出なければ薄くする
//   show        … 見えない Image で展開し終えてから <img> に入れる。その間に別のファイルへ移っていたら入れない
//   endHold     … 残すのをやめる (次を出した・別の種類へ移った・読めなかった)
// 【変更 0.462】0.461 では ImageView (17-image-gallery) に置いたが、表示の振り分け (06-preview・07-show-preview) から
// 読むと読み合い (回り込み) が増えるので、<img> だけを扱うこのファイルに分けた
// =================================================================================================
export const ImageHold = {
  get el() { return pageEl<HTMLImageElement>('view-image'); },
  holding: 0,
  holdTimer: 0 as ReturnType<typeof setTimeout> | 0,
  holdPrevious(token: number) {
    ImageHold.holding = token;
    clearTimeout(ImageHold.holdTimer);
    ImageHold.holdTimer = setTimeout(() => { if (ImageHold.holding === token) ImageHold.el.classList.add('qd-pending'); }, 150);
  },
  endHold() {
    ImageHold.holding = 0;
    clearTimeout(ImageHold.holdTimer);
    ImageHold.el.classList.remove('qd-pending');
  },
  isHolding() { return ImageHold.holding !== 0; },
  async show(url: string, stale: () => boolean) {
    const pre = new Image();
    pre.src = url;
    try { await pre.decode(); } catch (e) {}   // 読めない画像も、今までどおり <img> に入れて壊れた印を出す
    if (stale()) { pre.src = ''; return false; }
    ImageHold.el.src = url;
    ImageHold.el.style.display = 'block';
    ImageHold.endHold();
    return true;
  }
};
