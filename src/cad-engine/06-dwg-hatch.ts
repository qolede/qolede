// 【追加 0.580】HATCH の境界を点の列にする部品と、DWG の HATCH の読み取り。
// 決まりは ODA の DWG 仕様書と、ezdwg (MIT, monozukuri-ai) の CHANGELOG に書かれた失敗の型で確かめた。コードは写していない。
//   ・R2007 以降は模様の名前・グラデーションの名前が文字列のストリームにあり、データのビットを使わない
//   ・R2010 以降のスプラインの辺は、フィットポイントの後に始点終点の接線の組を持つが、
//     フィットポイントが 0 個のときは接線の組が無いことがある (AutoCAD 2018 の図面)
import { DWG_ITEM_COUNT } from '../common/limits';
import { CadHatch, EntityProperties, Point2D } from './00-model';
import type { HatchPatLine } from './00-model';
import type { DwgBitReader } from './06-dwg-bits';
import { DwgHelpers } from './06-dwg-helpers';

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
export function hatchLineSpacing(angleRad: number, ox: number, oy: number) {
  return Math.abs(-Math.sin(angleRad) * ox + Math.cos(angleRad) * oy);
}
function pt2(r: DwgBitReader) { const x = r.readRD(), y = r.readRD(); return new Point2D(x, y); }
function checkCount(n: number, what: string) {
  if (!(n >= 0 && n <= DWG_ITEM_COUNT)) throw new RangeError('HATCH: ' + what + ' の数が正しくない (' + n + ')');
  return n;
}
/** HATCH の本体を読む。ver は 15 (R2000)・18 (R2004)・21 (R2007)・24 以降 */
export function readDwgHatch(r: DwgBitReader, sr: DwgBitReader | null, ver: number, props: EntityProperties): CadHatch {
  const T = () => (ver >= 21 ? (sr ? sr.readTU() : '') : r.readText());
  if (ver >= 18) {   // グラデーション
    r.readBL(); r.readBL(); r.readBD(); r.readBD(); r.readBL(); r.readBD();
    const nc = checkCount(r.readBL(), 'グラデーションの色');
    for (let i = 0; i < nc; i++) { r.readBD(); r.readBS(); r.readBL(); r.readUnsignedByte(); }
    T();
  }
  r.readBD();    // 高さ
  const extrusion = r.read3BD();
  const name = T();
  const solid = r.readBit();
  r.readBit();   // 自動調整
  const nPaths = checkCount(r.readBL(), '境界');
  const loops: Point2D[][] = [];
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
    if (loop.length) loops.push(loop);
  }
  // 模様の定義。ここから先が読めなくても、境界は描ける
  // 【変更 0.953】ハッチングの方式 (DXF の 75) と、模様の線の組の全部 (角度・基準点・ずれ・破線) を持つ (DXF は 0.706 から)。
  // 0.952 までは DWG では 1 本目の線の組の角度と間隔だけを使い、網目の模様 (ANSI37・NET) が片方向だけ、破線の模様が実線になり、
  // 「外側だけ」「内側も塗る」の方式も 1 つおきの塗りになった (0.952 のレビュー G-5)
  let ang = 0, sp = NaN, hStyle = 0;
  const patLines: HatchPatLine[] = [];
  try {
    hStyle = r.readBS(); r.readBS();
    if (!solid) {
      const pa = r.readBD(), scale = r.readBD();
      r.readBit();
      const nl = checkCount(r.readBS(), '模様の線');
      for (let i = 0; i < nl; i++) {
        const la = r.readBD(), bx = r.readBD(), by = r.readBD();
        const ox = r.readBD(), oy = r.readBD(), nd = checkCount(r.readBS(), '破線');
        const dash: number[] = [];
        for (let k = 0; k < nd; k++) dash.push(r.readBD());
        if ([la, bx, by, ox, oy].every(Number.isFinite) && dash.every(Number.isFinite)) patLines.push({ a: la * 180 / Math.PI, x: bx, y: by, dx: ox, dy: oy, dash });
        if (i === 0) { const d = hatchLineSpacing(la, ox, oy); if (d > 0) { sp = d; ang = la * 180 / Math.PI; } }
      }
      if (!(sp > 0)) { sp = 3.175 * (scale || 1); ang = pa * 180 / Math.PI; }
    }
  } catch { if (!(sp > 0)) sp = 5; patLines.length = 0; }
  const isSolid = solid || /^solid$/i.test((name || '').trim());
  const hatch = new CadHatch(loops, isSolid ? CadHatch.HatchType.SOLID : CadHatch.HatchType.PREDEFINED, name || '', ang, sp, props);
  if (hStyle === 1 || hStyle === 2) hatch.style = hStyle;
  if (!isSolid && patLines.length) hatch.patLines = patLines;
  DwgHelpers.flipOcs(hatch, extrusion);
  return hatch;
}
