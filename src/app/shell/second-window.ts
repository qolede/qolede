// 【追加 0.1068】別の窓に出す (他の電子納品ビューアにある機能_1011 の A3、通しの実装計画の #49a)。
//   2 台目の画面・プロジェクターに写真や PDF を出し、手元の窓では書類を見る (埼玉県の電子検査の事例の「写真用・書類用の 2 画面」)。
//   ・ツールバー (幅が足りなければ「…」) の「別の窓」(O キー) で、小さな窓を開いて今の写真・PDF を出す。窓は 2 台目の画面へ動かして大きくする。
//   ・「写真と PDF を追う」(既定は入) なら、手元で写真・PDF を選ぶたびに別の窓も替わる。切れば別の窓はそのまま (手元で書類を見比べる)。
//     手元で写真・PDF でないもの (図面・表など) を選んだときは、別の窓は前のままにする。
//   ・別の窓の ◀ ▶ (← →) は手元の窓の前・次と同じ (選んだものは両方の窓で替わる)。写真はホイールで拡大、ドラッグで移動、ダブルクリックで全体。
//   ・別の窓は about:blank を開いて、手元の窓が中身を組む (同じ生まれなので、手元の Blob の URL をそのまま使える。ファイルを送り直さない)。
//     写真は今の表示 (#view-image) を写し取る (TIFF なども同じに見える。長い辺 SECOND_WINDOW_PX まで)。PDF はブラウザーの PDF の表示に任せる。
//   ・成果品を閉じる・手元の窓を閉じると、別の窓も閉じる。
import { SECOND_WINDOW_PX } from '../../common/limits';
import { ignored } from '../../common/ignore';
import { showToast } from '../base/prelude';
import { AppState } from '../base/app-state';
import { PdfDisplay } from '../formats/pdf/pdf-view';
import { NavHold } from './navigation';

const CSS = `
html, body { margin: 0; height: 100%; background: #202124; color: #eee; font: 13px 'Yu Gothic UI', 'Meiryo', sans-serif; }
body { display: flex; flex-direction: column; }
#sw-bar { display: flex; align-items: center; gap: 8px; padding: 4px 8px; background: #2d2f33; border-bottom: 1px solid #444; flex: none; }
#sw-bar button { font: inherit; padding: 3px 10px; border: 1px solid #666; border-radius: 4px; background: #3a3d42; color: #eee; cursor: pointer; }
#sw-bar button:hover { background: #4a4e54; }
#sw-bar label { display: flex; align-items: center; gap: 4px; white-space: nowrap; }
#sw-name { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-weight: bold; }
#sw-body { position: relative; flex: 1; overflow: hidden; }
#sw-body img { position: absolute; left: 0; top: 0; transform-origin: 0 0; user-select: none; -webkit-user-drag: none; cursor: grab; }
#sw-body iframe { position: absolute; inset: 0; width: 100%; height: 100%; border: 0; background: #fff; }
#sw-msg { position: absolute; inset: 0; display: flex; align-items: center; justify-content: center; color: #bbb; padding: 20px; text-align: center; }
`;

