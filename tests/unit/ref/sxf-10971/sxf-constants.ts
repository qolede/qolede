// 【追加 0.10971】0.10815 の src/cad-engine/sxf-constants.ts を凍結した写し (SXF のフィーチャの形の図面の組み立てを rust/kernels/src/sxf_feat.rs に移す前)。
// tests/unit/wasm-kernels-10971.test.ts が、部品で組み立てた図面と同じになることを確かめる。中身は変えない (import の置き場だけ直した)
// 【追加 0.446】SXF の線種・線幅・色の決まり (SxfConstants)。SFC (sxf-sfc)・P21 (sxf-p21)・ハッチ (sxf-hatch) が使う。
// 0.445 までは 02-sxf.ts の中にあり、02-sxf → 04-sxf-hatch → 03-p21 → 02-sxf と互いに読み合っていた。中身は変えずに移した。
import { CadColor, EntityProperties } from '../../../../src/cad-engine/common/model';
import type { SxfLookup } from './sxf-hatch';
// =================================================================================================
export class SxfConstants { // mathacad/reader/sxf/SxfConstants.java
  // -------------------------------------------------------------------------------------------------
  // 【修正 0.872】既定義線種 (コード 1〜15) を、SXF の決まりの並びに直した (0.848 のレビュー C7)。コードは線種の名前で決まり (JIS Z 8312 の線の番号と同じ)、
  // ファイルの中の定義の順ではない。0.871 までの表は 1 実線・2 破線・3 一点鎖線・4 二点鎖線・5 点線… という別の並びで、合うのは 1 と 2 だけだった
  // (点線 7 が長い二点鎖線に、一点鎖線 8 が別の鎖線になった。実物: 同じ図面の SFC の線種 7・10 が、P21 では 'dotted'・'dashed dotted')。
  // 表は「SXF の名前 → 図面の線種の名前と形」の 1 つにして、SFC は コード → 名前 → 形、P21 は 名前 → 形 で引く。
  // 形は mm (正 = 線、負 = 空き)。破線・点線・一点鎖線・二点鎖線は 0.871 までの形と名前のまま。ほかは JIS の線の組み立て (長い線・短い線・点の並び) に合わせた
  // 【修正 0.974】線と空きの長さを SXF Ver.3.1 共通既定義要素編 1-2 の参考値 (線幅 0.5 mm 相当、単位 mm) にした。0.973 までは破線が 8・4 (長：空 = 2：1。仕様は 6・1.5 で 4：1)、
  // 一点鎖線が 24・4・4・4 など、仕様と違う長さで、鎖線の点 (0.25) が 0.5 だった
  static SXF_FONTS: Array<[string, string, number[] | null]> = [
    ["continuous", "CONTINUOUS", null],
    ["dashed", "DASHED", [6, -1.5]],
    ["dashed spaced", "SXF_DASHED_SPACED", [6, -6]],
    ["long dashed dotted", "SXF_LONG_DASHED_DOTTED", [12, -1.5, 0.25, -1.5]],
    ["long dashed double-dotted", "SXF_LONG_DASHED_DOUBLE_DOTTED", [12, -1.5, 0.25, -1.5, 0.25, -1.5]],
    ["long dashed triplicate-dotted", "SXF_LONG_DASHED_TRIPLICATE_DOTTED", [12, -1.5, 0.25, -1.5, 0.25, -1.5, 0.25, -1.5]],
    ["dotted", "DOT", [0.25, -1.5]],
    ["chain", "CENTER", [12, -1.5, 3.5, -1.5]],
    ["chain double dash", "PHANTOM", [12, -1.5, 3.5, -1.5, 3.5, -1.5]],
    ["dashed dotted", "SXF_DASHED_DOTTED", [6, -1.5, 0.25, -1.5]],
    ["double-dashed dotted", "SXF_DOUBLE_DASHED_DOTTED", [6, -1.5, 6, -1.5, 0.25, -1.5]],
    ["dashed double-dotted", "SXF_DASHED_DOUBLE_DOTTED", [6, -1.5, 0.25, -1.5, 0.25, -1.5]],
    ["double-dashed double-dotted", "SXF_DOUBLE_DASHED_DOUBLE_DOTTED", [6, -1.5, 6, -1.5, 0.25, -1.5, 0.25, -1.5]],
    ["dashed triplicate-dotted", "SXF_DASHED_TRIPLICATE_DOTTED", [6, -1.5, 0.25, -1.5, 0.25, -1.5, 0.25, -1.5]],
    ["double-dashed triplicate-dotted", "SXF_DOUBLE_DASHED_TRIPLICATE_DOTTED", [6, -1.5, 6, -1.5, 0.25, -1.5, 0.25, -1.5, 0.25, -1.5]]
  ];
  /** SXF の線種の名前 (P21 の DRAUGHTING_PRE_DEFINED_CURVE_FONT の名前) → 図面の線種の名前。知らない名前は実線 */
  static lineTypeBySxfName(sxfName: string) {
    const l = (sxfName || "").trim().toLowerCase();
    const f = SxfConstants.SXF_FONTS.find(v => v[0] === l);
    return f ? f[1] : "CONTINUOUS";
  }
  // 【追加 0.872】この図面のユーザ定義の線種 (コード 17 以上)・線幅 (コード 11 以上)。SxfFeatureParser.convert が読み始めに入れ直す
  // (読み取りは Worker の中で 1 つずつ、途中で待たずに進むので、ほかの図面と混ざらない)
  static userFonts: Record<number, { name: string; pattern: number[] }> = {};
  static userWidths: Record<number, number> = {};
  static resetUserTables() { SxfConstants.userFonts = {}; SxfConstants.userWidths = {}; }
  /** ユーザ定義線種の線と空きの長さ (線・空き・線・空き… の並び。mm) を線種の形にする。使えない並びは null */
  static userFontPattern(pitches: number[]): number[] | null {
    if (pitches.length < 2 || pitches.length > 8 || pitches.length % 2 !== 0 || pitches.some(v => !(v > 0) || !Number.isFinite(v))) return null;
    return pitches.map((v, i) => i % 2 === 0 ? v : -v);
  }
  // -------------------------------------------------------------------------------------------------
  static lineTypeName(code: number) {
    if (code >= 1 && code <= SxfConstants.SXF_FONTS.length) return SxfConstants.SXF_FONTS[code - 1][1];
    const u = SxfConstants.userFonts[code];
    return u ? u.name : "";
  }
  // -------------------------------------------------------------------------------------------------
  static lineTypePattern(code: number) {
    if (code >= 1 && code <= SxfConstants.SXF_FONTS.length) return SxfConstants.SXF_FONTS[code - 1][2];
    const u = SxfConstants.userFonts[code];
    return u ? u.pattern : null;
  }
  // -------------------------------------------------------------------------------------------------
  static buildLineTypeMap() {
    const map: Record<string, any> = {};
    for (const f of SxfConstants.SXF_FONTS) if (f[2] !== null) map[f[1]] = f[2];
    for (const k of Object.keys(SxfConstants.userFonts)) { const u = SxfConstants.userFonts[+k]; map[u.name] = u.pattern; }   // 【追加 0.872】
    return map;
  }
  // -------------------------------------------------------------------------------------------------
  // SXF/ISO 128系の9種の線幅(mm)。mathacad の LINE_WIDTHS と一致させる。
  static LINE_WIDTHS = [0.13, 0.18, 0.25, 0.35, 0.50, 0.70, 1.00, 1.40, 2.00];
  static lineWidthMm(code: number) {
    if (code >= 1 && code <= SxfConstants.LINE_WIDTHS.length) return SxfConstants.LINE_WIDTHS[code - 1];
    // 【修正 0.872】コード 11 以上はユーザ定義線幅 (0.848 のレビュー C14)。0.871 までは定義を読まず 0.25 mm にしていた
    const u = SxfConstants.userWidths[code];
    return u > 0 ? u : 0.25;
  }
  // -------------------------------------------------------------------------------------------------
  // 【修正 v0.89】layerNames / userColors は呼び出し元によって Map だったり
  // プレーンオブジェクトだったりし(SFC経路=オブジェクト、P21経路=Map)、
  // Map に対して obj[key] 参照をしていたため P21 ではレイヤ名が常に解決できず
  // 数値文字列("1","2"…)になっていた。両方を受け付ける共通アクセサにする。
  static lookup(container: SxfLookup | null | undefined, key: number | string) {
    if (!container) return undefined;
    if (typeof (container as Map<number | string, string>).get === 'function') return (container as Map<number | string, string>).get(key);
    return (container as Record<string, string>)[key];
  }
  // SXF の図形の先頭の 4 つ (レイヤの番号・色・線種・線幅の番号) から図形の属性を作る
  static propsForEntity(layerCode: number, colorCode: number, ltCode: number, lwCode: number, layerNames: SxfLookup, userColors: SxfLookup) {
    const layerName = SxfConstants.lookup(layerNames, layerCode) || String(layerCode);
    const color = SxfConstants.resolveColor(colorCode, userColors);
    const lineType = SxfConstants.lineTypeName(ltCode);
    const lineWeight = SxfConstants.lineWidthMm(lwCode);
    // SXF に ByLayer の概念は無く、色番号は常に実際の色を指す。
    // ACI とは体系が違うので CadColor.RGB(=明示色) として保持する。
    const props = EntityProperties.of(layerName, CadColor.fromHex(color, CadColor.RGB), lineType, lineWeight);
    props.sxfColorCode = colorCode;
    return props;
  }
  // 【修正 v0.89】mathacad(SxfConstants.resolveColor)は 1-16 を常に規格の
  // 定義済み色から引き、userColors はユーザー定義色(17以上)にのみ使う。
  // 以前は userColors が 1-16 を上書きしてしまい、pre_defined_colour を
  // 含むSFCで文字色などが化けていた。また userColors の値が "rgb(r,g,b)"
  // 形式だったため CadRenderer.resolveDisplayColor() の #rrggbb 判定を
  // 通らず、白背景上で見えない色の補正が効かなかった。hex に統一する。
  static resolveColor(code: number, userColors: SxfLookup) {
    if (code >= 1 && code <= 16) return SxfConstants.colorByIndex(code);
    const v = SxfConstants.lookup(userColors, code);
    if (v) return v;
    return '#000000';
  }
  static rgbToHex(r: number, g: number, b: number) {
    // 0〜255 に収めて 2 桁の 16 進に
    const c = (v: number) => Math.max(0, Math.min(255, v | 0)).toString(16).padStart(2, '0');
    return '#' + c(r) + c(g) + c(b);
  }
  // -------------------------------------------------------------------------------------------------
  // SXF Ver.3.1 の既定義色 (1〜16)。
  // 【修正 0.872】10・12・14・15・16 を SXF の値に直した (0.848 のレビュー C12)。0.871 までは 10 茶 (128,64,0)、12 薄緑 (128,255,128)、14 薄紫 (128,0,255) で、
  // 15 と 16 が逆だった (薄い灰色の塗りが濃い灰色になった)。値は、SXF の共通ライブラリーが同じ図面の P21 に書く COLOUR_RGB('$$SXF_brown', …) などと、
  // jw_cad の図面の見出しにある SXF 対応拡張線色の表 (版 4.20 以降の見本 4 個とも、1〜16 がこの表と同じ値) による。JWW の拡張線色の控え (jww) もこの表
  static colorByIndex(idx: number) {
    const map: Record<number, string> = {
      1: '#000000', // black
      2: '#ff0000', // red
      3: '#00ff00', // green
      4: '#0000ff', // blue
      5: '#ffff00', // yellow
      6: '#ff00ff', // magenta
      7: '#00ffff', // cyan
      8: '#ffffff', // white
      9: '#c00080', // deeppink (192,0,128)
      10: '#c08040', // brown (192,128,64)
      11: '#ff8000', // orange (255,128,0)
      12: '#80c080', // lightgreen (128,192,128)
      13: '#0080ff', // lightblue (0,128,255)
      14: '#8040ff', // lavender (128,64,255)
      15: '#c0c0c0', // lightgray (192,192,192)
      16: '#808080' // darkgray (128,128,128)
    };
    return map[idx] || '#000000';
  }
}
