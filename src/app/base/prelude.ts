import { escapeHtml } from '../../common/html';
import { ignored } from '../../common/ignore';

      // =================================================================================================
// 【変更 0.298】アプリケーション全体を囲んでいた即時実行関数 ((function(global) { … })(window)) をやめ、
// ファイルごとのモジュールにした。モジュールの中の名前は外に漏れないので、囲む必要が無くなった。
// 外に出す名前は今までどおり window.EDelivViewer だけ (shell/dynamic-clicks)。global は window のこと。
export const global: any = window;
// =================================================================================================
// 【変更 0.108】サニタイザは EDelivViewer 名前空間へ移した (旧 window.safeSanitize)。
// 本体からは今までどおり safeSanitize という名前で呼べるよう、ここで束ねておく。
export const safeSanitize = (global.EDelivViewer && global.EDelivViewer.sanitize) ||
  function (h: unknown) { return escapeHtml(String(h == null ? '' : h)); };   // 【変更 0.515】サニタイザが無いときは、タグを正規表現で消さず全部を文字にする
// 【追加 0.542】Markdown の出力用 (許可の一覧が違う。common/sanitize.ts)
export const safeSanitizeMarkdown = (global.EDelivViewer && global.EDelivViewer.sanitizeMarkdown) ||
  function (h: unknown) { return escapeHtml(String(h == null ? '' : h)); };
// 【追加 0.1140】EPUB の本文 (要素の木) をその場で消毒する (common/sanitize.ts)。サニタイザが無いときは文字だけを残す
export const safeSanitizeEpub: (root: Element) => void = (global.EDelivViewer && global.EDelivViewer.sanitizeEpub) ||
  function (root: Element) { root.textContent = root.textContent || ''; };
// 【追加 0.542】style に入れる色の値を確かめる。#rgb・#rgba・#rrggbb・#rrggbbaa・rgb()・rgba()・hsl()・hsla() の数の形だけを通し、ほかは fallback にする
const N = '\\s*[0-9]+(?:\\.[0-9]+)?%?\\s*';
const CSS_COLOR = new RegExp('^(?:#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})|(?:rgb|hsl)a?\\(' + N + ',' + N + ',' + N + '(?:,' + N + ')?\\))$', 'i');
export function safeCssColor(v: unknown, fallback: string) { return typeof v === 'string' && CSS_COLOR.test(v.trim()) ? v.trim() : fallback; }   // CSS の色として正しい文字ならそれ、でなければ fallback
// =================================================================================================
// 【追加 0.384】ページにある部品を id で引く。無いときは、どの部品が無いかを出す
// (0.383 までは document.getElementById(…)! で「必ずある」として使い、無ければ分かりにくい例外になっていた)
/**
 * 【追加 0.769】キーボードでフォーカスした (Tab で来た)、Space・Enter で押せる部品か。そうなら全体のキー操作 (Space の送りなど) に使わず、
 * 部品に任せる。マウスで押したボタンに残るフォーカスは :focus-visible にならないので、押した後の Space の送りは今までどおり
 */
