import { pageEl } from '../base/prelude';
// =================================================================================================
// 【追加 0.461】次の写真を描けるまで前の写真を残す (操作性の改善案_0418 の 1-B)。
//   holdPrevious … showPreview が前の写真を消さずに残すときに呼ぶ。0.15 秒たっても次が出なければ薄くする
//   show        … 見えない Image で展開し終えてから <img> に入れる。その間に別のファイルへ移っていたら入れない
//   endHold     … 残すのをやめる (次を出した・別の種類へ移った・読めなかった)
// 【変更 0.462】0.461 では ImageView (shell/gallery) に置いたが、表示の振り分け (shell/preview-strategies・shell/show-preview) から
// 読むと読み合い (回り込み) が増えるので、<img> だけを扱うこのファイルに分けた
// =================================================================================================
export const ImageHold = {
  get el() { return pageEl<HTMLImageElement>('view-image'); },   // 写真を出す要素
  holding: 0,
  holdTimer: 0 as ReturnType<typeof setTimeout> | 0,
  // 【変更 0.463】薄くするときに「読み込み中: 次のファイル名」の札も出す (残した写真を新しいファイルと取り違えないため。
  // UI改善提案_Qolede0455 の 4.1・UI操作設計提案_0454 の 3.4)
  holdPrevious(token: number, name = '') {
    ImageHold.holding = token;
    clearTimeout(ImageHold.holdTimer);
    ImageHold.holdTimer = setTimeout(() => {
      if (ImageHold.holding !== token) return;
      ImageHold.el.classList.add('qd-pending');
      const host = ImageHold.el.parentElement;
      if (!host) return;
      let b = document.getElementById('qd-loading-badge');
      if (!b) { b = document.createElement('div'); b.id = 'qd-loading-badge'; b.setAttribute('role', 'status'); host.appendChild(b); }
      b.textContent = '読み込み中: ' + name + ' (薄く見えているのは前の写真)';
      b.hidden = false;
    }, 150);
  },
  endHold() {   // 前の写真を薄く残すのをやめる
    ImageHold.holding = 0;
    clearTimeout(ImageHold.holdTimer);
    ImageHold.el.classList.remove('qd-pending');
    const b = document.getElementById('qd-loading-badge');
    if (b) b.hidden = true;
  },
  isHolding() { return ImageHold.holding !== 0; },   // 次の写真を読み込んでいる間か
  /** 【追加 0.8421】直前の show で、見えない Image の展開 (decode) が失敗したか。呼ぶ側 (preview-strategies の imageMain) が <img> でも読めないかを確かめて理由を出す */
  decodeFailed: false,
  async show(url: string, stale: () => boolean) {   // 写真を裏で開いてから替える
    const pre = new Image();
    pre.src = url;
    ImageHold.decodeFailed = false;
    try { await pre.decode(); } catch { ImageHold.decodeFailed = true; }   // 読めない画像も <img> に入れる (理由は呼ぶ側が出す)
    if (stale()) { pre.src = ''; return false; }
    ImageHold.el.src = url;
    ImageHold.el.style.display = 'block';
    ImageHold.endHold();
    return true;
  },
  /** 【追加 0.8421】<img> が画像を読めたか (読み終わるまで待つ)。読めた・まだ何も入れていないなら true */
  loaded(el: HTMLImageElement): Promise<boolean> {
    if (!el.getAttribute('src')) return Promise.resolve(true);
    if (el.complete) return Promise.resolve(el.naturalWidth > 0);
    return new Promise(r => {
      const done = (ok: boolean) => { el.removeEventListener('load', onLoad); el.removeEventListener('error', onErr); r(ok); };   // 見張りを外して結果を返す
      const onLoad = () => done(true), onErr = () => done(false);   // 読めたとき・読めなかったとき
      el.addEventListener('load', onLoad);
      el.addEventListener('error', onErr);
    });
  },
};
