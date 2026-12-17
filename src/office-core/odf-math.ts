// =================================================================================================
// 【追加 0.855】OpenDocument の数式 (MathML) を描く
//
// 数式は単独のファイル (.odf・.otf・.fodf) と、ods・odt・odp に埋め込まれた部品 (Object N/content.xml) の 2 通りで来る。
// 中身は MathML (LibreOffice は math:math を根に、StarMath の元の式を annotation に添えて書く)。描くのは WEB ブラウザの
// MathML (Edge・Chrome 109 以降は標準で描く)。同梱のライブラリは増やさない。
// 安全のため、MathML は許した要素と属性だけを写して作り直す (スクリプト・リンク・外の読み込み・スタイルは写さない)。
//   ・埋め込み: 作り直した MathML を SVG の foreignObject に入れて画像 (Blob URL) にし、各形式の今の画像の置き方に乗せる。
//   ・単独のファイル: 作り直した MathML の要素を用紙 1 枚の上にそのまま置く (大きさは中身なり)。
// MathML Core に無い mfenced は、かっこの mo と mrow に直す (Chrome 系は mfenced を描かない)。
// =================================================================================================
import { MATH_FIND_NODES, MFENCED_CHARS, ODT_DEPTH } from '../common/limits';
import { ignored } from '../common/ignore';
import { mediaFromBytes } from './prelude';
import { htmlEl } from '../common/html';   // 【変更 0.1674】0.1673 までは office-core/prelude
import { odfLocalName, odfAttr, odfChild, odfChildren } from './odf-xml';
import { chartImage, embeddedChart } from './odf-chart';
import type { OfficeMediaRef, OfficeUrls, OfficeZip } from './prelude';
import type { DocProps } from './cfb';

const MATHML_NS = 'http://www.w3.org/1998/Math/MathML';
const TAGS = new Set(['math', 'mrow', 'mi', 'mn', 'mo', 'ms', 'mtext', 'mspace', 'msub', 'msup', 'msubsup', 'mfrac', 'msqrt', 'mroot', 'munder', 'mover', 'munderover',
  'mtable', 'mtr', 'mtd', 'mstyle', 'mpadded', 'mphantom', 'merror', 'mmultiscripts', 'mprescripts', 'none', 'semantics', 'menclose', 'mfenced', 'mlabeledtr']);
const ATTRS = new Set(['mathvariant', 'display', 'stretchy', 'fence', 'separator', 'lspace', 'rspace', 'linethickness', 'accent', 'accentunder', 'displaystyle', 'scriptlevel',
  'columnalign', 'rowalign', 'columnspan', 'rowspan', 'mathsize', 'mathcolor', 'mathbackground', 'width', 'height', 'depth', 'symmetric', 'largeop', 'movablelimits',
  'minsize', 'maxsize', 'form', 'notation', 'columnlines', 'rowlines', 'frame', 'columnspacing', 'rowspacing', 'voffset', 'numalign', 'denomalign', 'bevelled']);
