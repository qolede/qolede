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
import { MATH_FIND_NODES } from '../../common/limits';
import { takeResult, utf16Bytes, withKernels } from '../../common/wasm/kernels';
import { ignored } from '../../common/ignore';
import { elTree, mediaFromBytes } from '../common/prelude';
import { htmlEl } from '../../common/text/html';   // 【変更 0.1674】0.1673 までは office-core/prelude
import { odfLocalName, odfAttr, odfChild, odfChildren } from './xml';
import { chartImage, embeddedChart } from './chart';
import type { OfficeMediaRef, OfficeUrls, OfficeZip } from '../common/prelude';
import type { DocProps } from '../common/cfb';

const MATHML_NS = 'http://www.w3.org/1998/Math/MathML';
/* 許した要素と属性だけで作り直した MathML の木 (DOM に依らない形)。読めなければ null */
export interface MNode { tag: string; attrs: [string, string][]; kids: (MNode | string)[]; }
// 【変更 0.11212】MathML を許した要素・属性だけで作り直す所 (mfenced をかっこの mo と mrow に直すことも) は rust/kernels/src/office/odf/math.rs の odf_math_clean。
//   ここは math 要素を elTree にして渡し、返った木を受けるだけ。0.11211 までの TypeScript は tests/unit/ref/odf-math-ts.ts
export function cleanMath(root: Element): MNode | null {
  const text = elTree(root).join('');
  return withKernels((k, put) => {
    const t = put(utf16Bytes(text));
    k.odf_math_clean(t.ptr, text.length);
    return JSON.parse(new TextDecoder().decode(takeResult(k))) as MNode | null;
  });
}
// 【変更 0.11213】MathML の木を文字 (mathString) と SVG (mathSvg。式のおおよその大きさから文字の大きさを決める) にする所は
//   rust/kernels/src/office/odf/math_svg.rs の odf_math_svg。ここは木を字に並べて渡し、返った文字を受けるだけ。0.11212 までの TypeScript は tests/unit/ref/odf-math-svg-ts.ts
/* 木を Rust に渡す字にする (節: U+0002 名 U+0001 (属性名 U+0001 値 U+0001)… U+0004 子… U+0003、文字の子: U+0005 文字 U+0006) */
function mnodeText(m: MNode, out: string[] = []): string[] {
  out.push('\u0002' + m.tag + '\u0001');
  for (const [k, v] of m.attrs) out.push(k + '\u0001' + v + '\u0001');
  out.push('\u0004');
  for (const c of m.kids) { if (typeof c === 'string') out.push('\u0005' + c + '\u0006'); else mnodeText(c, out); }
  out.push('\u0003');
  return out;
}
function mathText(m: MNode, mode: number, w: number, h: number): string {   // 数式の木を部品 (odf_math_svg) に渡し、答えの文字を受け取る (mode 0 は MathML の文字)
  const text = mnodeText(m).join('');
  return withKernels((k, put) => {
    const t = put(utf16Bytes(text));
    k.odf_math_svg(t.ptr, text.length, mode, w, h);
    const b = takeResult(k);
    const u16 = new Uint16Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.length));
    let out = '';
    for (let i = 0; i < u16.length; i += 8192) out += String.fromCharCode(...u16.subarray(i, i + 8192));   // 孤立したサロゲートもそのまま
    return out;
  });
}
export function mathString(m: MNode): string { return mathText(m, 0, 0, 0); }   // 数式の木を MathML の文字にする
export function mathDom(m: MNode): Element {   // 数式の木を MathML の要素にする
  const e = document.createElementNS(MATHML_NS, m.tag);
  for (const [k, v] of m.attrs) e.setAttribute(k, v);
  for (const k of m.kids) e.appendChild(typeof k === 'string' ? document.createTextNode(k) : mathDom(k));
  return e;
}
/* office:document-content (または math:math を根にした文書) から数式を探す */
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
/* 数式の SVG (foreignObject に MathML)。大きさは枠の大きさ。文字の大きさは、式のおおよその大きさが枠に収まるように決める */
export function mathSvg(m: MNode, w: number, hgt: number) { return mathText(m, 1, w, hgt); }
/* 埋め込みの数式を読む (Object N/content.xml、またはフラット XML の中の office:document) */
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
/* 埋め込みの部品 (グラフか数式) を画像にする。どちらでもなければ null */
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
    async render(host: HTMLElement) {   // 数式のページを描く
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
