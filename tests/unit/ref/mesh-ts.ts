// 【凍結 0.11511】0.11481 の src/cad-engine/dwg-helpers.ts の faceEdges・imageOutline・imageEntities・buildMeshEntities の写し
//   (関数にし、名前に Ts を付けた。import の位置だけ直した)。本体からは使わず、直さない。計算は rust/kernels の cad_geom.rs (cad_mesh)
import { CadEntity, CadPolyline, CadText, EntityProperties, Point2D } from '../../../src/cad-engine/common/model';
import type { SxfRaster } from '../../../src/cad-engine/common/model';

// 【追加 0.580】3DFACE の見える辺を折れ線にする。inv は隠す辺のビット (1 = 1 本目の辺)
export function faceEdgesTs(p: number[][], inv: number, props: EntityProperties) {
  const pts = p.map(q => new Point2D(q[0], q[1]));
  const same = pts[2].x === pts[3].x && pts[2].y === pts[3].y;
  const list = same ? pts.slice(0, 3) : pts;
  const V = CadPolyline.Vertex;
  if (!(inv & 15)) return [new CadPolyline(list.map(q => new V(q, 0)), true, props)];
  const out: CadPolyline[] = [];
  for (let i = 0; i < list.length; i++) {
    if (inv & (1 << i)) continue;
    out.push(new CadPolyline([new V(list[i], 0), new V(list[(i + 1) % list.length], 0)], false, props));
  }
  return out;
}
// -------------------------------------------------------------------------------------------------
// 【追加 0.580】外部の画像 (IMAGE) は図面の中に本体が無いので、枠とファイル名を描く
export function imageOutlineTs(ins: number[], u: number[], v: number[], size: number[], name: string, props: EntityProperties): CadEntity[] {
  const P = (a: number, b: number) => new Point2D(ins[0] + u[0] * a + v[0] * b, ins[1] + u[1] * a + v[1] * b);
  const w = size[0], h = size[1], V = CadPolyline.Vertex;
  const out: CadEntity[] = [new CadPolyline([new V(P(0, 0), 0), new V(P(w, 0), 0), new V(P(w, h), 0), new V(P(0, h), 0)], true, props)];
  const base = name ? String(name).split(/[\\/]/).pop() : '';
  if (base) {
    const ch = Math.hypot(v[0], v[1]) * h * 0.04;
    if (ch > 0) out.push(new CadText(P(w * 0.02, h * 0.04), ch, '[画像] ' + base, Math.atan2(u[1], u[0]) * 180 / Math.PI, 1, "", 0, 0, P(w * 0.02, h * 0.04), props));
  }
  return out;
}
// -------------------------------------------------------------------------------------------------
/** 【追加 0.4162】外部の画像 (IMAGE) を、SXF・JWW のラスタと同じ経路 (app の formats/cad/sxf-raster) で描けるようにする。
 *  枠 (左下・左上・右上・右下) と名札に rasterIdx を付け、rasters に足す。描けたら枠と名札は描かれず画像になり、見つからない・読めない
 *  ときは今までどおり枠と名前 (imageOutline) が残る。clipPx は切り抜きの輪 (画素の座標、DXF の 14・24。画素 (0,0) の中心が原点、y は下向き)。
 *  四角の切り抜きは画像のその部分を枠に描く (JWW のトリミングと同じ crop)。四角でない切り抜き・画像を隠す印 (show = false) は枠だけ。
 *  ファイルは図面と同じフォルダー (ZIP の中も) から名前で探す。相対の道 (.\img\a.jpg) は図面のフォルダーからの下のフォルダーも見る (dir)。
 *  0.4161 までは枠とファイル名だけだった */