export function pressable(t: EventTarget | null): boolean {
  const el = t as HTMLElement | null;
  if (!el || typeof el.closest !== 'function') return false;
  const p = el.closest('button, a[href], summary, [role="button"], [role="link"], [role="menuitem"], [role="menuitemcheckbox"], [role="tab"]');
  if (!p || p !== el) return false;
  try { return el.matches(':focus-visible'); } catch { return false; }
}
export function pageEl<T extends HTMLElement = HTMLElement>(id: string): T {   // ページの部品を id で引く (無ければ、その id を出して失敗にする)
  const el = document.getElementById(id);
  if (!el) throw new Error('ページの部品 #' + id + ' が見つかりません。');
  return el as T;
}
// 【追加 0.387】あるはずの値を取り出す。無ければ、何が無いかを出す (0.386 までの ! の代わり)
export function must<T>(v: T | null | undefined, what: string): T {
  if (v === null || v === undefined) throw new Error(what + ' がありません。');
  return v;
}
// 【移動 0.2501】trimUtf8Tail (0.439。書きかけの UTF-8 の字を末尾から落とす) は common/text-encoding へ移した (文字コードの推し量りを 1 つにしたため)
export { escapeHtml };   // 【変更 0.547】中身は common/html.ts へ移した
// =================================================================================================
// 【追加 0.902】全面に重なる窓 (ヘルプ・信憑性確認の一覧・読み取り結果の一覧) が開いているか。これらは印刷・設定・「…」・倍率の
// パネルより上に出るので、開いているあいだは下のパネルが Esc を取らないようにする (0.877 のレビューの U10)
export function coveredByOverlay(): boolean {
  // その id の要素が見えているか
  const shown = (id: string) => { const el = document.getElementById(id); return !!el && !el.hidden && getComputedStyle(el).display !== 'none'; };
  // 【変更 0.995】0.993 で足した「納品の比べ合わせ」も入れる。0.994 までは比べ合わせを開いたまま Ctrl+P を押すと印刷のパネルが窓の裏に開き、
  // Esc は見えない印刷のパネルを先に閉じた (0.995 のレビュー R4)
  return shown('overlay-help') || shown('overlay-auth') || shown('overlay-readlog') || shown('overlay-compare') || shown('overlay-inspect') || shown('overlay-dmap') || shown('overlay-fts');   // 【変更 0.1063】検査の印の一覧
}
// =================================================================================================
// 【追加 0.903】キーとフォーカスの共通の道具 (0.877 のレビューの K1〜K9)
/**
 * 文字を打ち込む欄か (文字の入力欄・複数行の欄・選択欄・編集できる領域)。ここにフォーカスがあるあいだは、全体のキー操作 (← → の送りなど) を
 * 止める。チェックボックス・ラジオボタン・ボタン・つまみは打ち込む欄ではないので、含めない (0.902 までは INPUT を全部止め、
 * チェックボックスを押した後は ← → も H も効かなかった = K6)
 */
export function isTypingTarget(t: EventTarget | null): boolean {
  const el = t as HTMLElement | null;
  if (!el || typeof el.tagName !== 'string') return false;
  if (el.isContentEditable) return true;
  if (el.tagName === 'TEXTAREA' || el.tagName === 'SELECT') return true;
  return el.tagName === 'INPUT' && !/^(checkbox|radio|range|button|submit|reset|image|file|color)$/i.test((el as HTMLInputElement).type || '');
}
/** 【追加 0.1153】日本語入力の変換中のキーか (確定の Enter・取り消しの Esc は変換に任せる。0.694 の data-show・0.786 のツリーの検索欄と同じ見分け)。
 *  0.1152 までは本文で探す・図面の文字を探す・IFC で探す・ページの番号の欄がこれを見ず、変換を確定する Enter で未確定の文字のまま探した (0.1153 のレビューの R2) */
