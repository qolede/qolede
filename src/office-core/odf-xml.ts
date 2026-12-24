// 【追加 0.854】OpenDocument の XML の小道具 (局所名で見る・長さ)。0.614〜0.824 は 20-ods.ts にあり、ods・odt・odp・グラフで分け合う。
// グラフ (odf-chart) が ods を読むと ods → odf-chart → ods の回り込みになるので、ほかの分野を読まないここに移した (ods が同じ名前で出し直す)。
// ---- XML の小道具 (局所名で見る) -----------------------------------------------------------------
/** 属性の値 (局所名で引く。接頭辞の付いた localName を返す DOM にも合わせる) */
export function odfAttr(el: Element | null | undefined, name: string): string | null {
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
export function odfLocalName(el: Element) {   // 要素の名前から接頭辞 (: まで) を除いたもの
  const n = el.localName || el.nodeName;
  const k = n.indexOf(':');
  return k >= 0 ? n.slice(k + 1) : n;
}
export function odfChildren(el: Element | Document | null | undefined, name?: string): Element[] {   // 子要素のうち名前が name のもの (name を渡さなければ全部)
  const out: Element[] = [];
  if (!el) return out;
  for (let c = el.firstElementChild; c; c = c.nextElementSibling) if (!name || odfLocalName(c) === name) out.push(c);
  return out;
}
export function odfChild(el: Element | Document | null | undefined, name: string): Element | null {   // 名前が name の最初の子要素 (無ければ null)
  if (!el) return null;
  for (let c = el.firstElementChild; c; c = c.nextElementSibling) if (odfLocalName(c) === name) return c;
  return null;
}
export function odfPath(el: Element | Document | null | undefined, ...names: string[]): Element | null {   // 名前を順にたどった先の要素 (途中で無ければ null)
  let e: Element | Document | null | undefined = el;
  for (const n of names) { e = odfChild(e, n); if (!e) return null; }
  return (e as Element) || null;
}
/** 子孫を深さ優先でたどって、名前の合うものを集める (getElementsByTagNameNS を使わない) */
export function odfDescendants(el: Element | null | undefined, name: string, out: Element[] = []): Element[] {
  if (!el) return out;
  for (let c = el.firstElementChild; c; c = c.nextElementSibling) {
    if (odfLocalName(c) === name) out.push(c);
    odfDescendants(c, name, out);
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
  if (!Number.isFinite(v)) return null;
  switch (m[2] || 'pt') {
    case 'in': return v * 96;
    case 'cm': return v * 96 / 2.54;
    case 'mm': return v * 96 / 25.4;
    case 'pc': return v * 16;
    case 'px': return v;
    default: return v * 96 / 72;
  }
}
export const pxToPt = (px: number) => px * 72 / 96;   // 画素を pt にする
