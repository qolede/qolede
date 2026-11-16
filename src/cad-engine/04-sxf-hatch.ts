import { CadHatch, Point2D } from './00-model';
import { SxfConstants } from './02-sxf-constants';   // 【変更 0.446】0.445 までは 02-sxf から
import { p21RefList, p21Unquote } from './03-p21-text';   // 【変更 0.446】0.445 までは P21Reader・P21Ap202Parser (03-p21) から
// =================================================================================================
// =================================================================================================
/**
 * SXF のハッチング(塗りつぶし)フィーチャー専用パーサー。
 *
 * 【v0.90】旧 P21FeatureParser を廃止した。0.89 までは SFC 用の SxfFeatureParser と
 * P21 用の P21FeatureParser という 2 つのフィーチャーパーサーが並存し、対応フィーチャーや
 * レイヤ名解決の挙動が形式ごとに食い違う原因になっていた。0.89 で SxfFeatureParser に
 * 一本化した際、互換のため旧実装を convertLegacy として残していたが、どこからも
 * 呼ばれていないため削除する。ハッチ処理(境界解決に entityMap を必要とするため
 * 他と実装形が異なる)だけをこのクラスに残す。
 */
/** SXF の番号から名前・色を引く表 (Map か、番号をキーにしたオブジェクト)。【追加 0.310】型 */
export type SxfLookup = Map<number | string, string> | Record<string, string>;
/** SXF のフィーチャー 1 つ (名前と、文字のままの引数) */
export interface SxfFeature { id?: number; name: string; params: string[]; }   // id は SFC のフィーチャ番号

