// 【追加 0.446】SXF の線種・線幅・色の決まり (SxfConstants)。SFC (02-sxf)・P21 (03-p21)・ハッチ (04-sxf-hatch) が使う。
// 0.445 までは 02-sxf.ts の中にあり、02-sxf → 04-sxf-hatch → 03-p21 → 02-sxf と互いに読み合っていた。中身は変えずに移した。
import { CadColor, EntityProperties } from './00-model';
import type { SxfLookup } from './04-sxf-hatch';
// =================================================================================================
export class SxfConstants { // mathacad/reader/sxf/SxfConstants.java
  // -------------------------------------------------------------------------------------------------
  // JIS Z 8312 / SXF Ver.3.1 で定義された15種の線種名とmm単位の破線パターン
  // (正の値=線分、負の値=空白)。mathacad/reader/sxf/SxfConstants.java の
  // LINE_TYPE_NAMES / LINE_TYPE_PATTERNS と一致させる。
  static LINE_TYPE_NAMES = [
    "CONTINUOUS", "DASHED", "CENTER", "PHANTOM", "DOT",
    "DASHDOT2", "PHANTOM2", "DASHDOT", "BORDER", "DIVIDE",
    "HIDDEN", "CENTER2", "PHANTOM3", "BORDER2", "ACAD_ISO02W100"
  ];
  static LINE_TYPE_PATTERNS = [
    null,
    [8.0, -4.0],
    [24.0, -4.0, 4.0, -4.0],
    [24.0, -4.0, 4.0, -4.0, 4.0, -4.0],
    [0.5, -4.0],
    [32.0, -4.0, 4.0, -4.0],
    [32.0, -4.0, 4.0, -4.0, 4.0, -4.0],
    [12.0, -4.0, 4.0, -4.0],
    [12.0, -4.0, 4.0, -4.0, 4.0, -4.0],
    [24.0, -4.0, 4.0, -4.0, 4.0, -4.0, 4.0, -4.0],
    [4.0, -2.0],
    [16.0, -3.0, 3.0, -3.0],
    [16.0, -3.0, 3.0, -3.0, 3.0, -3.0],
    [8.0, -3.0, 4.0, -3.0],
    [12.0, -3.0]
  ];
  // -------------------------------------------------------------------------------------------------
  static lineTypeName(code: number) {
    return (code >= 1 && code <= SxfConstants.LINE_TYPE_NAMES.length) ? SxfConstants.LINE_TYPE_NAMES[code - 1] : "";
  }
  // -------------------------------------------------------------------------------------------------
  static lineTypePattern(code: number) {
    return (code >= 1 && code <= SxfConstants.LINE_TYPE_PATTERNS.length) ? SxfConstants.LINE_TYPE_PATTERNS[code - 1] : null;
  }
  // -------------------------------------------------------------------------------------------------
  static buildLineTypeMap() {
    const map: Record<string, any> = {};
    for (let i = 0; i < SxfConstants.LINE_TYPE_PATTERNS.length; i++) {
      if (SxfConstants.LINE_TYPE_PATTERNS[i] !== null) {
        map[SxfConstants.LINE_TYPE_NAMES[i]] = SxfConstants.LINE_TYPE_PATTERNS[i];
      }
    }
    return map;
  }
  // -------------------------------------------------------------------------------------------------
  // SXF/ISO 128系の9種の線幅(mm)。mathacad の LINE_WIDTHS と一致させる。
  static LINE_WIDTHS = [0.13, 0.18, 0.25, 0.35, 0.50, 0.70, 1.00, 1.40, 2.00];
  static lineWidthMm(code: number) {
    return (code >= 1 && code <= SxfConstants.LINE_WIDTHS.length) ? SxfConstants.LINE_WIDTHS[code - 1] : 0.25;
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
    const c = (v: number) => Math.max(0, Math.min(255, v | 0)).toString(16).padStart(2, '0');
    return '#' + c(r) + c(g) + c(b);
  }
  // -------------------------------------------------------------------------------------------------
  // JIS Z 8312 / SXF Ver.3.1 の16色定義(1-16)。mathacad の PREDEFINED_COLORS と
  // 完全一致させる(9-16の拡張色はCSS近似色ではなく規格値そのものを用いる)。
  static colorByIndex(idx: number) {
    const map: Record<number, string> = {
      1: '#000000', // Black
      2: '#ff0000', // Red
      3: '#00ff00', // Green
      4: '#0000ff', // Blue
      5: '#ffff00', // Yellow
      6: '#ff00ff', // Magenta
      7: '#00ffff', // Cyan
      8: '#ffffff', // White
      9: '#c00080', // Peony (牡丹) (192,0,128)
      10: '#804000', // Brown (茶) (128,64,0)
      11: '#ff8000', // Orange (橙) (255,128,0)
      12: '#80ff80', // Light Green (薄緑) (128,255,128)
      13: '#0080ff', // Bright Blue (明青) (0,128,255)
      14: '#8000ff', // Light Purple (薄紫) (128,0,255)
      15: '#808080', // Dark Gray (暗灰) (128,128,128)
      16: '#c0c0c0' // Light Gray (明灰) (192,192,192)
    };
    return map[idx] || '#000000';
  }
}
