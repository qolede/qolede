// 【追加 0.1065】写真を 2 枚並べて比べる・写真の明るさとコントラスト (他の電子納品ビューアにある機能_1011 の A2 の (a)・A6、
// 通しの実装計画の #43c)。市販の写真管理ソフト・電子納品検査システムにある機能 (施工前後・出来形の写真を並べる、暗い写真を明るくして見る)。
//   ・操作盤の「並べる」(W キー): 今の写真を左に残し、右には送った写真 (← → で送る) を出す。それぞれホイールで拡大、ドラッグで移動。
//     「拡大・移動をそろえる」(既定は入) なら片方の操作をもう片方にも当てる。「今の写真を左へ」で残し直す。
//     左の写真は、残したときの表示 (#view-image) を写し取って持つ (TIFF・JPEG 2000 など、ブラウザーが直接読めない写真も同じに見える)。
//   ・操作盤の「明るさ」: 明るさとコントラストのつまみ (30〜250%)。見るときだけ (CSS の filter)。写真・印刷は変えない。成果品を閉じると戻す。
import { PHOTO_PAIR_PX } from '../../../common/limits';
import { imeBusy, pageEl, showToast } from '../../base/prelude';
import { AppState } from '../../base/app-state';

interface PaneState { s: number; x: number; y: number; w: number; h: number; }   // 並べた写真 1 枚の見え方 (倍率・位置・大きさ)

