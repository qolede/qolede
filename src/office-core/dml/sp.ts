// 【追加 0.10401】【変更 0.10671】DrawingML の図 1 つ (図形・画像・グループ・グラフィックの枠) の読みは rust/kernels/src/office/common/dml_sp.rs の dml_node。
//   ここは図の要素を部品に渡す字 (elTree) にして、図の木の JSON を返すだけ。読みと箱の計算・形の経路は部品が決め、office-core/dml/render.ts は要素を作るだけ。
//   0.10631 までの TypeScript は tests/unit/ref/dml-render-ts.ts (中の読みは dml-sp-ts・dml-text-ts・dml-blip-ts・dml-geom-text-ts)
import { elTree } from '../common/prelude';
import type { OfficeTheme } from '../common/prelude';
import type { GeomPart } from './geom';
import { takeResult, utf16Bytes, withKernels } from '../../common/wasm/kernels';

export type DmlColor = { color: string; alpha: number };   // 色と濃さ
/* 位置・大きさ・回転 (EMU。ch* はグループの子の座標の空間) */
export interface DmlXfrm {
  x: number; y: number; cx: number; cy: number; chx: number | null; chy: number | null; chcx: number | null; chcy: number | null;
  rot: number; flipH: boolean; flipV: boolean;
}
export interface DmlLineEnd { type: string; w: string; len: string; }   // 線の端の矢印
/* custDash: 自前の破線 (線の幅に対する長さ・間の組)、cap: 線の端 (SVG の stroke-linecap) */
export interface DmlLine { color: string; alpha: number; width: number; dash: string | null; head: DmlLineEnd | null; tail: DmlLineEnd | null; custDash?: number[]; cap?: string; }
/* 塗り: 色 (単色・グラデーション grad)・画像 (blip)、'grp' はグループの塗り */
export type DmlSpFill = { color: string; alpha: number; grad?: { pos: number; c: DmlColor }[]; ang?: number } | { blip: DmlBlip } | 'grp' | null;

// テーマは色の名前と色を U+0001 で、線の太さを , で、書体 4 つ (null は U+0003) を U+0001 で区切り、間を U+0002 にして渡す (同じテーマは 1 度だけ作る)
const themeText = new WeakMap<OfficeTheme, string>();
function themeOf(th: OfficeTheme | null | undefined): string {   // テーマの色・線の太さ・書体を、部品に渡す文字にする (テーマごとに覚えておく)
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
// 【追加 0.10402】図形の中の文字の読みは rust/kernels/src/dml_sp.rs の dml_text (0.10401 までの dml.ts の dmlText・runStyle・hasText と
//   renderShape の文字の枠の読みは tests/unit/ref/dml-text-ts.ts)。CSS の値まで部品が決め、office-core/dml/render.ts は要素を作るだけ
/* 文字の一続き (br は改行。sz は pt で、null なら既定の大きさ、base は上付き・下付き、lat・ea は書体 [null なら既定]) */
export type DmlRun = { br: true } | { br?: undefined; t: string; sz: number | null; b?: true; i?: true; deco?: string; base?: 'super' | 'sub'; color: string; lat: string | null; ea: string | null };
export interface DmlPara { align?: string; marL?: number; ind?: number; runs: DmlRun[]; }   // 図形の文字の段落 1 つ
/* has: 文字があるか、pad: 内側の余白 [上, 右, 下, 左] (px)、justify: 縦の寄せ (CSS)、writing: 縦書き (v180 は 180 度回す)、paras: 段落 */
export interface DmlText { has: boolean; pad: [number, number, number, number]; justify: string; writing: 'v' | 'v180' | null; nowrap: boolean; paras?: DmlPara[]; }
// 【追加 0.10631】画像の塗り (blipFill) の読みは rust/kernels/src/dml_sp.rs の dml_blip (0.10622 までの dml.ts の fillImage の読みは tests/unit/ref/dml-blip-ts.ts)
/* id: 画像の関係 Id (SVG があればそちら)、crop: 切り取りの [左, 上, 幅, 高さ] (%)、gray: 灰色、opacity: 不透明度 */
export interface DmlBlip { id: string | null; crop: [number, number, number, number] | null; gray: boolean; opacity: number | null; }
/* 箱 (親の座標系での位置と大きさ、px) */
export interface DmlNodeBox { x: number; y: number; w: number; h: number; }
/* 図 1 つ (sp: 図形 [parts は箱の大きさの形の経路、tx は文字、txbx は Word の文字枠の要素の道]・pic: 画像・grp: グループ・frame: グラフ・SmartArt・そのほかの枠) */
export type DmlNode =
  | { k: 'sp'; box: DmlNodeBox; xf: DmlXfrm | null; fill: DmlSpFill; line: DmlLine | null; conn?: true; parts: GeomPart[]; tx?: DmlText; txbx?: number[] }
  | { k: 'pic'; box: DmlNodeBox; xf: DmlXfrm | null; line: DmlLine | null; blip: DmlBlip }
  | { k: 'grp'; box: DmlNodeBox; xf: DmlXfrm | null; fill: DmlSpFill; kids: (DmlNode | null)[] }
  | { k: 'frame'; box: DmlNodeBox; chart?: string | null; diagram?: string | null };
function nodeCall(text: string, theme: OfficeTheme | null | undefined, box: DmlNodeBox, flags: number): unknown {   // 図 1 つの XML の文字を部品 (dml_node) で読む
  const th = themeOf(theme);
  return withKernels((k, put) => {
    const t = put(utf16Bytes(text)), h = put(utf16Bytes(th));
    k.dml_node(t.ptr, text.length, h.ptr, th.length, box.x, box.y, box.w, box.h, flags);
    // 箱の NaN・Infinity は "\u0000NaN" などの字で来る
    return JSON.parse(new TextDecoder().decode(takeResult(k)), (_k, v) => (typeof v === 'string' && v.charCodeAt(0) === 0 ? Number(v.slice(1)) : v));
  });
}
/* 図 1 つを読む (box は置く箱。txbxJs は Word の文字枠を呼ぶ側が描くか) */
export function dmlNode(el: Element, box: DmlNodeBox, theme: OfficeTheme | null | undefined, txbxJs: boolean): DmlNode | null {
  return nodeCall(elTree(el).join(''), theme, box, txbxJs ? 1 : 0) as DmlNode | null;
}
/* 【追加 0.10672】図 1 つを、要素の木の字 (elTree と同じ形。xlsx のシートの図は部品が読んだもの) から読む */
export function dmlNodeOfTree(tree: string, box: DmlNodeBox, theme: OfficeTheme | null | undefined, txbxJs: boolean): DmlNode | null {
  return nodeCall(tree, theme, box, txbxJs ? 1 : 0) as DmlNode | null;
}
/* SmartArt の描画済みの図の並び (spTree) を読む (子ごとの箱は xfrm から) */
export function dmlNodes(tree: Element, theme: OfficeTheme | null | undefined, txbxJs: boolean): (DmlNode | null)[] {
  return nodeCall(elTree(tree).join(''), theme, { x: 0, y: 0, w: 0, h: 0 }, (txbxJs ? 1 : 0) | 2) as (DmlNode | null)[];
}
