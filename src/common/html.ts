// 【追加 0.547】自動でエスケープする html テンプレート。
//   html`<td>${値}</td>`  値は既定でエスケープする。配列は各要素を同じ規則でつなぐ。null・undefined は空、数は文字にする。
//   raw(文字列)           HTML として差し込むときだけ明示する。使う所は tests/unit/html-sinks.json の台帳に書く
//   setHtml(el, 結果)     結果を innerHTML に入れる。html か raw の結果しか受けないので、組み立てたただの文字列を渡せない
// ほかの分野を import しない。

/** エスケープ済みの HTML。ただの文字列と型で区別する */
export class SafeHtml {
  constructor(readonly value: string) {}
  toString() { return this.value; }
}
export type HtmlValue = string | number | null | undefined | SafeHtml | readonly HtmlValue[];

// 0.546 までは app/00-prelude.ts にあった (中身は同じ)。文字列でない値は空にする
export function escapeHtml(str: unknown) {
  if (typeof str !== 'string') return '';
  return str.replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}
function piece(v: HtmlValue): string {
  if (v === null || v === undefined) return '';
  if (v instanceof SafeHtml) return v.value;
  if (typeof v === 'number') return String(v);
  if (typeof v === 'string') return escapeHtml(v);
  return v.map(piece).join('');
}
export function html(strings: TemplateStringsArray, ...values: HtmlValue[]): SafeHtml {
  let s = strings[0];
  for (let i = 0; i < values.length; i++) s += piece(values[i]) + strings[i + 1];
  return new SafeHtml(s);
}
/** HTML としてそのまま差し込む。中身が安全だと分かっている所だけで使う */
export function raw(s: string): SafeHtml { return new SafeHtml(s); }
export function setHtml(el: Element, h: SafeHtml) {
  el.innerHTML = h.value;
}
