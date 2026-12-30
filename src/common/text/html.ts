// 【追加 0.547】自動でエスケープする html テンプレート。
//   html`<td>${値}</td>`  値は既定でエスケープする。配列は各要素を同じ規則でつなぐ。null・undefined は空、数は文字にする。
//   raw(文字列)           HTML として差し込むときだけ明示する。使う所は tests/unit/html-sinks.json の台帳に書く
//   setHtml(el, 結果)     結果を innerHTML に入れる。html か raw の結果しか受けないので、組み立てたただの文字列を渡せない
// ほかの分野を import しない。

/* エスケープ済みの HTML。ただの文字列と型で区別する */
export class SafeHtml {
  readonly value: string;   // 【変更 0.3751】constructor の引数のプロパティをやめた (erasableSyntaxOnly、K6)
  constructor(value: string) { this.value = value;}
  toString() { return this.value; }   // HTML の字
}
export type HtmlValue = string | number | null | undefined | SafeHtml | readonly HtmlValue[];   // html`…` に差し込める値

// 0.546 までは app/00-prelude.ts にあった (中身は同じ)。文字列でない値は空にする
// 【変更 0.2141】消す文字が無ければそのまま返し、あれば 1 回の置き換えで直す (44 回目のレビュー、速さ)。0.2140 までは 5 回置き換え、
//   写真 3 万枚の成果品を開くとき (写真ごとの属性の HTML) に 0.3 秒かかった (1/5〜1/6 に)。結果の文字は同じ
const HTML_SPECIAL = /[&<>"']/, HTML_SPECIAL_ALL = /[&<>"']/g;
const HTML_ENTITY: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export function escapeHtml(str: unknown) {   // HTML の特殊文字を書き換える (文字列でなければ空)
  if (typeof str !== 'string') return '';
  return HTML_SPECIAL.test(str) ? str.replace(HTML_SPECIAL_ALL, c => HTML_ENTITY[c]) : str;
}
// 【追加 0.1674】要素を作り、class と文字を入れる (cls・txt は空なら入れない)。0.1673 までは office-core/prelude にあり、画面の側には
//   同じ働きの小道具 (el・mk) が 15 か所に写してあった (うち 7 つは引数の順が文字・class)。中身は office-core/common/prelude のものと同じ
export function htmlEl<K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string | null, txt?: string | null): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (txt !== undefined && txt !== null) e.textContent = txt;
  return e;
}
// 【追加 0.1733】押しボタン (type=button) を作り、文字・title・押したときの働きを入れる (title は空なら入れない)。0.1732 までは地図の
//   mapButton (geo-map) のほか、木の表示 (data-show)・格子 (grid-view)・点群 (point-view)・Shapefile の 3D に同じ働きの小道具が写してあった
export function htmlButton(label: string, title: string, onClick: () => void): HTMLButtonElement {
  const b = document.createElement('button');
  b.type = 'button'; b.textContent = label;
  if (title) b.title = title;
  b.addEventListener('click', onClick);
  return b;
}
/* 【追加 0.2281】ボタン・チェックなど自分で Enter・Space を受ける部品の Enter・Space を、画面の共通のキー (送りなど) に渡さない。
 *  0.2261 までは同じ 1 行 (keydown で Enter・Space なら stopPropagation) が状態の欄・ツールバー・起動画面の 7 か所に写してあった (48 回目のレビュー RF1。base/busy は何も読まない決まりなので、そこだけは自分で書く) */
export function keepOwnKeys(el: EventTarget): void {
  el.addEventListener('keydown', e => { const k = (e as KeyboardEvent).key; if (k === 'Enter' || k === ' ') e.stopPropagation(); });
}
// 【追加 0.1971】設定の行 (.set-row の見出し .set-label と値 .set-value) の選ぶ欄・入力欄に、見出しの字を名前として付ける。印刷の欄・写真台帳の欄は
//   文字で組み立てるので、選ぶ欄に名前が無く、読み上げソフトは「用紙」「向き」などを読めなかった (<label> で包んだもの・名前のあるものはそのまま)
export function nameRowControls(root: ParentNode): void {   // 設定の行の入力部品のうち名前の無いものに、行の見出しの文字を aria-label として付ける
  for (const r of root.querySelectorAll('.set-row')) {
    const name = (r.querySelector('.set-label')?.textContent || '').trim();
    if (!name) continue;
    for (const c of r.querySelectorAll<HTMLElement>('.set-value select, .set-value input:not([type="checkbox"]):not([type="radio"]):not([type="hidden"])')) {
      if (c.closest('label') || c.hasAttribute('aria-label') || c.hasAttribute('aria-labelledby')) continue;
      c.setAttribute('aria-label', name);
    }
  }
}
function piece(v: HtmlValue): string {   // テンプレートの値 1 つを HTML の文字列にする (SafeHtml はそのまま)
  if (v === null || v === undefined) return '';
  if (v instanceof SafeHtml) return v.value;
  if (typeof v === 'number') return String(v);
  if (typeof v === 'string') return escapeHtml(v);
  return v.map(piece).join('');
}
export function html(strings: TemplateStringsArray, ...values: HtmlValue[]): SafeHtml {   // テンプレートリテラルから安全な HTML を作る (値は書き換えて入れる)
  let s = strings[0];
  for (let i = 0; i < values.length; i++) s += piece(values[i]) + strings[i + 1];
  return new SafeHtml(s);
}
/* HTML としてそのまま差し込む。中身が安全だと分かっている所だけで使う */
export function raw(s: string): SafeHtml { return new SafeHtml(s); }
export function setHtml(el: Element, h: SafeHtml) {   // 要素の中身を SafeHtml にする
  el.innerHTML = h.value;
}
