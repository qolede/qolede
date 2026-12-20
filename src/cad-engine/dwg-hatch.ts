// 【追加 0.580】HATCH の境界を点の列にする部品と、DWG の HATCH の読み取り。
// 決まりは ODA の DWG 仕様書と、ezdwg (MIT, monozukuri-ai) の CHANGELOG に書かれた失敗の型で確かめた。コードは写していない。
//   ・R2007 以降は模様の名前・グラデーションの名前が文字列のストリームにあり、データのビットを使わない
//   ・R2010 以降のスプラインの辺は、フィットポイントの後に始点終点の接線の組を持つが、
//     フィットポイントが 0 個のときは接線の組が無いことがある (AutoCAD 2018 の図面)
import { CadColor, CadHatch, CadPolyline, EntityProperties, hatchGradient, Point2D } from './model';
import type { CadHatchGradient } from './model';   // 【追加 0.4164】
import type { CadEntity } from './model';
import type { HatchPatLine } from './model';
import { DwgHelpers } from './dwg-helpers';

// 【削除 0.11002】sweepOf・arcEdgePoints・ellipseEdgePoints・bulgePathPoints・splineEdgePoints・appendEdge。ハッチングの境界の辺を点にする所は
// 計算の部品 (rust/kernels の cad_geom.rs) に移した (DWG は dwg_ent.rs、DXF は dxf_doc.rs が呼ぶ)。0.11001 までの写しは tests/unit/ref/dwg-ts/dwg-hatch.ts
/** 模様の線の間隔 (線の向きに直角なずれ) */
function hatchLineSpacing(angleRad: number, ox: number, oy: number) {
  return Math.abs(-Math.sin(angleRad) * ox + Math.cos(angleRad) * oy);
}
/** 【変更 0.10722】HATCH の本体の読み (並びは仕様書 20.4.75) は rust/kernels の dwg_ent.rs に移した。ここは部品が返した数 (R は REC、
 *  F は OUT_F64 の並び。中身は dwg_ent.rs の hatch の説明) と文字から境界の点・模様・グラデーションを作るだけ */