// 値として許す形 (色・長さ・語。url( や式の文字を通さない)
const SAFE_VALUE = /^[#\w.%+\- ]{0,64}$/;

/** 許した要素と属性だけで作り直した MathML の木 (DOM に依らない形)。読めなければ null */
export interface MNode { tag: string; attrs: [string, string][]; kids: (MNode | string)[]; }
// MathML を、許した要素と属性だけで作り直す (DOM に依らない木にする)。semantics は式そのものだけを残す
export function cleanMath(root: Element): MNode | null {
  // MathML の要素を、決まった要素・属性だけの木にする (知らない要素・深すぎる所は null。semantics は式の部分だけ)
  const walk = (e: Element, depth: number): MNode | null => {
    if (depth > ODT_DEPTH) return null;
    let tag = odfLocalName(e);
    if (!TAGS.has(tag)) return null;
    // semantics は最初の子 (式そのもの) だけ。annotation (StarMath の元の式) は描かない
    if (tag === 'semantics') { const first = Array.from(e.children).find(c => odfLocalName(c) !== 'annotation' && odfLocalName(c) !== 'annotation-xml'); return first ? walk(first, depth + 1) : null; }
    const attrs: [string, string][] = [];
    for (let i = 0; i < e.attributes.length; i++) {
      let n = e.attributes[i].localName || e.attributes[i].name;
      const k = n.indexOf(':'); if (k >= 0) n = n.slice(k + 1);
      const v = e.attributes[i].value;
      if (ATTRS.has(n) && SAFE_VALUE.test(v)) attrs.push([n, v]);
    }
    const kids: (MNode | string)[] = [];
    for (let c = e.firstChild; c; c = c.nextSibling) {
      if (c.nodeType === 3) { const t = c.nodeValue || ''; if (t.trim() || /^(mi|mn|mo|ms|mtext)$/.test(tag)) kids.push(t); }
      else if (c.nodeType === 1) { const m = walk(c as Element, depth + 1); if (m) kids.push(m); }
    }
    if (tag === 'mfenced') {
      // <mfenced open="(" close=")" separators=","> a b </mfenced> → <mrow><mo>(</mo> a <mo>,</mo> b <mo>)</mo></mrow>
      // 【修正 0.900】open・close・separators は要素から直に読む。0.887 までは許した属性 (attrs) から引いたが、この 3 つは許した名前に無く、
      // [ { | も許した値の形に合わないので、いつも既定の ( ) , になり、角括弧・波括弧・絶対値の縦線が全部丸括弧で出た (0.877 のレビュー R8)。
      // 値は <mo> の中の文字として入れるだけ (書き出すときに escText で逃がす) なので、長さだけ切る。「書かれていて空」は括弧なし・区切りなし
      const get = (n: string, d: string) => {
        for (let i = 0; i < e.attributes.length; i++) {
          let an = e.attributes[i].localName || e.attributes[i].name;
          const k = an.indexOf(':'); if (k >= 0) an = an.slice(k + 1);
          if (an === n) return Array.from(e.attributes[i].value).slice(0, MFENCED_CHARS).join('');
        }
        return d;
      };
      const open = get('open', '(').trim(), close = get('close', ')').trim(), seps = Array.from(get('separators', ',').replace(/\s+/g, ''));
      const out: (MNode | string)[] = [];
      if (open) out.push({ tag: 'mo', attrs: [['fence', 'true']], kids: [open] });
      kids.filter(k => typeof k !== 'string').forEach((k, i, arr) => { out.push(k); if (i < arr.length - 1 && seps.length) out.push({ tag: 'mo', attrs: [['separator', 'true']], kids: [seps[Math.min(i, seps.length - 1)]] }); });
      if (close) out.push({ tag: 'mo', attrs: [['fence', 'true']], kids: [close] });
      return { tag: 'mrow', attrs: [], kids: out };
    }
    return { tag, attrs, kids };
  };
  return walk(root, 0);
}
const escText = (s: string) => s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
const escAttr = (s: string) => escText(s).replaceAll('"', '&quot;');
export function mathString(m: MNode): string {
  const attrs = m.attrs.map(([k, v]) => ' ' + k + '="' + escAttr(v) + '"').join('') + (m.tag === 'math' ? ' xmlns="' + MATHML_NS + '"' : '');
  return '<' + m.tag + attrs + '>' + m.kids.map(k => typeof k === 'string' ? escText(k) : mathString(k)).join('') + '</' + m.tag + '>';
}
export function mathDom(m: MNode): Element {
  const e = document.createElementNS(MATHML_NS, m.tag);
  for (const [k, v] of m.attrs) e.setAttribute(k, v);
  for (const k of m.kids) e.appendChild(typeof k === 'string' ? document.createTextNode(k) : mathDom(k));
  return e;
}
/** office:document-content (または math:math を根にした文書) から数式を探す */
export function findMath(doc: Document | Element): Element | null {
  const root = 'documentElement' in doc ? doc.documentElement : doc;
  if (odfLocalName(root) === 'math') return root;
  const stack: Element[] = [root];
  let n = 0;
  while (stack.length && n++ < MATH_FIND_NODES) {
    const e = stack.pop() as Element;
    if (odfLocalName(e) === 'math') return e;
    for (let c = e.lastElementChild; c; c = c.previousElementSibling) stack.push(c);
  }
  return null;
}
/** 式のおおよその大きさ (文字の大きさを 1 とした高さ・幅)。枠に収まる文字の大きさを決めるのに使う */
function mathExtent(m: MNode | string, depth = 0): { h: number; w: number } {
  if (typeof m === 'string') return { h: 1.2, w: Math.max(0.3, Array.from(m.trim()).length * 0.62) };
  if (depth > ODT_DEPTH) return { h: 1.2, w: 1 };
  const k = m.kids.map(x => mathExtent(x, depth + 1));
  const sum = (a: { w: number }[]) => a.reduce((t, x) => t + x.w, 0);
  const maxH = (a: { h: number }[]) => a.reduce((t, x) => Math.max(t, x.h), 1.2);
  switch (m.tag) {
    case 'mfrac': return { h: (k[0] ? k[0].h : 1) + (k[1] ? k[1].h : 1) + 0.3, w: Math.max(k[0] ? k[0].w : 1, k[1] ? k[1].w : 1) + 0.4 };
    case 'msqrt': return { h: maxH(k) + 0.25, w: sum(k) + 1 };
    case 'mroot': return { h: (k[0] ? k[0].h : 1) + 0.25, w: (k[0] ? k[0].w : 1) + 1.2 };
    case 'msup': case 'msub': return { h: (k[0] ? k[0].h : 1) + 0.35, w: (k[0] ? k[0].w : 1) + (k[1] ? k[1].w * 0.7 : 0) };
    case 'msubsup': return { h: (k[0] ? k[0].h : 1) + 0.7, w: (k[0] ? k[0].w : 1) + Math.max(k[1] ? k[1].w : 0, k[2] ? k[2].w : 0) * 0.7 };
    case 'munder': case 'mover': return { h: (k[0] ? k[0].h : 1) + (k[1] ? k[1].h * 0.7 : 0), w: Math.max(k[0] ? k[0].w : 1, k[1] ? k[1].w * 0.7 : 0) };
    case 'munderover': return { h: (k[0] ? k[0].h * 1.4 : 1.6) + (k[1] ? k[1].h * 0.7 : 0) + (k[2] ? k[2].h * 0.7 : 0), w: Math.max(k[0] ? k[0].w * 1.4 : 1.4, (k[1] ? k[1].w : 0) * 0.7, (k[2] ? k[2].w : 0) * 0.7) };
    case 'mtable': return { h: k.reduce((t, x) => t + x.h, 0) + 0.2 * k.length, w: k.reduce((t, x) => Math.max(t, x.w), 1) };
    case 'mtr': case 'mlabeledtr': return { h: maxH(k), w: sum(k) + 0.6 * k.length };
    case 'mo': return { h: 1.2, w: sum(k) + 0.45 };
    default: return { h: maxH(k), w: sum(k) };
  }
}
/** 数式の SVG (foreignObject に MathML)。大きさは枠の大きさ。文字の大きさは、式のおおよその大きさが枠に収まるように決める */
export function mathSvg(m: MNode, w: number, hgt: number) {
  w = Math.max(20, w || 300); hgt = Math.max(16, hgt || 60);
  const math = mathString(m.tag === 'math' ? m : { tag: 'math', attrs: [], kids: [m] });
  const ext = mathExtent(m);
  const fontPx = Math.max(6, Math.min(48, hgt * 0.92 / ext.h, w * 0.96 / ext.w));
  return '<svg xmlns="http://www.w3.org/2000/svg" width="' + w + '" height="' + hgt + '" viewBox="0 0 ' + w + ' ' + hgt + '"><foreignObject x="0" y="0" width="' + w + '" height="' + hgt + '">' +
    '<div xmlns="http://www.w3.org/1999/xhtml" style="width:' + w + 'px;height:' + hgt + 'px;display:flex;align-items:center;justify-content:center;font-size:' + fontPx.toFixed(1) + 'px;color:#000">' + math + '</div></foreignObject></svg>';
}
/** 埋め込みの数式を読む (Object N/content.xml、またはフラット XML の中の office:document) */
async function embeddedMath(obj: Element, z: OfficeZip | null): Promise<MNode | null> {
  const inline = odfChild(obj, 'document') || odfChildren(obj).find(c => odfLocalName(c) === 'math') || null;
  if (inline) { const m = findMath(inline); return m ? cleanMath(m) : null; }
  const href = (odfAttr(obj, 'href') || '').replace(/^\.\//, '').replace(/\/$/, '');
  if (!href || !z || /^[a-z][a-z0-9+.-]*:/i.test(href) || /\.\./.test(href)) return null;
  try {
    const content = await z.xml(href + '/content.xml');
    const m = content ? findMath(content) : null;
    return m ? cleanMath(m) : null;
  } catch (e) { ignored('読めない埋め込みの数式は代わりの枠にする', e); return null; }
}
/** 埋め込みの部品 (グラフか数式) を画像にする。どちらでもなければ null */
export async function embeddedImage(obj: Element, z: OfficeZip | null, w: number, hgt: number, urls: OfficeUrls): Promise<OfficeMediaRef | null> {
  const c = await embeddedChart(obj, z);
  if (c) return chartImage(c, w, hgt, urls);
  const m = await embeddedMath(obj, z);
  if (m) return mediaFromBytes(new TextEncoder().encode(mathSvg(m, w, hgt)), urls, null);
  return null;
}

// ---- 単独の数式のファイル (.odf・.otf・.fodf) -----------------------------------------------------
// 数式 1 つを、用紙 1 枚の文書として出す (文書と同じ表示に乗る)
export function mathDoc(format: string, m: MNode, info: DocProps, destroy: () => void) {
  return {
    kind: 'word', format, info, pages: 0, stats: { formulas: 1 }, destroy,
    async render(host: HTMLElement) {
      const pg = htmlEl('section', 'ofd-page');
      pg.style.cssText = 'padding:40px 48px;box-sizing:border-box;width:794px;min-height:200px;background:#fff;font-size:24px;color:#000';
      const root = mathDom(m.tag === 'math' ? m : { tag: 'math', attrs: [], kids: [m] });
      root.setAttribute('display', 'block');
      pg.appendChild(root);
      host.appendChild(pg);
      this.pages = 1;
      return [{ el: pg }];
    }
  };
}
