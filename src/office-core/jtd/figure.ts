// 【追加 0.1023】一太郎の図形 (/Frame の種類 4 の枠) を SVG にする。読み方の出典は下の /*! */ (HTML に残す)
//   図形は /FigureData/main_data/FDMVector と /FigureData/layout_data n/FDMVector に入る。一番外側のレコード 1 つが図形 1 つ。
//   レコードは u8 印、u8、u16 種類 (LE)、u16 長さ (BE、レコードの頭から)、u16 数 (BE、最上位ビットは「線なし」):
//   - 600b 組: 12 バイト、外形 (i32 × 4 BE: x1 y1 x2 y2)、16 バイト、子の位置 (組の頭から) u16 × 数
//   - 600a 形: u32、u32 塗りの模様 (0 = 単色、5 = 斜めの縞、256 = 上から下へのグラデーション、ほかは点)、u16 線の太さ、2 バイト、
//     外形、塗りの色、線の色 (00 BB GG RR)、輪郭の位置 (形の頭から) u16。輪郭は印 2 バイトの後に u16 種類 (LE)、u16 長さ (BE)
//   - 輪郭: 6004 楕円 (中心 i32 × 2 は +14、半径 u16 × 2 は +22)、6006 多角形・6009 曲線 (点の数 u32 は +12、点は +16 から。
//     曲線は続けて区間ごとに両端からの制御の向き 2 つと、区間ごとの印 1 バイト: 0x30 曲線、0x02 塗るが線を引かない辺)
//   - 6001・6005 線 (6001 は 2 点、6005 は点の数 u32 が +14)、600f テクスチャ (/FDMBitmap の絵を敷き詰める)
//   - 63xx は 60xx と同じ形
//   単位は 1/40 mm。図形の外形 × 2.5 が枠の大きさ (1/100 mm) になるので、それで枠と図形を結ぶ
// 【変更 0.10651】図形を SVG にする所 (figures・figureRec・outline・figureBox・textureBmp) と枠に結ぶ所 (frameFigures・matchFigures) は
// rust/kernels (jtd/fig.rs の jtd_figures・jtd_frame_figures。office-core/jtd/wasm.ts の jtdFigures・jtdFrameFigures) に移した
// (作者の方針 2026-12-18「WebAssembly で処理できない処理を除き、なるべく Rust/WebAssembly で。直すときに両方を触らずに済むように」)。
// 形・模様・曲線・テクスチャ・外形・枠との結び方の説明 (上の説明の続き) も jtd/fig.rs に移した。結果は 0.10650 までと同じ。
// 0.10650 までの TypeScript は tests/unit/ref/jtd-figure-ts.ts に凍結してある。ここは結果を物にするだけ
import type { JtdxFrame } from './jtdx';
import { jtdFigures, jtdFrameFigures } from './wasm';

/* 図形 1 つ。w・h: 大きさ (1/100 mm)。alt: 手前の形の外形で描いたもの (その形の中にある線のとき) */
interface JtdFigure { w: number; h: number; svg: string; alt: [number, number, string] | null; }
/* 枠に結んだ図形。layout: 文字枠の図形なら その文字枠の番号 (layout_data n の n) */
interface JtdFramedFigure { frame: JtdxFrame; svg: string; layout: number | null; }

/*! 【追加 0.1023】一太郎の図形 (/Frame の種類 4 の枠) を SVG にする。ezpzfile-jtd 0.5.14 (MIT) の figure.rs の figures_with・figure_rec・
 *  outline・figure_box・texture_png と、frames.rs の read_pictures_with・match_figures を移した (一太郎ビューアで確かめた読み方)。 */
/* FDMVector の図形を並びの順に SVG にする。bm: 同じ格納庫の FDMBitmap (テクスチャ) */
function figures(b: Uint8Array, bm?: Uint8Array | null): JtdFigure[] {
  return jtdFigures(b, bm);
}

/* 種類 4 の枠に図形を結ぶ。stores: FDMVector ごとに [layout_data の番号 (main_data は null), FDMVector, FDMBitmap]。
 *  boxAnchors: 文字枠ごとに [文字枠の番号, その文字の中に目印のある枠の番号]。文字枠の中の枠はその文字枠の layout_data の図形を、
 *  ほかの枠は main_data の図形を、それぞれ枠の (item, id) の順に見る。自分の layout_data に無い文字枠の中の枠は main_data も見る */
function frameFigures(frames: JtdxFrame[], stores: [number | null, Uint8Array, Uint8Array | null][], boxAnchors: [number, number[]][]): JtdFramedFigure[] {
  if (!frames.some(f => f.kind === 4)) return [];
  return jtdFrameFigures(frames.map(f => [f.kind, f.item, f.id, f.w, f.h]), stores, boxAnchors).map(([k, svg, layout]) => ({ frame: frames[k], svg, layout }));
}

// 【変更 0.9861】文字枠の文字の中の枠の目印の番号 (anchorIds) は rust/kernels (jtdx.rs の text_boxes) に移した
export const JtdFig = { figures, frameFigures };
