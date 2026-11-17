import { escapeHtml } from '../common/html';

      // =================================================================================================
// 【変更 0.298】アプリケーション全体を囲んでいた即時実行関数 ((function(global) { … })(window)) をやめ、
// ファイルごとのモジュールにした。モジュールの中の名前は外に漏れないので、囲む必要が無くなった。
// 外に出す名前は今までどおり window.EDelivViewer だけ (22-wiring)。global は window のこと。
export const global: any = window;
// =================================================================================================
// 【変更 0.108】サニタイザは EDelivViewer 名前空間へ移した (旧 window.safeSanitize)。
// 本体からは今までどおり safeSanitize という名前で呼べるよう、ここで束ねておく。
export const safeSanitize = (global.EDelivViewer && global.EDelivViewer.sanitize) ||
  function (h: unknown) { return escapeHtml(String(h == null ? '' : h)); };   // 【変更 0.515】サニタイザが無いときは、タグを正規表現で消さず全部を文字にする
// 【追加 0.542】Markdown の出力用 (許可の一覧が違う。common/sanitize.ts)
export const safeSanitizeMarkdown = (global.EDelivViewer && global.EDelivViewer.sanitizeMarkdown) ||
  function (h: unknown) { return escapeHtml(String(h == null ? '' : h)); };
// 【追加 0.542】style に入れる色の値を確かめる。#rgb・#rgba・#rrggbb・#rrggbbaa・rgb()・rgba()・hsl()・hsla() の数の形だけを通し、ほかは fallback にする
const N = '\\s*[0-9]+(?:\\.[0-9]+)?%?\\s*';
const CSS_COLOR = new RegExp('^(?:#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})|(?:rgb|hsl)a?\\(' + N + ',' + N + ',' + N + '(?:,' + N + ')?\\))$', 'i');
export function safeCssColor(v: unknown, fallback: string) { return typeof v === 'string' && CSS_COLOR.test(v.trim()) ? v.trim() : fallback; }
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
  const p = el.closest('button, a[href], summary, [role="button"], [role="link"], [role="menuitem"], [role="tab"]');
  if (!p || p !== el) return false;
  try { return el.matches(':focus-visible'); } catch (e) { return false; }
}
export function pageEl<T extends HTMLElement = HTMLElement>(id: string): T {
  const el = document.getElementById(id);
  if (!el) throw new Error('ページの部品 #' + id + ' が見つかりません。');
  return el as T;
}
// 【追加 0.387】あるはずの値を取り出す。無ければ、何が無いかを出す (0.386 までの ! の代わり)
export function must<T>(v: T | null | undefined, what: string): T {
  if (v === null || v === undefined) throw new Error(what + ' がありません。');
  return v;
}
// 【追加 0.439】先頭だけを切り出したバイト列の末尾に、書きかけの UTF-8 の字 (先頭バイトと、足りない続きのバイト)
// があれば落とす。文字コードの判定で、切った所が字の途中だと UTF-8 として読めず Shift_JIS と見誤ったため。
export function trimUtf8Tail(s: Uint8Array): Uint8Array {
  let i = s.length - 1, cont = 0;
  while (i >= 0 && cont < 3 && (s[i] & 0xC0) === 0x80) { i--; cont++; }
  if (i < 0) return s;
  const b = s[i];
  const need = b >= 0xF0 && b < 0xF8 ? 4 : b >= 0xE0 ? 3 : b >= 0xC0 ? 2 : 1;
  return need > 1 && cont + 1 < need ? s.subarray(0, i) : s;
}
export { escapeHtml };   // 【変更 0.547】中身は common/html.ts へ移した
// =================================================================================================
// 【追加 0.902】全面に重なる窓 (ヘルプ・信憑性確認の一覧・読み取り結果の一覧) が開いているか。これらは印刷・設定・「…」・倍率の
// パネルより上に出るので、開いているあいだは下のパネルが Esc を取らないようにする (0.877 のレビューの U10)
export function coveredByOverlay(): boolean {
  const shown = (id: string) => { const el = document.getElementById(id); return !!el && !el.hidden && getComputedStyle(el).display !== 'none'; };
  return shown('overlay-help') || shown('overlay-auth') || shown('overlay-readlog');
}
// エラーや警告をユーザーに通知するトースト関数
export function showToast(message: string, type = 'error') {
  // コンテナがなければ作成
  let container = document.getElementById('toast-container');
  if (!container) {
    container = document.createElement('div');
    container.id = 'toast-container';
    container.style.cssText = 'position: fixed; top: 20px; left: 50%; transform: translateX(-50%); z-index: 10000; display: flex; flex-direction: column; gap: 10px; pointer-events: none;';
    document.body.appendChild(container);
  }
  // トースト要素の作成
  const toast = document.createElement('div');
  const bgColor = type === 'error' ? '#d32f2f' : '#f57c00'; // エラーは赤、警告はオレンジ
  toast.style.cssText = `background: ${bgColor}; color: white; padding: 10px 20px; border-radius: 6px; box-shadow: 0 4px 10px rgba(0,0,0,0.3); font-size: 14px; font-weight: bold; opacity: 0; transition: opacity 0.3s;`;
  toast.textContent = message;
  container.appendChild(toast);
  // フェードイン
  requestAnimationFrame(() => {
    toast.style.opacity = '1';
  });
  // 4秒後にフェードアウトして削除
  setTimeout(() => {
    toast.style.opacity = '0';
    setTimeout(() => toast.remove(), 300);
  }, 4000);
}