export class SxfHatchParser { // mathacad/reader/sxf/SxfFeatureParser.java (parseHatchFeature 相当)
  // 【変更 0.858】引数を SXF Ver.3 のフィーチャ仕様の並びで読む (0.802 のレビューの C1)。どの種類も、終わりの 3 つが
  //   外形の複合曲線の番号、中抜きの数、中抜きの複合曲線の番号の並び  ('1','0','()')
  // で、番号は複合曲線定義の出現順 (1 から)。実物: fill_area_style_colour_feature('2','15','1','0','()')。
  // 0.857 までは、引用符の付いたままの引数を parseInt に渡して NaN にし (SFC の引数はすべて '…' で囲まれている)、番号をフィーチャ番号として引き、
  // 並びも「件数、(番号の列)」と見ていたので、SFC・SFZ の塗りとハッチングは 1 つも作られていなかった (見本の 見本の平面例.sfc で 79 個)。
  //   塗り        fill_area_style_colour_feature(レイヤ, 色, 外形, 数, (中抜き))
  //   既定義      externally_defined_hatch_feature(レイヤ, 名前, 外形, 数, (中抜き))
  //   ユーザ定義  fill_area_style_hatching_feature(レイヤ, 線の数, (色), (線種), (線幅), (始点 X), (始点 Y), (間隔), (角度), 外形, 数, (中抜き))
  //   パターン    fill_area_style_tiles_feature(レイヤ, 名前, 色, …, 外形, 数, (中抜き))   … 模様は描かず、範囲を薄く塗る
  // 既定義・ユーザ定義・パターンは実物の見本が無く、仕様の並びだけで書いている (角度は SFC のほかの角度と同じ度)
  static parseHatchFeature(f: SxfFeature, curves: Map<number, Point2D[]>, layerNames: SxfLookup, userColors: SxfLookup): CadHatch | null {
    const n = f.name.toLowerCase(),
      ps = f.params;
    const q = (i: number) => p21Unquote((ps[i] ?? '').trim()).trim();
    const int = (i: number) => parseInt(q(i), 10);
    const list = (i: number) => q(i).replace(/^\(|\)$/g, '').split(',').map(v => parseFloat(v.trim())).filter(v => !isNaN(v));
    if (n === "fill_area_style_colour_feature" && ps.length >= 5) {
      const boundaries = this.extractBoundaries(ps, curves);
      if (boundaries.length) return new CadHatch(boundaries, CadHatch.HatchType.SOLID, "", 0, 1.0, SxfConstants.propsForEntity(int(0), int(1), 1, 1, layerNames, userColors));
    } else if (n === "externally_defined_hatch_feature" && ps.length >= 5) {
      const boundaries = this.extractBoundaries(ps, curves);
      if (boundaries.length) {
        const pattern = q(1);
        const angle = SxfHatchParser.resolvePredefHatchAngle(pattern);
        return new CadHatch(boundaries, CadHatch.HatchType.PREDEFINED, pattern, angle, 5.0, SxfConstants.propsForEntity(int(0), 1, 1, 1, layerNames, userColors));
      }
    } else if (n === "fill_area_style_hatching_feature" && ps.length >= 12) {
      const boundaries = this.extractBoundaries(ps, curves);
      if (boundaries.length) {
        const count = Math.max(1, Math.min(4, int(1) || 1));
        const colors = list(2), types = list(3), widths = list(4), sx = list(5), sy = list(6), gaps = list(7), angs = list(8);
        const h = new CadHatch(boundaries, CadHatch.HatchType.LINE_PATTERN, "", angs[0] || 0, gaps[0] > 0 ? gaps[0] : 1,
          SxfConstants.propsForEntity(int(0), colors[0] || 1, types[0] || 1, widths[0] || 1, layerNames, userColors));
        // 線の組が 2 つ以上あれば、模様の線の組として持つ (DXF の HATCH と同じ入れ物。色・線種は 1 組目のもの)
        if (count > 1) {
          const lines = [];
          for (let i = 0; i < count; i++) {
            const a = angs[i] || 0, g = gaps[i] > 0 ? gaps[i] : 0, r = a * Math.PI / 180;
            if (g > 0) lines.push({ a, x: sx[i] || 0, y: sy[i] || 0, dx: -Math.sin(r) * g, dy: Math.cos(r) * g, dash: [] as number[] });
          }
          if (lines.length > 1) h.patLines = lines;
        }
        return h;
      }
    } else if (n === "fill_area_style_tiles_feature" && ps.length >= 6) {
      const boundaries = this.extractBoundaries(ps, curves);
      if (boundaries.length) return new CadHatch(boundaries, CadHatch.HatchType.PREDEFINED, q(1), 45, 5.0, SxfConstants.propsForEntity(int(0), int(2) || 1, 1, 1, layerNames, userColors));
    }
    return null;
  }
  // -------------------------------------------------------------------------------------------------
  // mathacad/reader/sxf/SxfFeatureParser.java の resolvePredefHatchAngle() と厳密に一致させる。
  // 以前はincludes()の連鎖で近似しており、style_3/style_6は暗黙に0となっていたのは合っていたが、
  // 未知のパターン名に対するdefaultが0になっていた(mathacadは45)。
  static resolvePredefHatchAngle(patternName: string): number {
    switch ((patternName || '').toLowerCase()) {
      case 'sxf_hatch_style_1':
        return 45;
      case 'sxf_hatch_style_2':
        return 135;
      case 'sxf_hatch_style_3':
        return 0;
      case 'sxf_hatch_style_4':
        return 90;
      case 'sxf_hatch_style_5':
        return 45;
      case 'sxf_hatch_style_6':
        return 0;
      case 'sxf_hatch_style_7':
        return 30;
      case 'sxf_hatch_style_8':
        return 60;
      default:
        return 45;
    }
  }
  // -------------------------------------------------------------------------------------------------
  // 【変更 0.858】終わりの 3 つ (外形、中抜きの数、中抜きの並び) から、複合曲線の番号で外形と中抜きを引く
  static extractBoundaries(ps: string[], curves: Map<number, Point2D[]>): Point2D[][] {
    const boundaries: Point2D[][] = [];
    if (ps.length < 3) return boundaries;
    const q = (i: number) => p21Unquote((ps[i] ?? '').trim()).trim();
    const outer = curves.get(parseInt(q(ps.length - 3), 10));
    if (!outer || outer.length < 3) return boundaries;   // 外形が無ければ塗らない
    boundaries.push(outer);
    for (const ref of p21RefList(q(ps.length - 1))) {
      const pts = curves.get(ref);
      if (pts && pts.length >= 3) boundaries.push(pts);
    }
    return boundaries;
  }
}