export function imeBusy(e: KeyboardEvent): boolean { return e.isComposing || e.keyCode === 229; }
/** チェックボックス・ラジオボタン・つまみなどが自分で使うキーか (Space・Enter、ラジオとつまみの矢印など)。真なら全体のキー操作に使わない */
export function choiceOwnsKey(t: EventTarget | null, key: string): boolean {
  const el = t as HTMLInputElement | null;
  if (!el || el.tagName !== 'INPUT' || isTypingTarget(el)) return false;
  const type = (el.type || '').toLowerCase();
  if (key === ' ' || key === 'Enter') return true;
  if (type === 'radio') return ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(key);
  if (type === 'range') return ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End', 'PageUp', 'PageDown'].includes(key);
  return false;
}
/** ファイルの送り・上へ・ページ送りなど、全体のキー操作が使うキー (パネルを開いているあいだ、裏へ渡さないキー) */
export const NAV_KEYS = ['ArrowLeft', 'ArrowRight', ' ', 'Backspace', 'Home', 'End', 'PageUp', 'PageDown'];
/** パネルの中で押した送りのキーを、全体のキー操作 (裏のビューワ) へ渡さない */
export function holdNavKeys(pop: HTMLElement) {
  pop.addEventListener('keydown', e => {
    if (!e.ctrlKey && !e.altKey && !e.metaKey && NAV_KEYS.includes(e.key)) e.stopPropagation();
  });
}
/** いま画面に出ているか (隠した部品・幅の無い部品・visibility: hidden の部品は偽) */
export function isShown(el: HTMLElement | null): el is HTMLElement {
  return !!el && !el.hidden && el.getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden';
}
/** 並べた id のうち、最初に画面に出ている部品へフォーカスを移す (パネルを閉じたとき、開いたボタンへ戻すのに使う)。移せたら真 */
export function focusFirstShown(...ids: string[]): boolean {
  for (const id of ids) {
    const el = document.getElementById(id);
    if (isShown(el)) { el.focus({ preventScroll: true }); return document.activeElement === el; }
  }
  return false;
}
/** フォーカスが box の中にあるか */
export function focusInside(box: HTMLElement | null): boolean {
  const a = document.activeElement;
  return !!box && !!a && a !== document.body && box.contains(a);
}
/**
 * 全面の窓の中で Tab を回す (最後の部品の次は最初へ、最初で Shift+Tab は最後へ)。フォーカスが窓の外にあれば最初の部品へ入れる。
 * 0.902 まではヘルプ・読み取り結果の一覧の最後から Tab で裏の本体へ出て、フォーカスの印が幕に隠れた (K2・K3)
 */
