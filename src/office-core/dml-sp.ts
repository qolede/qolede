// 【追加 0.10401】DrawingML の図形の性質 (位置と大きさ xfrm・塗り・線) の読みは rust/kernels/src/dml_sp.rs の dml_sp。
//   ここは spPr・style の要素を部品に渡す字 (elTree) にして、結果の JSON を返すだけ。0.10400 までの TypeScript (dml.ts の
//   xfrmOf・fillOf・lineOf) は tests/unit/ref/dml-sp-ts.ts
import { elTree } from './prelude';
import type { OfficeTheme } from './prelude';
import { takeResult, utf16Bytes, withKernels } from '../common/kernels';

export type DmlColor = { color: string; alpha: number };
/** 位置・大きさ・回転 (EMU。ch* はグループの子の座標の空間) */
export interface DmlXfrm {
  x: number; y: number; cx: number; cy: number; chx: number | null; chy: number | null; chcx: number | null; chcy: number | null;
  rot: number; flipH: boolean; flipV: boolean;
}
export interface DmlLineEnd { type: string; w: string; len: string; }
/** custDash: 自前の破線 (線の幅に対する長さ・間の組)、cap: 線の端 (SVG の stroke-linecap) */
export interface DmlLine { color: string; alpha: number; width: number; dash: string | null; head: DmlLineEnd | null; tail: DmlLineEnd | null; custDash?: number[]; cap?: string; }
/** 塗り: 色 (単色・グラデーション grad)、'grp' はグループの塗り、'blip' は spPr の blipFill の画像 */
export type DmlSpFill = { color: string; alpha: number; grad?: { pos: number; c: DmlColor }[]; ang?: number } | 'grp' | 'blip' | null;
export interface DmlSp { xf?: DmlXfrm | null; fill?: DmlSpFill; line?: DmlLine | null; }

// テーマは色の名前と色を U+0001 で、線の太さを , で区切り、間を U+0002 にして渡す (同じテーマは 1 度だけ作る)
const themeText = new WeakMap<OfficeTheme, string>();
function themeOf(th: OfficeTheme | null | undefined): string {
  if (!th) return '';
  let t = themeText.get(th);
  if (t === undefined) { t = Object.entries(th.colors).flat().join('\u0001') + '\u0002' + (th.lineW || []).join(','); themeText.set(th, t); }
  return t;
}
export const SP_XF = 1, SP_FILL = 2, SP_LINE = 4;
/** spPr (グループなら grpSpPr) と style を読む。want は SP_XF・SP_FILL・SP_LINE の和 */
export function dmlSp(spPr: Element | null, style: Element | null, theme: OfficeTheme | null | undefined, want: number): DmlSp {
  const text = elTree(style, elTree(spPr)).join('');
  const th = themeOf(theme);
  return withKernels((k, put) => {
    const t = put(utf16Bytes(text)), h = put(utf16Bytes(th));
    k.dml_sp(t.ptr, text.length, h.ptr, th.length, want);
    return JSON.parse(new TextDecoder().decode(takeResult(k))) as DmlSp;
  });
}
/** 位置・大きさ・回転・反転 (xfrm が無ければ null) */
export function xfrmOf(spPr: Element | null): DmlXfrm | null {
  return spPr ? dmlSp(spPr, null, null, SP_XF).xf ?? null : null;
}
