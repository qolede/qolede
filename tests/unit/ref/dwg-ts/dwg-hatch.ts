// 【凍結】55e928e の src/cad-engine/dwg-hatch.ts の写し (tools/dwg-freeze.mjs が作った。import の置き場以外そのまま)。本体からは使わず、直さない。
// 【追加 0.580】HATCH の境界を点の列にする部品と、DWG の HATCH の読み取り。
// 決まりは ODA の DWG 仕様書と、ezdwg (MIT, monozukuri-ai) の CHANGELOG に書かれた失敗の型で確かめた。コードは写していない。
//   ・R2007 以降は模様の名前・グラデーションの名前が文字列のストリームにあり、データのビットを使わない
//   ・R2010 以降のスプラインの辺は、フィットポイントの後に始点終点の接線の組を持つが、
//     フィットポイントが 0 個のときは接線の組が無いことがある (AutoCAD 2018 の図面)
import { DWG_ITEM_COUNT } from '../../../../src/common/limits';
import { CadColor, CadHatch, CadPolyline, EntityProperties, hatchGradient, Point2D } from '../../../../src/cad-engine/common/model';
import type { CadHatchGradient } from '../../../../src/cad-engine/common/model';   // 【追加 0.4164】
import type { CadEntity } from '../../../../src/cad-engine/common/model';
import type { HatchPatLine } from '../../../../src/cad-engine/common/model';
import type { DwgBitReader } from './dwg-bits';
import { DwgHelpers } from './dwg-helpers';

const TAU = Math.PI * 2;

