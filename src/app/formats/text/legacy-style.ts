// 【追加 0.17113】古い HTML の見た目の属性をスタイルに直す (html-page から分けた。古い Kindle の本 formats/ebook/mobi-read も使う)
// 古い書き方の font の size (1〜7) の大きさ
const FONT_SIZES = ['', 'x-small', 'small', 'medium', 'large', 'x-large', 'xx-large', 'xxx-large'];
const COLOR = /^(#[0-9a-f]{3,8}|[a-z]{3,20})$/i;
/* 消毒の前に、古い書き方の見た目の属性を style・id に直す (消毒は bgcolor・font・border などを通さない) */
export function legacyToStyle(from: Element) {
  const d = from.ownerDocument;
  // 要素の style の前に宣言 s を足す (元の宣言が後ろなので元の指定が勝つ)
  const addStyle = (e: Element, s: string) => { const o = e.getAttribute('style') || ''; e.setAttribute('style', s + (o ? ';' + o : '')); };
  const all = [from].concat(Array.from(from.getElementsByTagName('*')));
  for (const e of all) {
    const tag = e.localName.toLowerCase();
    const bg = (e.getAttribute('bgcolor') || '').trim();
    if (bg && COLOR.test(bg)) addStyle(e, 'background-color:' + bg);
    if (tag === 'body') {
      const t = (e.getAttribute('text') || '').trim();
      if (t && COLOR.test(t)) addStyle(e, 'color:' + t);
    }
    if (tag === 'a' && e.getAttribute('name') && !e.getAttribute('id')) e.setAttribute('id', e.getAttribute('name') as string);
    if (tag === 'table') {
      const b = parseInt(e.getAttribute('border') || '', 10);
      const pad = parseInt(e.getAttribute('cellpadding') || '', 10);
      const sp = parseInt(e.getAttribute('cellspacing') || '', 10);
      if (b > 0) addStyle(e, 'border:' + Math.min(b, 20) + 'px outset #999');
      if (sp >= 0) addStyle(e, 'border-spacing:' + Math.min(sp, 50) + 'px');
      for (const c of Array.from(e.querySelectorAll('td, th'))) {
        if (c.closest('table') !== e) continue;   // 入れ子の表のセルは、その表の属性で
        if (b > 0) addStyle(c, 'border:1px inset #999');
        if (pad >= 0) addStyle(c, 'padding:' + Math.min(pad, 50) + 'px');
      }
      if (e.getAttribute('align') && /^(center)$/i.test(e.getAttribute('align') as string)) addStyle(e, 'margin-inline:auto');
    }
    if (tag === 'font') {
      const st: string[] = [];
      const c = (e.getAttribute('color') || '').trim();
      if (c && COLOR.test(c)) st.push('color:' + c);
      const sz = (e.getAttribute('size') || '').trim();
      const n = /^[+-]\d$/.test(sz) ? 3 + parseInt(sz, 10) : parseInt(sz, 10);
      if (n >= 1) st.push('font-size:' + FONT_SIZES[Math.min(7, n)]);
      const face = (e.getAttribute('face') || '').replace(/["';{}<>\\]/g, '').trim();
      if (face) st.push('font-family:' + face.split(',').map(s => '"' + s.trim() + '"').join(','));
      const span = d.createElementNS('http://www.w3.org/1999/xhtml', 'span');
      if (st.length) span.setAttribute('style', st.join(';'));
      while (e.firstChild) span.appendChild(e.firstChild);
      if (e.parentNode) e.parentNode.replaceChild(span, e);
    }
  }
}