export function trapTab(e: KeyboardEvent, box: HTMLElement) {
  if (e.key !== 'Tab' || e.ctrlKey || e.altKey || e.metaKey) return;
  const list = Array.from(box.querySelectorAll<HTMLElement>('a[href], button, input, select, textarea, [tabindex]'))
    .filter(el => el.tabIndex >= 0 && !(el as HTMLButtonElement).disabled && isShown(el));
  if (!list.length) return;
  const a = document.activeElement as HTMLElement | null;
  const i = a ? list.indexOf(a) : -1;
  const inside = !!a && box.contains(a);
  let to: HTMLElement | null = null;
  if (!inside) to = e.shiftKey ? list[list.length - 1] : list[0];
  else if (e.shiftKey && i <= 0) to = list[list.length - 1];
  else if (!e.shiftKey && i === list.length - 1) to = list[0];
  if (to) { e.preventDefault(); to.focus(); }
}
// =================================================================================================
// 【追加 0.996】ツールバーのボタンから開く欄 (⚙ 設定・「…」その他・印刷) を、押したボタンのすぐ下に出す (メニューバーの形。作者の依頼
// 「クリックした位置のすぐ近くにメニューが現れる方が操作しやすい」)。0.995 までは CSS で窓の右上に固定していたので、広い窓では
// 左寄りのボタンから遠く離れた所に開いた。左端はボタンの左端にそろえ、窓の右へはみ出すときはボタンの右端にそろえる (それでも
// はみ出せば窓の中へ寄せる)。高さは窓の下端まで。ボタンが見えていないとき (隠れた・畳んだ) は CSS の既定の位置に戻す。
// 欄を出した (hidden を外した) 後に呼ぶ (幅を測るため)。開いている間に窓の大きさが変わったら、置き直す
// 【変更 0.3753】位置は CSS のアンカー配置 (anchor-name・position-anchor・position-area。Chrome・Edge 125 から) で決める (新しい書き方の
// 2 回目の K1)。ここはボタンと欄を名前で結び、.qd-anchored を付けるだけ。置き方 (ボタンの下・左端をそろえる・はみ出すなら右端をそろえる・
// それでもはみ出すなら窓の真ん中) と高さは 60-touch-ui.css の末尾。0.3752 までは位置と幅を測って style に書き、窓の大きさが変わるたびに
// 測り直していた。窓が狭くなってボタンが隠れたときだけ、CSS の既定の位置に戻す (結んだボタンが見えないと、アンカー配置は効かないため)
const anchoredPops = new Map<HTMLElement, HTMLElement>();
// 開いた欄を、押したボタンの下に CSS の anchor で結ぶ (ボタンが見えなければ既定の位置)
export function anchorPop(pop: HTMLElement, btn: HTMLElement | null) {
  const old = anchoredPops.get(pop);
  if (old && old !== btn) old.style.removeProperty('anchor-name');
  if (!btn || !btn.isConnected || !btn.getClientRects().length) {
    pop.classList.remove('qd-anchored');
    pop.style.removeProperty('position-anchor');
    anchoredPops.delete(pop);
    if (!anchoredPops.size) window.removeEventListener('resize', reanchorPops);
    return;
  }
  if (!anchoredPops.size) window.addEventListener('resize', reanchorPops);
  anchoredPops.set(pop, btn);
  const name = '--qd-anchor-' + (pop.id || 'pop');
  btn.style.setProperty('anchor-name', name);
  pop.style.setProperty('position-anchor', name);
  pop.classList.add('qd-anchored');
}
function reanchorPops() {   // 開いている欄の付け直し (閉じた欄は外し、ボタンが見えなくなった欄はボタンから離す)
  for (const [pop, btn] of Array.from(anchoredPops)) {
    if (pop.hidden || !pop.isConnected) { anchoredPops.delete(pop); btn.style.removeProperty('anchor-name'); continue; }
    if (!btn.isConnected || !btn.getClientRects().length) anchorPop(pop, null);
  }
  if (!anchoredPops.size) window.removeEventListener('resize', reanchorPops);
}
// =================================================================================================
// 【追加 0.1244】ツールバーから開く欄 (⚙ 設定・「…」その他・印刷) をブラウザのポップオーバー (popover="auto") にする (検討 modern-js-1206 の H1)。
// 最前面 (top layer) に出るので z-index の取り合いが要らない。外を押したとき・Esc・ほかの欄を開いたときに閉じるのはブラウザがする
// (0.1243 までは欄ごとに document の pointerdown と Esc の keydown を自前で見ていた)。Esc で閉じると、開く前にフォーカスのあった所
// (押したボタン) へ戻る。開いているかは今までどおり hidden で見る (ほかの所が pop.hidden を見るため)。ブラウザが閉じたときは toggle で
// hidden を戻し、onClosed (ボタンの aria-expanded などを戻す欄ごとの閉じる処理) を呼ぶ。
// ボタンを popoverTargetElement にして、ボタンを押したときに「外を押した」扱いで閉じてすぐ開き直すのを防ぐ。ボタンの click では
// preventDefault して、開け閉めは今までどおり欄ごとの処理でする (ブラウザの開け閉めと二重にしない)
export function initPop(pop: HTMLElement, btn: HTMLElement, onClosed: () => void) {
  pop.popover = 'auto';
  (btn as HTMLButtonElement).popoverTargetElement = pop;
  btn.addEventListener('click', e => e.preventDefault());
  pop.addEventListener('toggle', e => {
    if ((e as ToggleEvent).newState === 'closed' && !pop.hidden) onClosed();
  });
}
/** 欄を出す (hidden を外して最前面に)。出ているときは何もしない */
export function showPop(pop: HTMLElement, btn: HTMLElement | null) {
  pop.hidden = false;
  if (!pop.matches(':popover-open')) {
    try { (pop.showPopover as (o?: { source?: HTMLElement }) => void).call(pop, btn ? { source: btn } : undefined); }
    catch (e) { ignored('文書から外れているときなど。hidden を外したので、最前面でないだけで出る', e); }
  }
}
/** 欄を閉じる。フォーカスが欄の中にあれば、ブラウザが開く前の所へ戻す (欄ごとの処理がその後で好きな所へ移してよい) */
export function hidePop(pop: HTMLElement) {
  pop.hidden = true;
  if (pop.matches(':popover-open')) pop.hidePopover();
}
// =================================================================================================
// 【追加 0.1245】全面の窓 (ヘルプ・信憑性確認・検査の印・成果品の地図・本文で探す・読み取り結果・納品の比べ合わせ) は <dialog> にして、
// 開くときに showModal () する (検討 modern-js-1206 の H2)。最前面 (top layer) に出て、裏の画面はブラウザが操作できなくする (inert)。
// 読み上げソフトにも、窓の外を読まないことが伝わる。開いているかは今までどおり各窓の style.display・hidden で決め、それに合わせて
// modalShow・modalHide を呼ぶ (先に呼んでから、窓の中へフォーカスを移す)。
// Esc は今までどおり各窓の keydown が閉じる。ブラウザの閉じる働き (cancel) とで 2 回閉じないよう、窓が開いている間の Esc の keydown は
// 最後 (window の泡の段) で取り消す。それでもブラウザが閉じたとき (close) は、窓の閉じる処理を呼んで見た目と合わせる
export function modalShow(el: HTMLElement) {
  if (el instanceof HTMLDialogElement && !el.open && el.isConnected) {
    try { el.showModal(); } catch (e) { ignored('開けないときは最前面でないだけで、そのまま出る', e); }
  }
}
export function modalHide(el: HTMLElement) {   // 窓を閉じる (閉じたときにブラウザが戻したフォーカスは外す)
  if (!(el instanceof HTMLDialogElement) || !el.open) return;
  // ブラウザは閉じたとき、開く前にフォーカスのあった所へ必ず戻す。フォーカスをどこへ戻すかは今までどおり各窓の閉じる処理が決める
  // (マウスで開け閉めしたときはボタンへ戻さない、など。0.1048 の #20) ので、窓の中にあったフォーカスは一度外す
  const before = document.activeElement;
  el.close();
  if (before && el.contains(before) && document.activeElement !== before && document.activeElement instanceof HTMLElement) document.activeElement.blur();
}
/** isOpen: 窓の見た目が開いているか。close: 窓の閉じる処理 (見た目を閉じ、modalHide を呼ぶ) */
export function initModal(el: HTMLElement, isOpen: () => boolean, close: () => void) {
  el.classList.add('qd-modal');
  el.addEventListener('cancel', e => e.preventDefault());
  el.addEventListener('close', () => { if (isOpen()) close(); });
}
/** 【追加 0.1261】一覧を開いている選択欄 (0.1251 の appearance: base-select) の中のキーか。一覧を開くとフォーカスは行 (option) に移る */
function inOpenPicker(t: EventTarget | null): boolean {
  const sel = t instanceof Element ? t.closest('select') : null;
  if (!sel) return false;
  try { return sel.matches(':open'); } catch { return false; }   // :open を知らないブラウザは一覧をページの外に出すので、キーも来ない
}
/** 【追加 0.1261】開いている全面の窓 (<dialog> の showModal) のうち一番上のもの。フォーカスのある窓、無ければ後のもの */
function topModal(): HTMLDialogElement | null {
  const open = Array.from(document.querySelectorAll('dialog')).filter(d => d.matches(':modal'));
  return open.find(d => d.contains(document.activeElement)) ?? open[open.length - 1] ?? null;
}
if (typeof window !== 'undefined') {
  // 【追加 0.1261】一覧を開いている選択欄のキー (↑↓・Enter・Space・Esc・文字) は一覧に任せ、アプリのどのキー操作にも渡さない (0.1261 のレビューの R2)。
  // 0.1251 からは一覧の行にフォーカスがあり、全体のキー操作が SELECT の中と見分けられず、→・Space で裏のファイルが送られ、
  // Esc で一覧ではなく本文で探すなどの窓ごと閉じた。いちばん先 (window の capture) で止める。一覧の動きはブラウザの既定なので止まらない
  window.addEventListener('keydown', e => { if (inOpenPicker(e.target)) e.stopImmediatePropagation(); }, true);
  window.addEventListener('keydown', e => {
    if (e.key === 'Escape' && document.querySelector('dialog.qd-modal[open]')) e.preventDefault();
  });
}
const TOAST_MAX = 5;   // 【追加 0.5021】一度に並べる知らせの数 (R3)
// エラーや警告をユーザーに通知するトースト関数
export function showToast(message: string, type = 'error') {
  // コンテナがなければ作成
  let container = document.getElementById('toast-container');
  if (!container) {
    container = document.createElement('div');
    container.id = 'toast-container';
    // 【追加 0.903】読み上げソフトにも届ける (0.877 のレビューの K11)。0.902 までは 4 秒で消える絵だけだった
    container.setAttribute('role', 'status');
    container.setAttribute('aria-live', 'polite');
    container.style.cssText = 'position: fixed; top: 20px; left: 50%; transform: translateX(-50%); z-index: 10000; display: flex; flex-direction: column; gap: 10px; pointer-events: none;';
    document.body.appendChild(container);
  }
  // 【追加 0.1261】全面の窓 (<dialog>) を開いているあいだは、その窓の中に出す (0.1261 のレビューの R1)。0.1260 までは body に出したので
  // 窓 (最前面) の下に隠れて見えず、0.1245 からは裏が inert になるので読み上げソフトにも届かなかった (本文で探すの結果を押したとき・
  // 検査の印の一覧で CSV を読んだときなど)
  {
    const host = topModal() ?? document.body;
    if (container.parentElement !== host) host.appendChild(container);
  }
  // 【追加 0.1048】知らせはツールバー (とパンくず) の下に出す。0.1047 までは画面の上から 20px で、狭い窓ではツールバーのボタンに重なった (#18)
  {
    const tb = document.getElementById('toolbar');
    const r = tb?.getClientRects().length ? tb.getBoundingClientRect() : null;
    container.style.top = (r && r.bottom > 0 ? Math.round(r.bottom) + 8 : 20) + 'px';
  }
  // 【追加 0.5021】同じ知らせが出ている間は重ねない。並べるのは TOAST_MAX 個までにし、超えたら古いものから消す (91 回目のレビュー R3)。
  //   0.5001 までは呼ばれた数だけ重ね、続けて何千も呼ばれると画面の上を埋め、1 つ足すたびに上の位置の計算で配置を計算し直した
  for (const t of Array.from(container.children) as HTMLElement[]) {
    if (t.textContent === message && t.dataset.type === type && !t.dataset.gone) return;
  }
  {
    const live = (Array.from(container.children) as HTMLElement[]).filter(t => !t.dataset.gone);
    for (let k = 0; k <= live.length - TOAST_MAX; k++) { live[k].dataset.gone = '1'; live[k].remove(); }
  }
  // トースト要素の作成
  const toast = document.createElement('div');
  toast.dataset.type = type;
  // エラーは赤、警告はオレンジ。【変更 0.1971】警告の橙を濃く (白い字との差 5.5:1。0.1970 までの #f57c00 は 2.7:1)
  const bgColor = type === 'error' ? '#d32f2f' : '#b34700';
  toast.style.cssText = `background: ${bgColor}; color: white; padding: 10px 20px; border-radius: 6px; box-shadow: 0 4px 10px rgba(0,0,0,0.3); font-size: 14px; font-weight: bold; opacity: 0; transition: opacity 0.3s;`;
  if (type === 'error') toast.setAttribute('role', 'alert');   // 【追加 0.903】失敗の知らせは、すぐ読み上げさせる (K11)
  toast.textContent = message;
  container.appendChild(toast);
  // フェードイン
  requestAnimationFrame(() => {
    toast.style.opacity = '1';
  });
  // 4秒後にフェードアウトして削除
  setTimeout(() => {
    toast.style.opacity = '0';
    toast.dataset.gone = '1';
    setTimeout(() => toast.remove(), 300);
  }, 4000);
}
// 【追加 0.1635】図の場所に出す知らせ (見出しと本文、class="gm-msg")。地図 (geo-map)・LandXML・柱状図が同じものをそれぞれ作っていた
export function noticeBox(host: HTMLElement, title: string, body: string): HTMLDivElement {
  const box = document.createElement('div');
  box.className = 'gm-msg';
  const h = document.createElement('div');
  h.className = 'gm-msg-title';
  h.textContent = title;
  const p = document.createElement('div');
  p.textContent = body;
  box.append(h, p);
  host.appendChild(box);
  return box;
}
