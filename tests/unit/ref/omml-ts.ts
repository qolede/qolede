// =================================================================================================
// 【追加 0.11211】0.11132 までの src/office-core/omml.ts を凍結したもの。rust/kernels/src/omml.rs と同じ木になるかを wasm-kernels-11211 が比べる
// (元の説明) 【追加 0.1120】Word の数式 (OMML、m:oMath・m:oMathPara) を MathML にして描く (内蔵の docx の簡易表示)
//
// 0.1119 までは式の中の文字 (m:t) をつないで斜体で並べるだけで、分数・上付き・根号・行列などの形が消えていた。
// OMML の各要素を MathML Core の要素に置き換えて、ブラウザーの MathML (Chrome・Edge 109 以降) で描く。同梱の部品は増やさない。
// 作るのは自前の木 (odf-math の MNode) で、元の XML の要素・属性は写さない (文字だけを写す) ので、スクリプトなどは入らない。
// 対応: 文字の並び (m:r。数字・文字・演算子に分ける、m:sty・m:nor)・分数 (m:f)・上付き下付き (m:sSub・m:sSup・m:sSubSup・m:sPre)・
//   根号 (m:rad)・大型演算子 (m:nary)・かっこ (m:d)・関数 (m:func)・アクセント (m:acc)・上線下線 (m:bar)・まとめ記号 (m:groupChr)・
//   上下の極限 (m:limLow・m:limUpp)・行列 (m:m)・式の並び (m:eqArr)・囲み (m:box・m:borderBox)・見えない (m:phant)。
// 知らない要素は中身をそのまま並べる (文字は消さない)。
// =================================================================================================
import { ODT_DEPTH } from '../../../src/common/limits';
import { ooxmlAttr, ooxmlChild, ooxmlChildren } from '../../../src/office-core/common/prelude';
import type { MNode } from '../../../src/office-core/odf/math';

const node = (tag: string, kids: (MNode | string)[] = [], attrs: [string, string][] = []): MNode => ({ tag, attrs, kids });
const mo = (s: string, attrs: [string, string][] = []) => node('mo', [s], attrs);
/** m:val (接頭辞付きの名前のまま localName に入る XML 読み取りもあるので、接頭辞を外して見る) */
function valOf(el: Element | null): string | null {
  if (!el) return null;
  const v = ooxmlAttr(el, 'val');
  if (v !== null) return v;
  for (const a of Array.from(el.attributes)) if (a.name.replace(/^.*:/, '') === 'val') return a.value;
  return null;
}
/** m:xxxPr の中の m:名前 の m:val */
function prVal(el: Element | null, pr: string, name: string): string | null {
  const p = el ? ooxmlChild(el, pr) : null;
  const c = p ? ooxmlChild(p, name) : null;
  return c ? (valOf(c) ?? '') : null;
}
/** 「on・1・true・空」なら真 (OMML の真偽の書き方) */
const isOn = (v: string | null) => v !== null && v !== 'off' && v !== '0' && v !== 'false';

// アクセントの記号は Word では結合文字 (U+0302 など) で来る。mover の上に単独で置くと前の字に重なって崩れるので、間隔の要る字に替える
const ACCENT: Record<string, string> = { '\u0300': '`', '\u0301': '\u00B4', '\u0302': '\u02C6', '\u0303': '\u02DC', '\u0304': '\u00AF', '\u0305': '\u00AF',
  '\u0306': '\u02D8', '\u0307': '\u02D9', '\u0308': '\u00A8', '\u030C': '\u02C7', '\u20D6': '\u2190', '\u20D7': '\u2192', '\u20E1': '\u2194', '\u20D0': '\u21BC', '\u20D1': '\u21C0' };
