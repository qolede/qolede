// 【追加 0.854】OpenDocument の XML の小道具 (局所名で見る・長さ)。0.614〜0.824 は 20-ods.ts にあり、ods・odt・odp・グラフで分け合う。
// グラフ (23-chart) が 20-ods を読むと 20-ods → 23-chart → 20-ods の回り込みになるので、ほかの分野を読まないここに移した (20-ods が同じ名前で出し直す)。
// ---- XML の小道具 (局所名で見る) -----------------------------------------------------------------
/** 属性の値 (局所名で引く。接頭辞の付いた localName を返す DOM にも合わせる) */
export function oa(el: Element | null | undefined, name: string): string | null {
  if (!el || !el.attributes) return null;
  const a = el.attributes;
  for (let i = 0; i < a.length; i++) {
    let ln = a[i].localName || a[i].name;
    const k = ln.indexOf(':');
    if (k >= 0) ln = ln.slice(k + 1);
    if (ln === name) return a[i].value;
  }
  return null;
}
export function ln(el: Element) {
  const n = el.localName || el.nodeName;
  const k = n.indexOf(':');
  return k >= 0 ? n.slice(k + 1) : n;
}
export function okids(el: Element | Document | null | undefined, name?: string): Element[] {
  const out: Element[] = [];
  if (!el) return out;
  for (let c = el.firstElementChild; c; c = c.nextElementSibling) if (!name || ln(c) === name) out.push(c);
  return out;
}
export function okid(el: Element | Document | null | undefined, name: string): Element | null {
  if (!el) return null;
  for (let c = el.firstElementChild; c; c = c.nextElementSibling) if (ln(c) === name) return c;
  return null;
}
export function opath(el: Element | Document | null | undefined, ...names: string[]): Element | null {
  let e: Element | Document | null | undefined = el;
  for (const n of names) { e = okid(e, n); if (!e) return null; }
  return (e as Element) || null;
}
/** 子孫を深さ優先でたどって、名前の合うものを集める (getElementsByTagNameNS を使わない) */
export function odesc(el: Element | null | undefined, name: string, out: Element[] = []): Element[] {
  if (!el) return out;
  for (let c = el.firstElementChild; c; c = c.nextElementSibling) {
    if (ln(c) === name) out.push(c);
    odesc(c, name, out);
  }
  return out;
}

// ---- 長さ ----------------------------------------------------------------------------------------
/** ODF の長さ (in・cm・mm・pt・pc・px) → px (96 dpi)。読めなければ null */
export function odfLenPx(s: string | null | undefined): number | null {
  if (!s) return null;
  const m = /^\s*(-?[\d.]+(?:[eE][-+]?\d+)?)\s*(in|cm|mm|pt|pc|px)?\s*$/.exec(s);
  if (!m) return null;
  const v = Number(m[1]);
  if (!isFinite(v)) return null;
  switch (m[2] || 'pt') {
    case 'in': return v * 96;
    case 'cm': return v * 96 / 2.54;
    case 'mm': return v * 96 / 25.4;
    case 'pc': return v * 16;
    case 'px': return v;
    default: return v * 96 / 72;
  }
}
export const pxToPt = (px: number) => px * 72 / 96;
