// 【追加 0.10971】0.10815 の src/cad-engine/sxf-hatch.ts を凍結した写し (SXF のフィーチャの形の図面の組み立てを rust/kernels/src/sxf_feat.rs に移す前)。
// tests/unit/wasm-kernels-10971.test.ts が、部品で組み立てた図面と同じになることを確かめる。中身は変えない (import の置き場だけ直した)
import { Bounds2D, CadHatch, CadLine, CadPolyline, Point2D } from '../../../../src/cad-engine/common/model';
import type { CadEntity } from '../../../../src/cad-engine/common/model';
import { SxfConstants } from './sxf-constants';   // 【変更 0.446】0.445 までは 02-sxf から
import { p21RefList, p21Unquote } from '../cad-11944/p21-text';   // 【変更 0.446】0.445 までは P21Reader・P21Ap202Parser (03-p21) から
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

/** 【追加 0.974】パターンハッチングで並べるシンボルの数・線分の数の上限 (細かすぎる格子で止まらないように) */
const SXF_TILE_MAX = 200000, SXF_TILE_SEGS = 400000;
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
  // 【変更 0.974】フィーチャ仕様編・SFC 編の並びに直した (実物の 102 個と同じ並び)。
  //   ユーザ定義  fill_area_style_hatching_feature(レイヤ, 線の数 n, '(色,線種,線幅,通過点 X,通過点 Y,間隔,角度)' を n 個, 外形, 数, (中抜き))
  //   既定義      externally_defined_hatch_feature(レイヤ, 名前, 外形, 数, (中抜き))。既定義のハッチングは Area_control だけで、形の無い空白の領域 (共通既定義要素編 1-6)
  //   パターン    fill_area_style_tiles_feature(レイヤ, 既定義シンボル名, 色, 配置 X, 配置 Y, ベクトル 1 の大きさ, 角度, ベクトル 2 の大きさ, 角度, X 尺度, Y 尺度, 向き, 外形, 数, (中抜き))
  // 0.973 までは、ユーザ定義を「色・線種… をそれぞれ配列で並べた 12 個以上」と読み、実物 (6〜9 個) は 1 つも描けなかった。Area_control には 45° の線を引き、
  // パターンは模様の代わりに 45° の線を引いていた
  /** 本体のハッチング 1 つ (試験と、前からの呼び出しのため)。描く図形の全部は parseHatchEntities */
  static parseHatchFeature(f: SxfFeature, curves: Map<number, Point2D[]>, layerNames: SxfLookup, userColors: SxfLookup): CadHatch | null {
    const es = this.parseHatchEntities(f, curves, layerNames, userColors);
    return es && es[0] instanceof CadHatch ? es[0] : null;
  }
  // ハッチングのフィーチャ (塗り・ハッチング線・パターン) を、境界の曲線の表から輪を作ってハッチングの図形にする
  static parseHatchEntities(f: SxfFeature, curves: Map<number, Point2D[]>, layerNames: SxfLookup, userColors: SxfLookup): CadEntity[] | null {
    const n = f.name.toLowerCase();
    // 【追加 0.9691】塗りでないフィーチャは引数を読まない (SFC の部品が数を読んだフィーチャは、引数の文字を使うときに作るため)。返すものは前と同じ null
    if (n !== "fill_area_style_colour_feature" && n !== "externally_defined_hatch_feature" && n !== "fill_area_style_hatching_feature" && n !== "fill_area_style_tiles_feature") return null;
    const ps = f.params;
    const q = (i: number) => p21Unquote((ps[i] ?? '').trim()).trim();
    const int = (i: number) => parseInt(q(i), 10);
    const num = (i: number) => parseFloat(q(i));
    if (n === "fill_area_style_colour_feature" && ps.length >= 5) {
      const boundaries = this.extractBoundaries(ps, curves);
      if (boundaries.length) return [Object.assign(new CadHatch(boundaries, CadHatch.HatchType.SOLID, "", 0, 1.0, SxfConstants.propsForEntity(int(0), int(1), 1, 1, layerNames, userColors)), { opaque: true })];   // 【追加 0.14371】塗りは濃く塗る
    } else if (n === "externally_defined_hatch_feature" && ps.length >= 5) {
      const pattern = q(1);
      // Area_control は描かない (空白の領域の定義。背景色などの属性の置き場にも使われる。実装規約 1-3)
      if (pattern.toLowerCase() === 'area_control') return [];
      const boundaries = this.extractBoundaries(ps, curves);
      if (boundaries.length) {
        // 仕様に無い名前 (旧版の sxf_hatch_style_1 など) は今までどおり線で示す
        const angle = SxfHatchParser.resolvePredefHatchAngle(pattern);
        return [new CadHatch(boundaries, CadHatch.HatchType.PREDEFINED, pattern, angle, 5.0, SxfConstants.propsForEntity(int(0), 1, 1, 1, layerNames, userColors))];
      }
    } else if (n === "fill_area_style_hatching_feature" && ps.length >= 6) {
      const boundaries = this.extractBoundaries(ps, curves);
      if (!boundaries.length) return null;
      const count = int(1);
      const out: CadEntity[] = [];
      for (let k = 0; k < count && 2 + k < ps.length - 3; k++) {
        const v = q(2 + k).replace(/^\(|\)$/g, '').split(',').map(t => parseFloat(t.trim()));
        if (v.length < 7) continue;
        const [col, lt, lw, sx, sy, gap, ang] = v;
        if (!(gap > 0) || ![sx, sy, ang].every(isFinite)) continue;
        const r = ang * Math.PI / 180;
        const h = new CadHatch(boundaries, CadHatch.HatchType.LINE_PATTERN, "", ang, gap, SxfConstants.propsForEntity(int(0), col, lt, lw, layerNames, userColors));
        // ハッチング線は通過点を通り、間隔ずつ垂直にずらす。線種は通過点から始める (実装規約 1-7 (2))。線種の長さは用紙の上の mm
        const dash = SxfConstants.lineTypePattern(lt) || [];
        h.patLines = [{ a: ang, x: sx, y: sy, dx: -Math.sin(r) * gap, dy: Math.cos(r) * gap, dash: dash.slice() }];
        h.patPaper = true;
        out.push(h);
      }
      return out.length ? out : null;
    } else if (n === "fill_area_style_tiles_feature" && ps.length >= 15) {
      const boundaries = this.extractBoundaries(ps, curves);
      if (!boundaries.length) return null;
      const props = SxfConstants.propsForEntity(int(0), int(2), 1, 1, layerNames, userColors);
      const segs = SxfHatchParser.tileSegments(q(1), num(3), num(4), num(5), num(6), num(7), num(8), num(9), num(10), num(11), boundaries);
      // 形の分からないシンボル (既定義の 2 つ以外) は範囲だけを示す (外形の線。実装規約 1-10 の文字はパターンには当てない)
      if (!segs) return boundaries.map(l => new CadPolyline(l.map(p => new CadPolyline.Vertex(p)), true, props));
      const out: CadEntity[] = [];
      for (const [a, b] of segs) out.push(new CadLine(a, b, props));
      return out.length ? out : null;
    }
    return null;
  }
  // 既定義シンボル (共通既定義要素編 1-5) の線分。基準点を原点、mm
  //   馬踏み sxf_hatch_style_7_symbol (200 × 100 の煉瓦を 100 ずらして 2 段)
  //   45 度重ねあじろ sxf_hatch_style_8_symbol (【変更 0.13941】共通既定義要素編 1-5 の図の寸法どおり)
  static TILE_SYMBOLS: Record<string, Array<[number, number, number, number]>> = {
    sxf_hatch_style_7_symbol: [[0, 0, 200, 0], [0, 100, 200, 100], [200, 0, 200, 100], [100, 100, 100, 200]],
    sxf_hatch_style_8_symbol: (() => {
      const c = Math.SQRT1_2, P = (u: number, v: number): [number, number] => [(u - v) * c, (u + v) * c];   // u: 45° の向き、v: 135° の向き
      const L = (u0: number, v0: number, u1: number, v1: number): [number, number, number, number] => [...P(u0, v0), ...P(u1, v1)];
      return [L(0, 0, 100, 0), L(100, 100, 100, -100), L(200, 100, 200, -200), L(100, 100, 300, 100), L(300, 100, 300, 0), L(300, 0, 400, 0), L(300, -100, 200, -100)];
    })()
  };
  /** パターンの線分を格子に並べ、外形と中抜き (偶奇) で切り取る。知らないシンボルは null。数が多すぎるときは空 */
  static tileSegments(name: string, ox: number, oy: number, v1: number, a1: number, v2: number, a2: number, sx: number, sy: number, ang: number, loops: Point2D[][]): Array<[Point2D, Point2D]> | null {
    const sym = SxfHatchParser.TILE_SYMBOLS[(name || '').toLowerCase()];
    if (!sym) return null;
    if (![ox, oy, v1, a1, v2, a2].every(isFinite) || !(v1 > 0) || !(v2 > 0)) return [];
    const kx = sx > 0 ? sx : 1, ky = sy > 0 ? sy : kx, t = (Number.isFinite(ang) ? ang : 0) * Math.PI / 180, ct = Math.cos(t), st = Math.sin(t);
    const V1x = v1 * Math.cos(a1 * Math.PI / 180), V1y = v1 * Math.sin(a1 * Math.PI / 180), V2x = v2 * Math.cos(a2 * Math.PI / 180), V2y = v2 * Math.sin(a2 * Math.PI / 180);
    const det = V1x * V2y - V1y * V2x;
    if (Math.abs(det) < 1e-12) return [];
    const { minX, minY, maxX, maxY } = Bounds2D.ofPoints(loops.flat());   // 【変更 0.1693】model の ofPoints
    // シンボルの広がりだけ格子の範囲を広げる
    let ext = 0;
    for (const s of sym) ext = Math.max(ext, Math.hypot(s[0] * kx, s[1] * ky), Math.hypot(s[2] * kx, s[3] * ky));
    const corners = [[minX - ext, minY - ext], [maxX + ext, minY - ext], [minX - ext, maxY + ext], [maxX + ext, maxY + ext]];
    let i0 = Infinity, i1 = -Infinity, j0 = Infinity, j1 = -Infinity;
    for (const [x, y] of corners) {
      const dx = x - ox, dy = y - oy, i = (dx * V2y - dy * V2x) / det, j = (V1x * dy - V1y * dx) / det;
      i0 = Math.min(i0, i); i1 = Math.max(i1, i); j0 = Math.min(j0, j); j1 = Math.max(j1, j);
    }
    i0 = Math.floor(i0); i1 = Math.ceil(i1); j0 = Math.floor(j0); j1 = Math.ceil(j1);
    if (![i0, i1, j0, j1].every(Number.isFinite)) return [];   // 【試験のため 0.10971】0.10815 はここで終わらない繰り返しに入った (部品で直した所。同じ結果 (線分なし) を返して比べる)
    if ((i1 - i0 + 1) * (j1 - j0 + 1) > SXF_TILE_MAX) return [];
    const out: Array<[Point2D, Point2D]> = [];
    const edges: Array<[Point2D, Point2D]> = [];
    for (const l of loops) for (let k = 0; k < l.length; k++) { const a = l[k], b = l[(k + 1) % l.length]; if (a.x !== b.x || a.y !== b.y) edges.push([a, b]); }
    // 【変更 0.977】外形の辺を高さの帯に分けて持ち、線分・内外の判定ではその高さにかかる辺だけを見る。
    // 0.976 はタイルの線分ごとに外形の辺をすべて見て、辺の多い外形 (円を 1000 辺) で十数秒〜分の単位で止まった
    const B = Math.max(1, Math.min(1024, edges.length)), hY = (maxY - minY) / B || 1;
    const band = (y: number) => Math.max(0, Math.min(B - 1, Math.floor((y - minY) / hY)));
    const bands: number[][] = Array.from({ length: B }, () => []);
    edges.forEach(([a, b], k) => { for (let r = band(Math.min(a.y, b.y)); r <= band(Math.max(a.y, b.y)); r++) bands[r].push(k); });
    const seen = new Int32Array(edges.length).fill(-1);
    let stamp = 0;
    const near = (y0: number, y1: number, fn: (k: number) => void) => {
      stamp++;
      if (y1 < minY || y0 > maxY) return;
      for (let r = band(y0); r <= band(y1); r++) for (const k of bands[r]) if (seen[k] !== stamp) { seen[k] = stamp; fn(k); }
    };
    const inside = (x: number, y: number) => {
      let c = false;
      near(y, y, k => { const [a, b] = edges[k]; if ((a.y > y) !== (b.y > y) && x < (b.x - a.x) * (y - a.y) / (b.y - a.y) + a.x) c = !c; });
      return c;
    };
    for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) {
      const bx = ox + i * V1x + j * V2x, by = oy + i * V1y + j * V2y;
      for (const s of sym) {
        const P = (u: number, v: number) => new Point2D(bx + (u * kx) * ct - (v * ky) * st, by + (u * kx) * st + (v * ky) * ct);
        const a = P(s[0], s[1]), b = P(s[2], s[3]);
        if (Math.max(a.x, b.x) < minX || Math.min(a.x, b.x) > maxX || Math.max(a.y, b.y) < minY || Math.min(a.y, b.y) > maxY) continue;   // 外形の外
        // 線分と外形の交点で区切り、中点が内側の区間だけ残す
        const ts = [0, 1];
        const dx = b.x - a.x, dy = b.y - a.y;
        near(Math.min(a.y, b.y), Math.max(a.y, b.y), k => {
          const [p, r] = edges[k];
          const ex = r.x - p.x, ey = r.y - p.y, den = dx * ey - dy * ex;
          if (Math.abs(den) < 1e-15) return;
          const u = ((p.x - a.x) * ey - (p.y - a.y) * ex) / den, w = ((p.x - a.x) * dy - (p.y - a.y) * dx) / den;
          if (u > 0 && u < 1 && w >= 0 && w <= 1) ts.push(u);
        });
        ts.sort((m, n2) => m - n2);
        for (let k = 0; k + 1 < ts.length; k++) {
          const m = (ts[k] + ts[k + 1]) / 2;
          if (ts[k + 1] - ts[k] > 1e-9 && inside(a.x + dx * m, a.y + dy * m)) out.push([new Point2D(a.x + dx * ts[k], a.y + dy * ts[k]), new Point2D(a.x + dx * ts[k + 1], a.y + dy * ts[k + 1])]);
        }
        if (out.length > SXF_TILE_SEGS) return out;
      }
    }
    return out;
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
