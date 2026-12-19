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

// テーマは色の名前と色を U+0001 で、線の太さを , で、書体 4 つ (null は U+0003) を U+0001 で区切り、間を U+0002 にして渡す (同じテーマは 1 度だけ作る)
const themeText = new WeakMap<OfficeTheme, string>();
function themeOf(th: OfficeTheme | null | undefined): string {
  if (!th) return '';
  let t = themeText.get(th);
  if (t === undefined) {
    const fo = th.fonts || {} as Partial<OfficeTheme['fonts']>;
    t = Object.entries(th.colors).flat().join('\u0001') + '\u0002' + (th.lineW || []).join(',') + '\u0002'
      + [fo.majorLatin, fo.majorEa, fo.minorLatin, fo.minorEa].map(x => x ?? '\u0003').join('\u0001');
    themeText.set(th, t);
  }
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

// 【追加 0.10402】図形の中の文字の読みは rust/kernels/src/dml_sp.rs の dml_text (0.10401 までの dml.ts の dmlText・runStyle・hasText と
//   renderShape の文字の枠の読みは tests/unit/ref/dml-text-ts.ts)。CSS の値まで部品が決め、dml.ts は要素を作るだけ
/** 文字の一続き (br は改行。sz は pt で、null なら既定の大きさ、base は上付き・下付き、lat・ea は書体 [null なら既定]) */
export type DmlRun = { br: true } | { br?: undefined; t: string; sz: number | null; b?: true; i?: true; deco?: string; base?: 'super' | 'sub'; color: string; lat: string | null; ea: string | null };
export interface DmlPara { align?: string; marL?: number; ind?: number; runs: DmlRun[]; }
/** has: 文字があるか、pad: 内側の余白 [上, 右, 下, 左] (px)、justify: 縦の寄せ (CSS)、writing: 縦書き (v180 は 180 度回す)、paras: 段落 */
export interface DmlText { has: boolean; pad: [number, number, number, number]; justify: string; writing: 'v' | 'v180' | null; nowrap: boolean; paras?: DmlPara[]; }
/** txBody・style・bodyPr を読む (paras = false なら段落を読まない) */
export function dmlTextRead(tb: Element | null, style: Element | null, bodyPr: Element | null, theme: OfficeTheme | null | undefined, paras: boolean): DmlText {
  const text = elTree(bodyPr, elTree(style, elTree(tb))).join('');
  const th = themeOf(theme);
  return withKernels((k, put) => {
    const t = put(utf16Bytes(text)), h = put(utf16Bytes(th));
    k.dml_text(t.ptr, text.length, h.ptr, th.length, paras ? 1 : 0);
    return JSON.parse(new TextDecoder().decode(takeResult(k))) as DmlText;
  });
}

// 【追加 0.10631】画像の塗り (blipFill) の読みは rust/kernels/src/dml_sp.rs の dml_blip (0.10622 までの dml.ts の fillImage の読みは tests/unit/ref/dml-blip-ts.ts)
/** id: 画像の関係 Id (SVG があればそちら)、crop: 切り取りの [左, 上, 幅, 高さ] (%)、gray: 灰色、opacity: 不透明度 */
export interface DmlBlip { id: string | null; crop: [number, number, number, number] | null; gray: boolean; opacity: number | null; }
export function dmlBlip(bf: Element | null): DmlBlip {
  const text = elTree(bf).join('');
  return withKernels((k, put) => {
    const t = put(utf16Bytes(text));
    k.dml_blip(t.ptr, text.length);
    return JSON.parse(new TextDecoder().decode(takeResult(k))) as DmlBlip;
  });
}