export function imageEntitiesTs(ins: number[], u: number[], v: number[], size: number[], name: string, clipPx: number[][] | null, show: boolean, props: EntityProperties, rasters: SxfRaster[] | null): CadEntity[] {
  const out = imageOutlineTs(ins, u, v, size, name, props);
  const w = size[0], h = size[1];
  if (!rasters || !show || !name || !(w > 0) || !(h > 0)) return out;
  // 四角の切り抜き → 画素の範囲 (0..w・0..h、y は上から)
  let L = 0, T = 0, R = w, B = h;
  if (clipPx && clipPx.length >= 2) {
    // 【修正 0.4581】四角になるのは 2 点か 4 点だけ。0.4580 までは点の数を見ずに Math.min(...並び) に広げたので、点が十数万の切り抜き
    //   (壊れた図面) では呼び出しの上限の RangeError で画像の図形ごと落ち、枠も描かなかった
    if (clipPx.length !== 2 && clipPx.length !== 4) return out;
    const xs = clipPx.map(q => q[0] + 0.5), ys = clipPx.map(q => q[1] + 0.5);
    const minX = Math.min(...xs), maxX = Math.max(...xs), minY = Math.min(...ys), maxY = Math.max(...ys);
    const rect = clipPx.length === 2 || (clipPx.length === 4 && xs.every(x => Math.abs(x - minX) < 1e-6 || Math.abs(x - maxX) < 1e-6) && ys.every(y => Math.abs(y - minY) < 1e-6 || Math.abs(y - maxY) < 1e-6));
    if (!rect) return out;
    L = Math.max(0, minX); R = Math.min(w, maxX); T = Math.max(0, minY); B = Math.min(h, maxY);
    if (!(R > L) || !(B > T)) return out;
  }
  // 画像の画素の位置 (px, py。y は上から) を図面の点にする (挿入点と、1 画素の横・縦の向き u・v から)
  const P = (px: number, py: number) => new Point2D(ins[0] + u[0] * px + v[0] * (h - py), ins[1] + u[1] * px + v[1] * (h - py));
  const pr = EntityProperties.of(props.handle, props.layerName, props.color, props.lineTypeName, props.lineWeightMm);
  pr.rasterIdx = rasters.length;
  const V = CadPolyline.Vertex;
  const frame = new CadPolyline([new V(P(L, B), 0), new V(P(L, T), 0), new V(P(R, T), 0), new V(P(R, B), 0)], true, pr);
  const raw = name.replaceAll('\\', '/');
  const file = raw.split('/').pop() || null;
  // 相対の道なら、図面のフォルダーから下のフォルダー (「./」「../」は除き、上へは辿らない)
  const rel = !/^([a-zA-Z]:|\/)/.test(raw) && raw.includes('/') ? raw.split('/').slice(0, -1).filter(x => x && x !== '.').join('/') : '';
  const r: SxfRaster = { figId: '', name, file };
  if (rel && !rel.split('/').includes('..')) r.dir = rel + '/';
  if (L > 0 || T > 0 || R < w || B < h) r.crop = { left: L / w, bottom: (h - B) / w, width: (R - L) / w, aspect: (B - T) / (R - L) };
  rasters.push(r);
  // 枠の代わりに描けるよう、外の枠も名札も同じ番号にする (描けたら描かない)
  const lab = out.slice(1).map(e => { const q = e.properties(); const c = EntityProperties.of(q.handle, q.layerName, q.color, q.lineTypeName, q.lineWeightMm); c.rasterIdx = pr.rasterIdx; e._props = c; return e; });
  return [frame, ...lab];
}
// -------------------------------------------------------------------------------------------------
// 【追加 0.580】3D メッシュを面や格子の輪郭に展開する (0.106 で DxfReader に足したものをここへ移し、DWG も使う)。
// メッシュでなければ null を返す。
//   polyFlags bit 6 (64) … ポリフェイスメッシュ
//   polyFlags bit 4 (16) … M×N の多角形メッシュ (71=M, 72=N)
export function buildMeshEntitiesTs(vrecs: { x: number; y: number; b: number; flags: number; idx: number[] }[], polyFlags: number, polyM: number, polyN: number, props: EntityProperties) {
  if (!vrecs || vrecs.length === 0) return null;
  const isPolyface = (polyFlags & 64) !== 0;
  const isMesh = (polyFlags & 16) !== 0;
  if (!isPolyface && !isMesh) return null;
  const out = [];
  if (isPolyface) {
    // 座標を持つ頂点(70 に 64 のビット)と、面の定義(64 が無い)を分ける
    const pts = [];
    const faces = [];
    for (const v of vrecs) {
      if ((v.flags & 64) !== 0) pts.push(new Point2D(v.x, v.y));
      else if ((v.flags & 128) !== 0 && v.idx.length) faces.push(v.idx);
    }
    if (pts.length === 0) return null;
    if (faces.length === 0) {
      // 面の定義が無ければ頂点だけの折れ線として扱う
      return null;
    }
    for (const f of faces) {
      // 【変更 0.971】負の番号は「その頂点から始まる辺は見えない」、0 は面の頂点の終わり (R12 の仕様書の VERTEX、2012 の POLYLINE の
      // ポリフェイスメッシュ)。0.970 までは番号の符号を見ずに全部の辺を引き、三角に分けた面の分け目の線まで出た
      const vs: { p: Point2D; vis: boolean }[] = [];
      for (const raw of f) {
        if (!raw) break;
        const i = Math.abs(raw);
        if (i >= 1 && i <= pts.length) vs.push({ p: pts[i - 1], vis: raw > 0 });
      }
      const loop = [];
      for (const v of vs) {
        const last = loop.length ? loop[loop.length - 1].point : null;
        if (!last || last.x !== v.p.x || last.y !== v.p.y) loop.push(new CadPolyline.Vertex(v.p, 0));
      }
      if (loop.length < 2) continue;
      if (vs.every(v => v.vis) || vs.length < 2) { out.push(new CadPolyline(loop, loop.length >= 3, props)); continue; }
      const n = vs.length, edges = n >= 3 ? n : 1;
      for (let k = 0; k < edges; k++) {
        const a = vs[k], b = vs[(k + 1) % n];
        if (!a.vis || (a.p.x === b.p.x && a.p.y === b.p.y)) continue;
        out.push(new CadPolyline([new CadPolyline.Vertex(a.p, 0), new CadPolyline.Vertex(b.p, 0)], false, props));
      }
    }
    return out.length ? out : null;
  }
  // M×N の多角形メッシュ。行と列の線を引く。
  const m = polyM,
    n = polyN;
  const pts = vrecs.filter(v => (v.flags & 128) === 0 || (v.flags & 64) !== 0)
    .map(v => new Point2D(v.x, v.y));
  if (m < 2 || n < 2 || pts.length < m * n) return null;
  // 【変更 0.971】70 の 1 は M の向きに閉じる、32 は N の向きに閉じる (仕様書の POLYLINE の 70)。0.970 までは閉じる辺を引かなかった
  const closedM = (polyFlags & 1) !== 0, closedN = (polyFlags & 32) !== 0;
  for (let i = 0; i < m; i++) {
    const row = [];
    for (let j = 0; j < n; j++) row.push(new CadPolyline.Vertex(pts[i * n + j], 0));
    if (row.length >= 2) out.push(new CadPolyline(row, closedN, props));
  }
  for (let j = 0; j < n; j++) {
    const col = [];
    for (let i = 0; i < m; i++) col.push(new CadPolyline.Vertex(pts[i * n + j], 0));
    if (col.length >= 2) out.push(new CadPolyline(col, closedM, props));
  }
  return out.length ? out : null;
}