export const PhotoPair = {
  el: null as HTMLElement | null,
  tone: null as HTMLElement | null,
  leftUrl: '',
  st: { L: { s: 1, x: 0, y: 0, w: 0, h: 0 } as PaneState, R: { s: 1, x: 0, y: 0, w: 0, h: 0 } as PaneState },
  isOpen() { return !!PhotoPair.el && !PhotoPair.el.hidden; },   // 写真の比べる欄が開いているか
  mainImg() { return document.getElementById('view-image') as HTMLImageElement | null; },   // 右の表示の写真
  imageShown() {   // 右に写真が表示されているか
    const v = PhotoPair.mainImg();
    return !!v && !!v.getAttribute('src') && v.style.display !== 'none' && getComputedStyle(v).display !== 'none' && v.naturalWidth > 0;
  },
  toggle() { if (PhotoPair.isOpen()) PhotoPair.close(); else PhotoPair.open(); },   // 比べる欄を開く・閉じる
  open() {   // 今の写真を左に留めて比べる欄を開く
    if (!PhotoPair.el) return;
    if (!PhotoPair.imageShown()) { showToast('写真を表示してから押してください', 'warning'); return; }
    if (!PhotoPair.pin()) return;
    PhotoPair.el.hidden = false;
    PhotoPair.syncRight();
    PhotoPair.sync();
  },
  close() {   // 比べる欄を閉じる
    if (!PhotoPair.el) return;
    PhotoPair.el.hidden = true;
    if (PhotoPair.leftUrl) { URL.revokeObjectURL(PhotoPair.leftUrl); PhotoPair.leftUrl = ''; }
    (PhotoPair.el.querySelector('#pp-left img') as HTMLImageElement).removeAttribute('src');
    (PhotoPair.el.querySelector('#pp-right img') as HTMLImageElement).removeAttribute('src');
    PhotoPair.sync();
  },
  sync() {   // ツールバーのボタンの見た目を開閉に合わせる
    const b = document.getElementById('tb-photo-pair');
    if (b) { b.setAttribute('aria-pressed', PhotoPair.isOpen() ? 'true' : 'false'); b.classList.toggle('active', PhotoPair.isOpen()); }
  },
  nameOfCurrent() {   // 今の写真の題名とファイル名
    const fd = AppState.files[AppState.currentIndex];
    return fd ? (fd.title ? fd.title + ' (' + fd.name + ')' : fd.name) : '';
  },
  /** 今の表示 (#view-image) を写し取って左に残す。大きすぎる写真は長い辺を PHOTO_PAIR_PX に縮める */
  pin(): boolean {
    const v = PhotoPair.mainImg();
    if (!v || !(v.naturalWidth > 0)) return false;
    const k = Math.min(1, PHOTO_PAIR_PX / Math.max(v.naturalWidth, v.naturalHeight));
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(v.naturalWidth * k)); c.height = Math.max(1, Math.round(v.naturalHeight * k));
    const ctx = c.getContext('2d');
    if (!ctx) return false;
    try { ctx.drawImage(v, 0, 0, c.width, c.height); } catch { showToast('この写真は写し取れません', 'warning'); return false; }
    const img = PhotoPair.el!.querySelector('#pp-left img') as HTMLImageElement;
    c.toBlob(b => {
      if (!b) return;
      if (PhotoPair.leftUrl) URL.revokeObjectURL(PhotoPair.leftUrl);
      PhotoPair.leftUrl = URL.createObjectURL(b);
      img.onload = () => PhotoPair.fit('L');
      img.src = PhotoPair.leftUrl;
    }, 'image/png');
    pageEl('pp-left-name').textContent = '左: ' + PhotoPair.nameOfCurrent();
    pageEl('pp-left-name').title = PhotoPair.nameOfCurrent();
    return true;
  },
  /** 右に今の写真を出す (写真を送って #view-image が読み終えたとき) */
  syncRight() {
    if (!PhotoPair.isOpen()) return;
    const v = PhotoPair.mainImg();
    const img = PhotoPair.el!.querySelector('#pp-right img') as HTMLImageElement;
    const src = v && PhotoPair.imageShown() ? v.currentSrc || v.src : '';
    pageEl('pp-right-name').textContent = src ? '右: ' + PhotoPair.nameOfCurrent() : '右: (写真ではありません)';
    pageEl('pp-right-name').title = PhotoPair.nameOfCurrent();
    if (!src) { img.removeAttribute('src'); return; }
    if (img.src === src && img.naturalWidth) { PhotoPair.fit('R'); return; }
    img.onload = () => { if (PhotoPair.sameSync()) PhotoPair.copyView('L', 'R'); else PhotoPair.fit('R'); };
    img.src = src;
  },
  sameSync() { return (document.getElementById('pp-sync') as HTMLInputElement | null)?.checked !== false; },   // 左右を一緒に動かすか
  paneOf(k: 'L' | 'R') { return PhotoPair.el!.querySelector(k === 'L' ? '#pp-left' : '#pp-right') as HTMLElement; },   // 左か右の枠
  imgOf(k: 'L' | 'R') { return PhotoPair.paneOf(k).querySelector('img') as HTMLImageElement; },   // 左か右の写真
  fit(k: 'L' | 'R') {   // 写真を枠に合わせる
    const p = PhotoPair.paneOf(k), img = PhotoPair.imgOf(k), st = PhotoPair.st[k];
    const W = p.clientWidth, H = p.clientHeight, w = img.naturalWidth, h = img.naturalHeight;
    if (!(W > 0 && H > 0 && w > 0 && h > 0)) return;
    st.w = w; st.h = h;
    st.s = Math.min(W / w, H / h);
    st.x = (W - w * st.s) / 2; st.y = (H - h * st.s) / 2;
    PhotoPair.apply(k);
  },
  fitBoth() { PhotoPair.fit('L'); PhotoPair.fit('R'); },   // 左右とも枠に合わせる
  apply(k: 'L' | 'R') {   // 位置と倍率を写真に当てる
    const st = PhotoPair.st[k];
    PhotoPair.imgOf(k).style.transform = 'translate(' + st.x + 'px,' + st.y + 'px) scale(' + st.s + ')';
  },
  /** 片方の表示 (写真の大きさに対する割合) をもう片方に写す。大きさの違う写真でも同じ所が同じ位置に来る */
  copyView(from: 'L' | 'R', to: 'L' | 'R') {
    const a = PhotoPair.st[from], b = PhotoPair.st[to], img = PhotoPair.imgOf(to);
    if (!(a.w > 0) || !(img.naturalWidth > 0)) { PhotoPair.fit(to); return; }
    b.w = img.naturalWidth; b.h = img.naturalHeight;
    const r = a.w / b.w;   // 写真の幅をそろえる
    b.s = a.s * r; b.x = a.x; b.y = a.y;
    PhotoPair.apply(to);
  },
  zoomAt(k: 'L' | 'R', cx: number, cy: number, f: number) {   // (cx, cy) を動かさずに f 倍に拡大する
    const st = PhotoPair.st[k];
    const ns = Math.max(0.02, Math.min(64, st.s * f)), g = ns / st.s;
    st.x = cx - (cx - st.x) * g; st.y = cy - (cy - st.y) * g; st.s = ns;
    PhotoPair.apply(k);
  },
  // 片側の枠のホイール・ドラッグで拡大と移動をし、もう片側にも同じ動きを渡す
  bindPane(k: 'L' | 'R') {
    const p = PhotoPair.paneOf(k), other: 'L' | 'R' = k === 'L' ? 'R' : 'L';
    p.addEventListener('wheel', e => {
      e.preventDefault();
      const r = p.getBoundingClientRect(), f = Math.exp(-e.deltaY * 0.0015);
      PhotoPair.zoomAt(k, e.clientX - r.left, e.clientY - r.top, f);
      if (PhotoPair.sameSync()) PhotoPair.copyView(k, other);
    }, { passive: false });
    let drag: { x: number; y: number } | null = null;
    p.addEventListener('pointerdown', e => { drag = { x: e.clientX, y: e.clientY }; p.setPointerCapture(e.pointerId); });
    p.addEventListener('pointermove', e => {
      if (!drag) return;
      const st = PhotoPair.st[k];
      st.x += e.clientX - drag.x; st.y += e.clientY - drag.y;
      drag = { x: e.clientX, y: e.clientY };
      PhotoPair.apply(k);
      if (PhotoPair.sameSync()) PhotoPair.copyView(k, other);
    });
    // 指・マウスを離した (動かすのをやめる)
    const end = () => { drag = null; };
    p.addEventListener('pointerup', end);
    p.addEventListener('pointercancel', end);
    p.addEventListener('dblclick', () => PhotoPair.fitBoth());
  },
  // ---- 明るさ・コントラスト ----
  toneOpen() { return !!PhotoPair.tone && !PhotoPair.tone.hidden; },
  toggleTone() {   // 明るさ・コントラストの欄を開く・閉じる
    if (!PhotoPair.tone) return;
    // 【変更 0.3752】閉じるとき、焦点が欄の中にあればボタンへ戻す (0.3751 までは隠した欄の中に焦点が残り、Tab で行き先が分からなくなった。K4)
    const had = PhotoPair.tone.contains(document.activeElement);
    PhotoPair.tone.hidden = !PhotoPair.tone.hidden;
    const btn = document.getElementById('tb-photo-tone');
    btn?.setAttribute('aria-expanded', PhotoPair.toneOpen() ? 'true' : 'false');
    if (PhotoPair.toneOpen()) (pageEl('pt-bright') as HTMLInputElement).focus();
    else if (had && btn && !btn.hidden) btn.focus();
  },
  applyTone() {   // 明るさ・コントラストを写真に当てる
    const b = +(pageEl('pt-bright') as HTMLInputElement).value, c = +(pageEl('pt-contrast') as HTMLInputElement).value;
    pageEl('pt-bright-v').textContent = b + '%';
    pageEl('pt-contrast-v').textContent = c + '%';
    const on = b !== 100 || c !== 100;
    const pane = document.getElementById('content-pane');
    if (pane) { if (on) pane.style.setProperty('--photo-tone', 'brightness(' + b / 100 + ') contrast(' + c / 100 + ')'); else pane.style.removeProperty('--photo-tone'); }
    const btn = document.getElementById('tb-photo-tone');
    if (btn) { btn.classList.toggle('tone-on', on); btn.title = '写真の明るさ・コントラスト (見るときだけ。写真は変えない)' + (on ? ' ・ いま 明るさ ' + b + '%・コントラスト ' + c + '%' : ''); }
  },
  resetTone() {   // 明るさ・コントラストを 100% に戻す
    (pageEl('pt-bright') as HTMLInputElement).value = '100';
    (pageEl('pt-contrast') as HTMLInputElement).value = '100';
    PhotoPair.applyTone();
  },
  /** 成果品を閉じたとき */
  reset() {
    PhotoPair.close();
    if (PhotoPair.tone) PhotoPair.tone.hidden = true;
    if (document.getElementById('pt-bright')) PhotoPair.resetTone();
  },
  // 写真の並べ比べと明るさの調整のボタン・枠をつなぐ
  init() {
    PhotoPair.el = document.getElementById('photo-pair');
    PhotoPair.tone = document.getElementById('photo-tone');
    document.getElementById('tb-photo-pair')?.addEventListener('click', () => PhotoPair.toggle());
    document.getElementById('tb-photo-tone')?.addEventListener('click', () => PhotoPair.toggleTone());
    if (PhotoPair.el) {
      pageEl('pp-close').addEventListener('click', () => PhotoPair.close());
      pageEl('pp-repin').addEventListener('click', () => { if (PhotoPair.imageShown()) PhotoPair.pin(); });
      pageEl('pp-fit').addEventListener('click', () => PhotoPair.fitBoth());
      PhotoPair.bindPane('L'); PhotoPair.bindPane('R');
      const v = PhotoPair.mainImg();
      if (v) v.addEventListener('load', () => PhotoPair.syncRight());
      window.addEventListener('resize', () => { if (PhotoPair.isOpen()) PhotoPair.fitBoth(); });
    }
    if (PhotoPair.tone) {
      for (const id of ['pt-bright', 'pt-contrast']) pageEl(id).addEventListener('input', () => PhotoPair.applyTone());
      pageEl('pt-reset').addEventListener('click', () => PhotoPair.resetTone());
      pageEl('pt-close').addEventListener('click', () => PhotoPair.toggleTone());
      // 【追加 0.3752】Esc で閉じる (ほかの欄と同じ。0.3751 までは × を押すしかなかった。K4)
      PhotoPair.tone.addEventListener('keydown', e => {
        if (e.key !== 'Escape' || imeBusy(e) || !PhotoPair.toneOpen()) return;
        e.preventDefault(); e.stopPropagation();
        PhotoPair.toggleTone();
      });
    }
  }
};