/** 開始角から終了角までの角度の差 (ラジアン)。0 のときは 1 周 */
function sweepOf(start: number, end: number) {
  let d = (end - start) % TAU;
  if (d <= 1e-12) d += TAU;
  return d;
}
/** 円弧の辺。角度はラジアン。時計回り (ccw = false) の辺の角度は DXF の決まりどおり逆向きに測る */
export function arcEdgePoints(cx: number, cy: number, r: number, sa: number, ea: number, ccw: boolean): Point2D[] {
  const sw = sweepOf(sa, ea), n = Math.max(2, Math.ceil(sw / TAU * 64)), dir = ccw ? 1 : -1;
  const out: Point2D[] = [];
  for (let i = 0; i <= n; i++) {
    const a = dir * (sa + sw * i / n);
    out.push(new Point2D(cx + r * Math.cos(a), cy + r * Math.sin(a)));
  }
  return out;
}
/** 楕円弧の辺。mx,my は長軸の端までの向き */
export function ellipseEdgePoints(cx: number, cy: number, mx: number, my: number, ratio: number, sa: number, ea: number, ccw: boolean): Point2D[] {
  const sw = sweepOf(sa, ea), n = Math.max(2, Math.ceil(sw / TAU * 96)), dir = ccw ? 1 : -1;
  const out: Point2D[] = [];
  for (let i = 0; i <= n; i++) {
    const a = dir * (sa + sw * i / n), c = Math.cos(a), t = Math.sin(a) * ratio;
    out.push(new Point2D(cx + mx * c - my * t, cy + my * c + mx * t));
  }
  return out;
}
/** 膨らみ付きの折れ線の点の列 */
export function bulgePathPoints(pts: Point2D[], bulges: number[], closed: boolean): Point2D[] {
  const out: Point2D[] = [];
  const n = pts.length;
  for (let i = 0; i < n; i++) {
    out.push(pts[i]);
    const b = bulges[i] || 0;
    if (Math.abs(b) < 1e-10 || (i === n - 1 && !closed)) continue;
    const p = pts[i], q = pts[(i + 1) % n];
    const dx = q.x - p.x, dy = q.y - p.y, c = Math.hypot(dx, dy);
    if (c < 1e-12) continue;
    const th = 4 * Math.atan(b), r = c * (1 + b * b) / (4 * Math.abs(b));
    const k = (1 - b * b) / (4 * b);   // 弦の中点から中心へ (弦の長さに対する比)
    const ox = (p.x + q.x) / 2 - dy * k, oy = (p.y + q.y) / 2 + dx * k;
    const a0 = Math.atan2(p.y - oy, p.x - ox), m = Math.max(2, Math.ceil(Math.abs(th) / TAU * 64));
    for (let j = 1; j < m; j++) {
      const a = a0 + th * j / m;
      out.push(new Point2D(ox + r * Math.cos(a), oy + r * Math.sin(a)));
    }
  }
  return out;
}
/** B スプラインを点の列にする (de Boor)。結び目が合わないときは null */
export function splineEdgePoints(degree: number, knots: number[], ctrl: Point2D[], weights: number[] | null): Point2D[] | null {
  const n = ctrl.length, p = degree;
  if (n < 2 || p < 1 || knots.length < n + p + 1) return null;
  const t0 = knots[p], t1 = knots[n];
  if (!(t1 > t0)) return null;
  const steps = Math.min(512, Math.max(16, n * 8)), out: Point2D[] = [];
  for (let s = 0; s <= steps; s++) {
    const t = s === steps ? t1 : t0 + (t1 - t0) * s / steps;
    let k = p;
    while (k < n - 1 && t >= knots[k + 1]) k++;
    const dx: number[] = [], dy: number[] = [], dw: number[] = [];
    for (let j = 0; j <= p; j++) {
      const w = weights && weights[k - p + j] > 0 ? weights[k - p + j] : 1, c = ctrl[k - p + j];
      dx.push(c.x * w); dy.push(c.y * w); dw.push(w);
    }
    for (let r = 1; r <= p; r++) {
      for (let j = p; j >= r; j--) {
        const i = k - p + j, den = knots[i + p - r + 1] - knots[i];
        const al = den > 0 ? (t - knots[i]) / den : 0;
        dx[j] = (1 - al) * dx[j - 1] + al * dx[j];
        dy[j] = (1 - al) * dy[j - 1] + al * dy[j];
        dw[j] = (1 - al) * dw[j - 1] + al * dw[j];
      }
    }
    if (!(dw[p] > 0)) return null;
    out.push(new Point2D(dx[p] / dw[p], dy[p] / dw[p]));
  }
  return out;
}
/** 辺をつなげる (継ぎ目の同じ点は 1 つにする) */
export function appendEdge(loop: Point2D[], edge: Point2D[]) {
  for (const p of edge) {
    const l = loop[loop.length - 1];
    if (l && Math.abs(l.x - p.x) < 1e-9 && Math.abs(l.y - p.y) < 1e-9) continue;
    loop.push(p);
  }
}
/** 接線らしい実数か (接線の組があるかを、次の 4 つの実数で見分ける) */
function tangentLike(v: number) {
  return Number.isFinite(v) && (v === 0 || (Math.abs(v) >= 1e-9 && Math.abs(v) <= 1e8));
}
/** 模様の線の間隔 (線の向きに直角なずれ) */
function hatchLineSpacing(angleRad: number, ox: number, oy: number) {
  return Math.abs(-Math.sin(angleRad) * ox + Math.cos(angleRad) * oy);
}
function pt2(r: DwgBitReader) { const x = r.readRD(), y = r.readRD(); return new Point2D(x, y); }
function checkCount(n: number, what: string) {
  if (!(n >= 0 && n <= DWG_ITEM_COUNT)) throw new RangeError('HATCH: ' + what + ' の数が正しくない (' + n + ')');
  return n;
}
/** HATCH の本体を読む。ver は 15 (R2000)・18 (R2004)・21 (R2007)・24 以降 */
export function readDwgHatch(r: DwgBitReader, sr: DwgBitReader | null, ver: number, props: EntityProperties): CadHatch | null {
  // 文字を読む (R2007 からは文字の流れ sr から)
  const T = () => (ver >= 21 ? (sr ? sr.readTU() : '') : r.readText());
  const grad = ver >= 18 ? readGradient(r, sr, ver, T) : null;   // 【変更 0.4164】グラデーションを読んで使う (0.4163 までは読み飛ばした)
  const elev = r.readBD();    // 高さ (【変更 0.8202】傾いた押し出しで使う)
  const extrusion = r.read3BD();
  const name = T();
  const solid = r.readBit();
  r.readBit();   // 自動調整
  const nPaths = checkCount(r.readBL(), '境界');
  const loops: Point2D[][] = [], tb: number[] = [];
  for (let i = 0; i < nPaths; i++) {
    const flag = r.readBL();
    const loop: Point2D[] = [];
    if (flag & 2) {   // 折れ線の境界
      const hasB = r.readBit(), closed = r.readBit(), n = checkCount(r.readBL(), '頂点');
      const pts: Point2D[] = [], bs: number[] = [];
      for (let j = 0; j < n; j++) { pts.push(pt2(r)); if (hasB) bs.push(r.readBD()); }
      appendEdge(loop, hasB ? bulgePathPoints(pts, bs, closed) : pts);
    } else {
      const ne = checkCount(r.readBL(), '辺');
      for (let j = 0; j < ne; j++) {
        const ty = r.readUnsignedByte();
        if (ty === 1) {
          const a = pt2(r), b = pt2(r);
          appendEdge(loop, [a, b]);
        } else if (ty === 2) {
          const c = pt2(r), rad = r.readBD(), sa = r.readBD(), ea = r.readBD(), ccw = r.readBit();
          appendEdge(loop, arcEdgePoints(c.x, c.y, rad, sa, ea, ccw));
        } else if (ty === 3) {
          const c = pt2(r), m = pt2(r), ra = r.readBD(), sa = r.readBD(), ea = r.readBD(), ccw = r.readBit();
          appendEdge(loop, ellipseEdgePoints(c.x, c.y, m.x, m.y, ra, sa, ea, ccw));
        } else if (ty === 4) {
          const deg = r.readBL(), rational = r.readBit();
          r.readBit();   // 周期
          const nk = checkCount(r.readBL(), '結び目'), ncp = checkCount(r.readBL(), '制御点');
          const knots: number[] = [], ctrl: Point2D[] = [], ws: number[] = [];
          for (let k = 0; k < nk; k++) knots.push(r.readBD());
          for (let k = 0; k < ncp; k++) { ctrl.push(pt2(r)); if (rational) ws.push(r.readBD()); }
          const fit: Point2D[] = [];
          if (ver >= 24) {
            const nf = checkCount(r.readBL(), 'フィットポイント');
            for (let k = 0; k < nf; k++) fit.push(pt2(r));
            let tangents = nf > 0;
            if (!tangents) {
              const save = r.position();
              try { tangents = [r.readRD(), r.readRD(), r.readRD(), r.readRD()].every(tangentLike); } catch { tangents = false; }
              r.positionSet(save);
            }
            if (tangents) { pt2(r); pt2(r); }
          }
          appendEdge(loop, splineEdgePoints(deg, knots, ctrl, rational ? ws : null) || (fit.length >= 2 ? fit : ctrl));
        } else throw new RangeError('HATCH: 辺の種類が正しくない (' + ty + ')');
      }
    }
    r.readBL();   // 境界の図形の参照の数 (ハンドル部)
    if (loop.length) { if (flag & 8) tb.push(loops.length); loops.push(loop); }   // 【追加 0.8203】文字の枠の境界 (8) の番号を控える
  }
  // 模様の定義。ここから先が読めなくても、境界は描ける
  // 【変更 0.953】ハッチングの方式 (DXF の 75) と、模様の線の組の全部 (角度・基準点・ずれ・破線) を持つ (DXF は 0.706 から)。
  // 0.952 までは DWG では 1 本目の線の組の角度と間隔だけを使い、網目の模様 (ANSI37・NET) が片方向だけ、破線の模様が実線になり、
  // 「外側だけ」「内側も塗る」の方式も 1 つおきの塗りになった (0.952 のレビュー G-5)
  let hStyle = 0;
  const pat: DwgPattern = { ang: 0, sp: NaN, lines: [] };
  try {
    hStyle = r.readBS(); r.readBS();
    if (!solid) readPattern(r, pat);
  } catch { if (!(pat.sp > 0)) pat.sp = 5; pat.lines.length = 0; }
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
// 模様の定義 (角度・尺度・二重の印・線の組と破線の並び) を読む。模様の線が無ければ既定の間隔 3.175 × 尺度
function readPattern(r: DwgBitReader, pat: DwgPattern) {
  const pa = r.readBD(), scale = r.readBD();
  r.readBit();
  const nl = checkCount(r.readBS(), '模様の線');
  for (let i = 0; i < nl; i++) {
    const la = r.readBD(), bx = r.readBD(), by = r.readBD();
    const ox = r.readBD(), oy = r.readBD(), nd = checkCount(r.readBS(), '破線');
    const dash: number[] = [];
    for (let k = 0; k < nd; k++) dash.push(r.readBD());
    if ([la, bx, by, ox, oy].every(Number.isFinite) && dash.every(Number.isFinite)) pat.lines.push({ a: la * 180 / Math.PI, x: bx, y: by, dx: ox, dy: oy, dash });
    if (i === 0) { const d = hatchLineSpacing(la, ox, oy); if (d > 0) { pat.sp = d; pat.ang = la * 180 / Math.PI; } }
  }
  if (!(pat.sp > 0)) { pat.sp = 3.175 * (scale || 1); pat.ang = pa * 180 / Math.PI; }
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
 *  塗りの色は fill に返す (番号 0・256 なら null で、図形の色で塗る) */
export function readDwgMPolygon(r: DwgBitReader, sr: DwgBitReader | null, ver: number, props: EntityProperties, out: MPolygonTail): CadHatch {
  const T = () => (ver >= 21 ? (sr ? sr.readTU() : '') : r.readText());
  r.readBS();   // 版 (DXF の 70)
  if (ver >= 18) readGradient(r, sr, ver, T);   // グラデーション (HATCH と同じ。MPOLYGON は塗りの色で塗る)
  r.readBD();    // 高さ
  const extrusion = r.read3BD();
  const name = T();
  const solid = r.readBit();
  const nPaths = checkCount(r.readBL(), '境界');
  const loops: Point2D[][] = [], closedList: boolean[] = [];
  for (let i = 0; i < nPaths; i++) {
    const closed = r.readBit(), hasB = r.readBit(), n = checkCount(r.readBL(), '頂点');
    const pts: Point2D[] = [], bs: number[] = [];
    for (let j = 0; j < n; j++) { pts.push(pt2(r)); if (hasB) bs.push(r.readBD()); }
    const loop: Point2D[] = [];
    // 閉じていない境界は、輪郭線を閉じずに描く (塗りは終わりから始めへまっすぐ閉じる)
    appendEdge(loop, hasB ? bulgePathPoints(pts, bs, closed) : pts);
    if (loop.length) { loops.push(loop); closedList.push(closed); }
  }
  const pat: DwgPattern = { ang: 0, sp: NaN, lines: [] };
  try {
    r.readBS();   // 模様の種類
    if (!solid) readPattern(r, pat);
    out.fill = readCmc(r, sr, ver);
    // 【追加 0.3437】ずらし (DXF の 11・21) だけ境界と模様をずらす (DXF と同じ)
    const off = pt2(r);
    if (Number.isFinite(off.x) && Number.isFinite(off.y) && (off.x !== 0 || off.y !== 0)) {
      for (let k = 0; k < loops.length; k++) loops[k] = loops[k].map(q => new Point2D(q.x + off.x, q.y + off.y));
      for (const l of pat.lines) { l.x += off.x; l.y += off.y; }
    }
  } catch { if (!(pat.sp > 0)) pat.sp = 5; }
  out.loops = loops;
  out.closed = closedList;
  out.extrusion = extrusion;
  return makeHatch(loops, solid, name, pat, 0, props, extrusion);
}
/** 【追加 0.1171】MPOLYGON の塗りの色と、輪郭を描くための境界・押し出し */
export interface MPolygonTail { fill?: CadColor | null; loops?: Point2D[][]; closed?: boolean[]; extrusion?: number[]; }
/** 【追加 0.1171】色 (CMC)。R2004 からは番号 BS・値 BL (上の 1 バイトが種類: C2 = RGB・C3 = 番号・C1 = 画層)・印 RC と
 *  (印の 1・2 があれば) 色の名前・色見本の名前。それより前は番号の BS だけ。番号が 0 (ByBlock)・256 (ByLayer) なら null */
/** 【追加 0.4164】グラデーション (R2004 から): 印 BL・予約 BL・向き BD (rad)・ずれ BD・1 色 BL・色合い BD・色の数 BL、色ごとに 値 BD・色 CMC、名前 T。
 *  グラデーションでなければ null (読み進めるだけ) */
function readGradient(r: DwgBitReader, sr: DwgBitReader | null, ver: number, T: () => string): CadHatchGradient | null {
  const on = r.readBL(); r.readBL();
  const ang = r.readBD(), shift = r.readBD(), one = r.readBL() !== 0, tint = r.readBD();
  const nc = checkCount(r.readBL(), 'グラデーションの色');
  const cols: CadColor[] = [];
  for (let i = 0; i < nc; i++) { r.readBD(); const c = readCmc(r, sr, ver); if (c) cols.push(c); }
  const name = T();
  return on ? hatchGradient(name, ang, shift, one, tint, cols) : null;
}
// 色の欄 (CMC) を読む。R2004 から (ver 18 以上) は RGB と色の名前・色帳の名前もある。色番号か RGB でない (ByLayer など) なら null
function readCmc(r: DwgBitReader, sr: DwgBitReader | null, ver: number): CadColor | null {
  if (ver < 18) {
    const n = r.readBS();
    return n > 0 && n < 256 ? CadColor.byIndex(n) : null;
  }
  r.readBS();
  const v = r.readBL() >>> 0, f = r.readUnsignedByte();
  const T = () => (ver >= 21 ? (sr ? sr.readTU() : '') : r.readText());
  if (f & 1) T();
  if (f & 2) T();
  const kind = v >>> 24;
  if (kind === 0xC2) return new CadColor(CadColor.RGB, (v >> 16) & 255, (v >> 8) & 255, v & 255);
  if (kind === 0xC3) { const n = v & 255; return n > 0 && n < 256 ? CadColor.byIndex(n) : null; }
  return null;
}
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
