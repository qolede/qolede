// 【追加 0.11213】0.11134 までの src/office-core/odf-math.ts の mathString・mathExtent・mathSvg (MathML の木を文字・SVG にする所) を凍結したもの。
// rust/kernels/src/office/odf/math_svg.rs の odf_math_svg と同じ文字になるかを wasm-kernels-11213 が比べる
import { ODT_DEPTH } from '../../../src/common/limits';
import type { MNode } from '../../../src/office-core/odf/math';

const MATHML_NS = 'http://www.w3.org/1998/Math/MathML';
const escText = (s: string) => s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
const escAttr = (s: string) => escText(s).replaceAll('"', '&quot;');
export function refMathString(m: MNode): string {
  const attrs = m.attrs.map(([k, v]) => ' ' + k + '="' + escAttr(v) + '"').join('') + (m.tag === 'math' ? ' xmlns="' + MATHML_NS + '"' : '');
  return '<' + m.tag + attrs + '>' + m.kids.map(k => typeof k === 'string' ? escText(k) : refMathString(k)).join('') + '</' + m.tag + '>';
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
export function refMathSvg(m: MNode, w: number, hgt: number) {
  w = Math.max(20, w || 300); hgt = Math.max(16, hgt || 60);
  const math = refMathString(m.tag === 'math' ? m : { tag: 'math', attrs: [], kids: [m] });
  const ext = mathExtent(m);
  const fontPx = Math.max(6, Math.min(48, hgt * 0.92 / ext.h, w * 0.96 / ext.w));
  return '<svg xmlns="http://www.w3.org/2000/svg" width="' + w + '" height="' + hgt + '" viewBox="0 0 ' + w + ' ' + hgt + '"><foreignObject x="0" y="0" width="' + w + '" height="' + hgt + '">' +
    '<div xmlns="http://www.w3.org/1999/xhtml" style="width:' + w + 'px;height:' + hgt + 'px;display:flex;align-items:center;justify-content:center;font-size:' + fontPx.toFixed(1) + 'px;color:#000">' + math + '</div></foreignObject></svg>';
}