export const SecondWindow = {
  win: null as Window | null,
  url: '',            // 別の窓に出している写真・PDF の Blob の URL (替えたら放す)
  shownIdx: -1,
  view: { s: 1, x: 0, y: 0 },
  isOpen() { return !!SecondWindow.win && !SecondWindow.win.closed; },   // 別の窓が開いているか
  doc() { return SecondWindow.isOpen() ? SecondWindow.win!.document : null; },   // 別の窓の文書 (閉じていれば null)
  follow() { const c = SecondWindow.doc()?.getElementById('sw-follow') as HTMLInputElement | null; return !c || c.checked; },   // 選んだファイルを追うか
  toggle() { if (SecondWindow.isOpen()) SecondWindow.close(); else SecondWindow.open(); },   // 別の窓を開く・閉じる
  open() {   // 別の窓を開く
    if (SecondWindow.isOpen()) { SecondWindow.win!.focus(); SecondWindow.show(true); return; }
    const w = window.open('', 'qolede-second', 'popup,width=960,height=720');
    if (!w) { showToast('別の窓を開けませんでした (ポップアップを止める設定を確かめてください)', 'warning'); return; }
    SecondWindow.win = w;
    SecondWindow.build(w);
    SecondWindow.show(true);
    SecondWindow.sync();
  },
  close() {   // 別の窓を閉じる
    const w = SecondWindow.win;
    SecondWindow.win = null;
    if (w && !w.closed) { try { w.close(); } catch (e) { ignored('閉じられない窓はそのまま', e); } }
    SecondWindow.drop();
    SecondWindow.sync();
  },
  drop() { if (SecondWindow.url) { URL.revokeObjectURL(SecondWindow.url); SecondWindow.url = ''; } SecondWindow.shownIdx = -1; },   // 出している物の URL を放す
  sync() {   // ツールバーのボタンの見た目を開閉に合わせる
    const b = document.getElementById('tb-second');
    if (b) { b.setAttribute('aria-pressed', SecondWindow.isOpen() ? 'true' : 'false'); b.classList.toggle('active', SecondWindow.isOpen()); }
  },
  /** 別の窓の中身を組む (開いたとき 1 回) */
  build(w: Window) {
    const d = w.document;
    d.open();
    d.write('<!DOCTYPE html><html lang="ja"><head><meta charset="utf-8"><title>Qolédé 別の窓</title></head><body></body></html>');
    d.close();
    const st = d.createElement('style'); st.textContent = CSS; d.head.appendChild(st);
    const bar = d.createElement('div'); bar.id = 'sw-bar';
    const btn = (id: string, text: string, title: string, f: () => void) => { const b = d.createElement('button'); b.type = 'button'; b.id = id; b.textContent = text; b.title = title; b.addEventListener('click', f); return b; };   // 別の窓のボタンを 1 つ作る
    const name = d.createElement('span'); name.id = 'sw-name';
    const lab = d.createElement('label'); lab.title = '手元の窓で写真・PDF を選ぶたびに、ここにも出す';
    const chk = d.createElement('input'); chk.type = 'checkbox'; chk.id = 'sw-follow'; chk.checked = true;
    chk.addEventListener('change', () => { if (chk.checked) SecondWindow.show(false); });
    lab.append(chk, d.createTextNode('写真と PDF を追う'));
    bar.append(btn('sw-prev', '◀', '前のファイル (←)', () => SecondWindow.step(-1)), btn('sw-next', '▶', '次のファイル (→)', () => SecondWindow.step(1)),
      name, lab, btn('sw-here', '今のファイルを出す', '手元の窓で選んでいる写真・PDF をここに出す', () => SecondWindow.show(true)),
      btn('sw-fit', '全体', '写真の全体を窓に合わせる (ダブルクリック)', () => SecondWindow.fit()));
    const body = d.createElement('div'); body.id = 'sw-body';
    d.body.append(bar, body);
    SecondWindow.bindPan(w, body);
    d.addEventListener('keydown', e => {
      if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') { e.preventDefault(); SecondWindow.step(e.key === 'ArrowLeft' ? -1 : 1); }
      else if (e.key === 'Home' || e.key === '0') SecondWindow.fit();
    });
    w.addEventListener('resize', () => SecondWindow.fit());
    w.addEventListener('pagehide', () => { if (SecondWindow.win === w) { SecondWindow.win = null; SecondWindow.drop(); SecondWindow.sync(); } });
  },
  step(dir: number) {   // 前・次のファイルへ移る
    NavHold.key(dir, false);
  },
  /** 今のファイルを別の窓に出す。force でないとき (選び直したとき) は「追う」が入っていて、写真か PDF のときだけ替える */
  show(force: boolean) {
    const d = SecondWindow.doc();
    if (!d) return;
    if (!force && !SecondWindow.follow()) return;
    const i = AppState.currentIndex, fd = i >= 0 ? AppState.files[i] : null;
    const v = document.getElementById('view-image') as HTMLImageElement | null;
    const img = !!v && !!v.getAttribute('src') && getComputedStyle(v).display !== 'none' && v.naturalWidth > 0;
    const pdf = !img && PdfDisplay.isPdf(fd);
    if (!img && !pdf) {
      if (force) SecondWindow.message(d, fd ? '別の窓に出せるのは写真・画像と PDF です (' + fd.name + ')' : '手元の窓で写真か PDF を選んでください');
      return;
    }
    if (!force && i === SecondWindow.shownIdx) return;
    const label = fd ? (fd.title ? fd.title + ' (' + fd.name + ')' : fd.name) : '';
    const name = d.getElementById('sw-name')!;
    name.textContent = label; name.title = label;
    d.title = label + ' - Qolédé 別の窓';
    const body = d.getElementById('sw-body')!;
    if (pdf && fd && fd.file) {
      SecondWindow.drop();
      SecondWindow.url = URL.createObjectURL(PdfDisplay.pdfBlob(fd.file));
      SecondWindow.shownIdx = i;
      const f = d.createElement('iframe');
      f.title = label;
      f.src = SecondWindow.url;
      body.replaceChildren(f);
      return;
    }
    // 写真: 今の表示を写し取る (手元の窓が次の写真へ移って元の URL を放しても、別の窓は残る)
    const k = Math.min(1, SECOND_WINDOW_PX / Math.max(v!.naturalWidth, v!.naturalHeight));
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(v!.naturalWidth * k)); c.height = Math.max(1, Math.round(v!.naturalHeight * k));
    const ctx = c.getContext('2d');
    if (!ctx) return;
    try { ctx.drawImage(v!, 0, 0, c.width, c.height); } catch (e) { ignored('写し取れない画像は出さない', e); SecondWindow.message(d, 'この画像は別の窓に出せません'); return; }
    SecondWindow.shownIdx = i;
    c.toBlob(b => {
      if (!b || SecondWindow.doc() !== d || SecondWindow.shownIdx !== i) return;
      SecondWindow.drop();
      SecondWindow.shownIdx = i;
      SecondWindow.url = URL.createObjectURL(b);
      const im = d.createElement('img');
      im.alt = label;
      im.onload = () => SecondWindow.fit();
      im.src = SecondWindow.url;
      body.replaceChildren(im);
    }, 'image/jpeg', 0.92);
  },
  message(d: Document, t: string) {   // 別の窓に知らせの字を出す
    const m = d.createElement('div'); m.id = 'sw-msg'; m.textContent = t;
    const body = d.getElementById('sw-body')!;
    body.querySelector('#sw-msg')?.remove();
    if (body.querySelector('img, iframe')) { m.style.background = 'rgba(0,0,0,.6)'; m.style.inset = 'auto 0 0 0'; m.style.padding = '8px'; setTimeout(() => m.remove(), 2500); }
    body.appendChild(m);
  },
  img() { return SecondWindow.doc()?.querySelector('#sw-body img') as HTMLImageElement | null; },   // 別の窓の写真
  apply() { const im = SecondWindow.img(); if (im) im.style.transform = 'translate(' + SecondWindow.view.x + 'px,' + SecondWindow.view.y + 'px) scale(' + SecondWindow.view.s + ')'; },   // 位置と倍率を写真に当てる
  fit() {   // 写真を窓に合わせる
    const im = SecondWindow.img(), body = SecondWindow.doc()?.getElementById('sw-body');
    if (!im || !body || !im.naturalWidth) return;
    const W = body.clientWidth, H = body.clientHeight;
    const s = Math.min(W / im.naturalWidth, H / im.naturalHeight);
    SecondWindow.view = { s, x: (W - im.naturalWidth * s) / 2, y: (H - im.naturalHeight * s) / 2 };
    SecondWindow.apply();
  },
  // 別の窓の画像をホイールで拡大縮小し、ドラッグで動かす
  bindPan(w: Window, body: HTMLElement) {
    let drag: { x: number; y: number; vx: number; vy: number } | null = null;
    body.addEventListener('wheel', e => {
      if (!SecondWindow.img()) return;
      e.preventDefault();
      const r = body.getBoundingClientRect(), cx = e.clientX - r.left, cy = e.clientY - r.top;
      const f = Math.exp(-e.deltaY * 0.0015), v = SecondWindow.view;
      const s = Math.min(40, Math.max(0.02, v.s * f));
      SecondWindow.view = { s, x: cx - (cx - v.x) * s / v.s, y: cy - (cy - v.y) * s / v.s };
      SecondWindow.apply();
    }, { passive: false });
    body.addEventListener('pointerdown', e => { if (e.button !== 0 || !SecondWindow.img()) return; drag = { x: e.clientX, y: e.clientY, vx: SecondWindow.view.x, vy: SecondWindow.view.y }; body.setPointerCapture(e.pointerId); });
    body.addEventListener('pointermove', e => { if (!drag) return; SecondWindow.view.x = drag.vx + e.clientX - drag.x; SecondWindow.view.y = drag.vy + e.clientY - drag.y; SecondWindow.apply(); });
    const end = () => { drag = null; };   // 引く操作を終える
    body.addEventListener('pointerup', end); body.addEventListener('pointercancel', end);
    body.addEventListener('dblclick', () => SecondWindow.fit());
    void w;
  },
  /** 成果品を閉じたとき */
  reset() { SecondWindow.close(); },
  init() {   // ボタンの操作を用意し、元の窓を閉じたら別の窓も閉じる
    document.getElementById('tb-second')?.addEventListener('click', () => SecondWindow.toggle());
    window.addEventListener('pagehide', () => SecondWindow.close());
  }
};