export function buildDwgHatch(R: ArrayLike<number>, F: ArrayLike<number>, name: string, gradName: string, ver: number, props: EntityProperties): CadHatch | null {
  let at = 0;
  const color = (): CadColor | null => {
    const k = F[at], a = F[at + 1];
    at += 2;
    return k === 2 ? new CadColor(CadColor.RGB, (a >> 16) & 255, (a >> 8) & 255, a & 255) : k === 1 ? CadColor.byIndex(a) : null;
  };
  const pt = () => { const q = new Point2D(F[at], F[at + 1]); at += 2; return q; };
  let grad: CadHatchGradient | null = null;
  if (ver >= 18) {   // 【変更 0.4164】グラデーションを読んで使う (0.4163 までは読み飛ばした)
    const on = F[at], ang = F[at + 1], shift = F[at + 2], one = F[at + 3] !== 0, tint = F[at + 4], nc = F[at + 5];
    at += 6;
    const cols: CadColor[] = [];
    for (let i = 0; i < nc; i++) { const c = color(); if (c) cols.push(c); }
    grad = on ? hatchGradient(gradName, ang, shift, one, tint, cols) : null;
  }
  const elev = R[2], extrusion = [R[3], R[4], R[5]], solid = R[9] !== 0;   // 高さ (【変更 0.8202】傾いた押し出しで使う)
  // 【変更 0.11002】境界は部品が点の列にして返す (辺を点にするのは cad_geom.rs)。0.11001 まではここで辺の種類ごとに点にした
  const nPaths = F[at++];
  const loops: Point2D[][] = [], tb: number[] = [];
  for (let i = 0; i < nPaths; i++) {
    const flag = F[at], n = F[at + 1];
    at += 2;
    const loop: Point2D[] = [];
    for (let j = 0; j < n; j++) loop.push(pt());
    if (loop.length) { if (flag & 8) tb.push(loops.length); loops.push(loop); }   // 【追加 0.8203】文字の枠の境界 (8) の番号を控える
  }
  // 模様の定義。ここから先が読めなくても、境界は描ける
  // 【変更 0.953】ハッチングの方式 (DXF の 75) と、模様の線の組の全部 (角度・基準点・ずれ・破線) を持つ (DXF は 0.706 から)。
  // 0.952 までは DWG では 1 本目の線の組の角度と間隔だけを使い、網目の模様 (ANSI37・NET) が片方向だけ、破線の模様が実線になり、
  // 「外側だけ」「内側も塗る」の方式も 1 つおきの塗りになった (0.952 のレビュー G-5)
  const hStyle = F[at], patOk = F[at + 1] === 0;
  const pat: DwgPattern = { ang: 0, sp: NaN, lines: [] };
  if (!solid) patternFrom(F, at + 2, patOk, pat);
  if (!patOk) { if (!(pat.sp > 0)) pat.sp = 5; pat.lines.length = 0; }
  // 【追加 0.8203】文字の枠の境界 (path の 8) を DXF の 92 の 8 と同じに扱う: 通常の方式では塗らずに抜き (枠だけのときは普通に塗る)、
  //   外側だけ・無視の方式では捨てて塗り通す (枠だけなら描かない)。0.8202 までは DWG では印を読まず、枠も普通の境界として 1 つおきに塗った
  if (tb.length && (hStyle === 1 || hStyle === 2)) {
    const drop = new Set(tb), rest = loops.filter((_, k) => !drop.has(k));
    if (!rest.length) return null;
    return makeHatch(rest, solid, name, pat, hStyle, props, extrusion, grad, elev);
  }
  const hatch = makeHatch(loops, solid, name, pat, hStyle, props, extrusion, grad, elev);
  if (tb.length && tb.length < loops.length) hatch.textBoxes = tb;
  return hatch;
}
/** 【追加 0.1171】模様の定義 (角度・尺度・二重の印・線の組)。HATCH と MPOLYGON で共通 */
interface DwgPattern { ang: number; sp: number; lines: HatchPatLine[]; }
// 【変更 0.10722】模様の定義 (角度・尺度・二重の印・線の組と破線の並び) の読みは dwg_ent.rs の hatch_pattern。ここは F[at] の角度・尺度・
// 読み終えた線の組の数と線の組から pat を作る。読み終えていれば (done)、模様の線が無いとき既定の間隔 3.175 × 尺度
function patternFrom(F: ArrayLike<number>, at: number, done: boolean, pat: DwgPattern) {
  const pa = F[at], scale = F[at + 1], nl = F[at + 2];
  at += 3;
  for (let i = 0; i < nl; i++) {
    const la = F[at], bx = F[at + 1], by = F[at + 2], ox = F[at + 3], oy = F[at + 4], nd = F[at + 5];
    at += 6;
    const dash: number[] = [];
    for (let k = 0; k < nd; k++) dash.push(F[at++]);
    if ([la, bx, by, ox, oy].every(Number.isFinite) && dash.every(Number.isFinite)) pat.lines.push({ a: la * 180 / Math.PI, x: bx, y: by, dx: ox, dy: oy, dash });
    if (i === 0) { const d = hatchLineSpacing(la, ox, oy); if (d > 0) { pat.sp = d; pat.ang = la * 180 / Math.PI; } }
  }
  if (done && !(pat.sp > 0)) { pat.sp = 3.175 * (scale || 1); pat.ang = pa * 180 / Math.PI; }
}
// 読んだ境界・塗り・模様からハッチングを作る。名前が SOLID でも塗りつぶしにし、押し出しが負なら左右を返す
function makeHatch(loops: Point2D[][], solid: boolean, name: string, pat: DwgPattern, hStyle: number, props: EntityProperties, extrusion: number[], grad: CadHatchGradient | null = null, elev = 0) {
  const isSolid = solid || /^solid$/i.test((name || '').trim());
  const hatch = new CadHatch(loops, isSolid ? CadHatch.HatchType.SOLID : CadHatch.HatchType.PREDEFINED, name || '', pat.ang, pat.sp, props);
  if (hStyle === 1 || hStyle === 2) hatch.style = hStyle;
  if (isSolid) hatch.opaque = true;   // 【追加 0.3435】塗りつぶしは不透明に、境界は引かない (DXF と同じ)
  if (grad && isSolid) hatch.grad = grad;   // 【追加 0.4164】
  if (!isSolid && pat.lines.length) hatch.patLines = pat.lines;
  return DwgHelpers.applyOcs(hatch, extrusion, elev) as CadHatch;   // 【変更 0.8202】傾いた押し出しも (0.8201 までは真下向きだけ)
}
/** 【追加 0.1171】MPOLYGON (AutoCAD Map などの多角形) の本体。HATCH に似るが並びが違う (ODA の書く形。LibreCAD の libdxfrw の
 *  DRW_MPolygon::parseDwg の説明と LibreDWG の dwg.spec の情報による):
 *  版 BS・(R2004 から) グラデーション・高さ BD・押し出し 3BD・模様の名前 T・塗りの印 B (自動調整の印は無い)・境界の数 BL、
 *  境界ごとに 閉じの印 B・ふくらみの印 B・頂点の数 BL・頂点 2RD (とふくらみ BD) (辺の境界・元の図形の数は無い)、
 *  模様の種類 BS (方式の BS は無い)・塗りでなければ模様の定義、塗りの色 CMC・x 方向 2RD・つぶれた境界の数 BL。
 *  【変更 0.10723】読みは rust/kernels の dwg_ent.rs (mpolygon)。ここは部品が返した数 (R は REC、F は OUT_F64) から境界・模様を作るだけ。
 *  塗りの色は fill に返す (番号 0・256 なら null で、図形の色で塗る) */
