import { CadCircle, CadEntity, CadHatch, CadLine, CadPolyline, Point2D } from './00-model';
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
  static parseHatchFeature(f: SxfFeature, entityMap: Map<number, CadEntity>, layerNames: SxfLookup, userColors: SxfLookup): CadHatch | null {
    const n = f.name.toLowerCase(),
      ps = f.params;
    if (n === "fill_area_style_colour_feature" && ps.length >= 4) {
      const boundaries = this.extractBoundaries(ps, 2, entityMap);
      if (boundaries.length) return new CadHatch(boundaries, 0, "", 0, 1.0, SxfConstants.propsForEntity(parseInt(ps[0]), parseInt(ps[1]), 1, 1, layerNames, userColors));
    } else if (n === "externally_defined_hatch_feature" && ps.length >= 6) {
      const boundaries = this.extractBoundaries(ps, 5, entityMap);
      if (boundaries.length) {
        const pattern = p21Unquote(ps[4]);
        const angle = SxfHatchParser.resolvePredefHatchAngle(pattern);
        return new CadHatch(boundaries, CadHatch.HatchType.PREDEFINED, pattern, angle, 5.0, SxfConstants.propsForEntity(parseInt(ps[0]), parseInt(ps[1]), parseInt(ps[2]), parseInt(ps[3]), layerNames, userColors));
      }
    } else if (n === "fill_area_style_hatching_feature" && ps.length >= 8) {
      const boundaries = this.extractBoundaries(ps, 6, entityMap);
      if (boundaries.length) return new CadHatch(boundaries, CadHatch.HatchType.LINE_PATTERN, "", parseFloat(ps[4]) * 180 / Math.PI, parseFloat(ps[5]), SxfConstants.propsForEntity(parseInt(ps[0]), parseInt(ps[1]), parseInt(ps[2]), parseInt(ps[3]), layerNames, userColors));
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
  static extractBoundaries(ps: string[], startIdx: number, entityMap: Map<number, CadEntity>): Point2D[][] {
    const boundaries: Point2D[][] = [];
    if (startIdx >= ps.length) return boundaries;
    const count = parseInt(ps[startIdx]),
      refIdx = startIdx + 1;
    const getPts = (e: CadEntity | undefined): Point2D[] => {
      if (!e) return [];
      if (e instanceof CadPolyline) return e.verticesArr.map((v: { point: Point2D }) => v.point);
      if (e instanceof CadLine) return [e.startPt, e.endPt];
      if (e instanceof CadCircle) {
        const pts: Point2D[] = [];
        for (let i = 0; i <= 32; i++) pts.push(new Point2D(e.centerPt.x + e.r * Math.cos(2 * Math.PI * i / 32), e.centerPt.y + e.r * Math.sin(2 * Math.PI * i / 32)));
        return pts;
      }
      return [];
    };
    if (refIdx < ps.length && ps[refIdx].startsWith("(")) {
      for (const ref of p21RefList(ps[refIdx])) {
        const pts = getPts(entityMap.get(ref));
        if (pts.length) boundaries.push(pts);
      }
    } else {
      for (let i = 0; i < count && refIdx + i < ps.length; i++) {
        const pts = getPts(entityMap.get(parseInt(ps[refIdx + i])));
        if (pts.length) boundaries.push(pts);
      }
    }
    return boundaries;
  }
}
