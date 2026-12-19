import { Bounds2D, Point2D } from './model';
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

/** 【追加 0.974】パターンハッチングで並べるシンボルの数・線分の数の上限 (細かすぎる格子で止まらないように) */
export const SXF_TILE_MAX = 200000, SXF_TILE_SEGS = 400000;   // 【変更 0.11501】export (SFC の塗りの部品 sxf_feat.rs に渡す)
export class SxfHatchParser { // mathacad/reader/sxf/SxfFeatureParser.java (parseHatchFeature 相当)
  // 【削除 0.11501】SFC・P21 のフィーチャの形の塗り・ハッチング (parseHatchFeature・parseHatchEntities・extractBoundaries) は部品 (rust/kernels/src/sxf_feat.rs) に
  //   移した (0.10815 の写しは tests/unit/ref/sxf-11501/sxf-hatch.ts)。残るのは P21 の AP202 の形 (sxf-p21.ts) も使う tileSegments・resolvePredefHatchAngle
  // 既定義シンボル (共通既定義要素編 1-5) の線分。基準点を原点、mm
  //   馬踏み sxf_hatch_style_7_symbol (200 × 100 の煉瓦を 100 ずらして 2 段)
  //   45 度重ねあじろ sxf_hatch_style_8_symbol (200 × 100 の煉瓦を 45° と 135° に交互に重ねる。図からの近似)
  static TILE_SYMBOLS: Record<string, Array<[number, number, number, number]>> = {
    sxf_hatch_style_7_symbol: [[0, 0, 200, 0], [0, 100, 200, 100], [200, 0, 200, 100], [100, 100, 100, 200]],
    sxf_hatch_style_8_symbol: (() => {
      const c = Math.SQRT1_2, P = (u: number, v: number): [number, number] => [(u - v) * c, (u + v) * c];   // u: 45° の向き、v: 135° の向き
      const L = (u0: number, v0: number, u1: number, v1: number): [number, number, number, number] => [...P(u0, v0), ...P(u1, v1)];
      return [L(0, 0, 200, 0), L(0, 100, 200, 100), L(0, 0, 0, 100), L(200, 0, 200, 100), L(100, 100, 100, 300), L(200, 100, 200, 300)];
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
    // 【修正 0.11501】格子の範囲が数でない (外形に無限大の点があり、一方の向きが NaN) ときは並べない。0.10815 までは (i1 - i0 + 1) * NaN が
    //   上限を超えないので、終わらない i の繰り返しに入って止まった (SFC の部品 sxf_feat.rs の乱数の図面の試験で見つけた)
    if (![i0, i1, j0, j1].every(Number.isFinite)) return [];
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
}