/** 文字の並びを mn・mi・mo に分ける */
function runText(text: string, sty: string | null, nor: boolean): MNode[] {
  if (nor) return [node('mtext', [text])];
  const out: MNode[] = [];
  const plain = sty === 'p' || sty === 'b';
  const variant = sty === 'b' ? 'bold' : sty === 'bi' ? 'bold-italic' : null;
  // 数 (小数点を含む)・文字の並び・それ以外 1 字ずつ
  const re = /(\d+(?:\.\d+)?)|(\p{L}+)|(\s+)|([\s\S])/gu;
  for (const m of text.matchAll(re)) {
    if (m[1]) out.push(node('mn', [m[1]], variant ? [['mathvariant', variant]] : []));
    else if (m[2]) {
      // 斜体の文字は 1 字ずつ (MathML の 1 字の mi は斜体)。立体 (sty=p) は sin などの名前としてまとめる
      if (plain) out.push(node('mi', [m[2]], [['mathvariant', variant || 'normal']]));
      else for (const ch of m[2]) out.push(node('mi', [ch], variant ? [['mathvariant', variant]] : []));
    } else if (m[3]) out.push(node('mspace', [], [['width', '0.25em']]));
    else out.push(mo(m[4]));
  }
  return out;
}

/** OMML の要素 1 つを MathML の木にする */
function conv(el: Element, depth: number): MNode[] {
  if (depth > ODT_DEPTH) return [];
  // 子の要素 name の中身を MathML の行に (無ければ空の行)
  const arg = (name: string) => { const c = ooxmlChild(el, name); return c ? row(c, depth + 1) : node('mrow'); };
  switch (el.localName) {
    case 'r': {
      const rPr = ooxmlChild(el, 'rPr');
      const sty = rPr && ooxmlChild(rPr, 'sty') ? valOf(ooxmlChild(rPr, 'sty')) : null;
      const nor = !!(rPr && isOn(prVal(el, 'rPr', 'nor')));
      const text = ooxmlChildren(el).filter(c => c.localName === 't').map(c => c.textContent || '').join('');
      return text ? runText(text, sty, nor) : [];
    }
    case 'f': {
      const t = prVal(el, 'fPr', 'type');
      if (t === 'lin') return [node('mrow', [arg('num'), mo('/'), arg('den')])];
      if (t === 'skw') return [node('mfrac', [arg('num'), arg('den')], [['bevelled', 'true']])];
      return [node('mfrac', [arg('num'), arg('den')], t === 'noBar' ? [['linethickness', '0']] : [])];
    }
    case 'sSub': return [node('msub', [arg('e'), arg('sub')])];
    case 'sSup': return [node('msup', [arg('e'), arg('sup')])];
    case 'sSubSup': return [node('msubsup', [arg('e'), arg('sub'), arg('sup')])];
    case 'sPre': return [node('mmultiscripts', [arg('e'), node('mprescripts'), arg('sub'), arg('sup')])];
    case 'rad': {
      const hide = isOn(prVal(el, 'radPr', 'degHide'));
      const deg = ooxmlChild(el, 'deg');
      if (hide || !deg || !deg.textContent) return [node('msqrt', [arg('e')])];
      return [node('mroot', [arg('e'), arg('deg')])];
    }
    case 'nary': {
      const chr = prVal(el, 'naryPr', 'chr') || '∫';
      // 【変更 0.3485】limLoc を書いていなければ、積分の記号は文書の intLim (既定は右肩)、ほかは naryLim (既定は上下)。
      //   0.3484 までは書いていなければすべて右肩にし、Σ・Π の上下の添字が右肩に出た (OOXML を OSS と比べた結果_20261212 の E6)
      const loc = prVal(el, 'naryPr', 'limLoc') || (INTEGRALS.test(chr) ? limDefaults.int : limDefaults.nary);
      const und = loc === 'undOvr';
      const subH = isOn(prVal(el, 'naryPr', 'subHide')), supH = isOn(prVal(el, 'naryPr', 'supHide'));
      const op = mo(chr, [['largeop', 'true'], ['movablelimits', und ? 'true' : 'false']]);
      let big: MNode = op;
      if (!subH && !supH) big = node(und ? 'munderover' : 'msubsup', [op, arg('sub'), arg('sup')]);
      else if (!subH) big = node(und ? 'munder' : 'msub', [op, arg('sub')]);
      else if (!supH) big = node(und ? 'mover' : 'msup', [op, arg('sup')]);
      return [node('mrow', [big, arg('e')])];
    }
    case 'd': {
      const beg = prVal(el, 'dPr', 'begChr'), end = prVal(el, 'dPr', 'endChr'), sep = prVal(el, 'dPr', 'sepChr');
      const kids: MNode[] = [];
      const b = beg === null ? '(' : beg, e = end === null ? ')' : end;
      if (b) kids.push(mo(b, [['fence', 'true'], ['stretchy', 'true']]));
      ooxmlChildren(el, 'e').forEach((x, i) => { if (i) kids.push(mo(sep === null ? '|' : sep, [['separator', 'true']])); kids.push(row(x, depth + 1)); });
      if (e) kids.push(mo(e, [['fence', 'true'], ['stretchy', 'true']]));
      return [node('mrow', kids)];
    }
    case 'func': return [node('mrow', [arg('fName'), mo('⁡'), arg('e')])];
    case 'acc': {
      const c = prVal(el, 'accPr', 'chr') || '\u0302';
      return [node('mover', [arg('e'), mo(ACCENT[c] || c, [['stretchy', 'true']])], [['accent', 'true']])];
    }
    case 'bar': {
      const top = prVal(el, 'barPr', 'pos') === 'top';
      return [node(top ? 'mover' : 'munder', [arg('e'), mo(top ? '\u203E' : '_', [['stretchy', 'true']])], [[top ? 'accent' : 'accentunder', 'true']])];
    }
    case 'groupChr': {
      const top = prVal(el, 'groupChrPr', 'pos') === 'top';
      const chr = prVal(el, 'groupChrPr', 'chr') || (top ? '⏞' : '⏟');
      return [node(top ? 'mover' : 'munder', [arg('e'), mo(chr, [['stretchy', 'true']])])];
    }
    case 'limLow': return [node('munder', [arg('e'), arg('lim')])];
    case 'limUpp': return [node('mover', [arg('e'), arg('lim')])];
    case 'm': {
      const rows = ooxmlChildren(el, 'mr').map(r => node('mtr', ooxmlChildren(r, 'e').map(c => node('mtd', [row(c, depth + 1)]))));
      return [node('mtable', rows)];
    }
    case 'eqArr': return [node('mtable', ooxmlChildren(el, 'e').map(c => node('mtr', [node('mtd', [row(c, depth + 1)], [['columnalign', 'left']])])))];
    case 'box': return [arg('e')];
    case 'borderBox': return [node('menclose', [arg('e')], [['notation', 'box']])];
    case 'phant': return [isOn(prVal(el, 'phantPr', 'show')) || prVal(el, 'phantPr', 'show') === null ? arg('e') : node('mphantom', [arg('e')])];
    // 書式や控えの要素は描かない
    case 'rPr': case 'ctrlPr': case 'argPr': case 'oMathParaPr': case 'bookmarkStart': case 'bookmarkEnd': case 'proofErr': return [];
    default:
      if (/Pr$/.test(el.localName)) return [];
      return ooxmlChildren(el).flatMap(c => conv(c, depth + 1));
  }
}
/** 子を並べた mrow */
function row(el: Element, depth: number): MNode {
  const kids = ooxmlChildren(el).flatMap(c => conv(c, depth));
  return kids.length === 1 ? kids[0] : node('mrow', kids);
}

/** m:oMath を 1 つの math 要素の木にする。display は m:oMathPara の中なら block */
/** 【追加 0.3485】大型演算子の上下の位置の既定 (int: 積分、nary: ほか)。文書の m:mathPr から、ommlToMath の間だけ使う */
export interface OmmlLimits { int: string; nary: string; }
const DEFAULT_LIMITS: OmmlLimits = { int: 'subSup', nary: 'undOvr' };
let limDefaults: OmmlLimits = DEFAULT_LIMITS;
const INTEGRALS = /^[\u222B-\u2233\u2A0B-\u2A1C]$/;   // ∫∬∭∮∯∰∱∲∳ と ⨋〜⨜
export function ommlToMath(oMath: Element, display: boolean, lim?: OmmlLimits | null): MNode {
  const keep = limDefaults;
  limDefaults = lim || DEFAULT_LIMITS;
  try { return node('math', [row(oMath, 0)], display ? [['display', 'block']] : []); } finally { limDefaults = keep; }
}
/** m:oMathPara の中の式 (m:oMath) を並べたもの */
export function ommlParaMaths(para: Element, lim?: OmmlLimits | null): MNode[] {
  return ooxmlChildren(para, 'oMath').map(m => ommlToMath(m, true, lim));
}