export function buildDwgMPolygon(R: ArrayLike<number>, F: ArrayLike<number>, name: string, props: EntityProperties, out: MPolygonTail): CadHatch {
  const extrusion = [R[2], R[3], R[4]], solid = R[8] !== 0, stage = R[9];
  let at = 0;
  const nPaths = F[at++];
  const loops: Point2D[][] = [], closedList: boolean[] = [];
  // 【変更 0.11002】ふくらみは部品が点の列にして返す (cad_geom.rs)。閉じていない境界は、輪郭線を閉じずに描く (塗りは終わりから始めへまっすぐ閉じる)
  for (let i = 0; i < nPaths; i++) {
    const closed = F[at] !== 0, n = F[at + 1];
    at += 2;
    const loop: Point2D[] = [];
    for (let j = 0; j < n; j++) { loop.push(new Point2D(F[at], F[at + 1])); at += 2; }
    if (loop.length) { loops.push(loop); closedList.push(closed); }
  }
  const pat: DwgPattern = { ang: 0, sp: NaN, lines: [] };
  if (!solid && stage >= 1) patternFrom(F, at, stage >= 2, pat);
  if (stage >= 3) { const k = R[10], a = R[11]; out.fill = k === 2 ? new CadColor(CadColor.RGB, (a >> 16) & 255, (a >> 8) & 255, a & 255) : k === 1 ? CadColor.byIndex(a) : null; }
  if (stage >= 4) {
    // 【追加 0.3437】ずらし (DXF の 11・21) だけ境界と模様をずらす (DXF と同じ)
    const ox = R[12], oy = R[13];
    if (Number.isFinite(ox) && Number.isFinite(oy) && (ox !== 0 || oy !== 0)) {
      for (let k = 0; k < loops.length; k++) loops[k] = loops[k].map(q => new Point2D(q.x + ox, q.y + oy));
      for (const l of pat.lines) { l.x += ox; l.y += oy; }
    }
  } else if (!(pat.sp > 0)) pat.sp = 5;   // 後ろの欄が読めなかった (前の try と同じ)
  out.loops = loops;
  out.closed = closedList;
  out.extrusion = extrusion;
  return makeHatch(loops, solid, name, pat, 0, props, extrusion);
}
/** 【追加 0.1171】MPOLYGON の塗りの色と、輪郭を描くための境界・押し出し */
export interface MPolygonTail { fill?: CadColor | null; loops?: Point2D[][]; closed?: boolean[]; extrusion?: number[]; }
/** 【追加 0.1171】MPOLYGON の塗りの後ろに、境界ごとの閉じた輪郭線を足す (DWG・DXF で共通)。輪郭線は図形の色で描く */
export function mpolygonParts(hatch: CadHatch, loops: Point2D[][], lineProps: EntityProperties, extrusion?: number[], closed?: boolean[]): CadEntity[] {
  const out: CadEntity[] = [hatch];
  for (let i = 0; i < loops.length; i++) {
    const l = loops[i];
    if (l.length < 2) continue;
    const pl = new CadPolyline(l.map(q => new CadPolyline.Vertex(q, 0)), !closed || closed[i] !== false, lineProps);
    if (extrusion) DwgHelpers.flipOcs(pl, extrusion);
    out.push(pl);
  }
  return out;
}
