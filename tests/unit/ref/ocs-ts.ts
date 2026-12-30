// 【凍結 0.11481】0.11441 の src/cad-engine/dwg-helpers.ts の ellipseParams・ocsMatrix・ocsApply・applyOcs・flipOcs・hatchPatLinear・flipText の写し
//   (関数にし、名前に Ts を付けた。import の位置だけ直した)。本体からは使わず、直さない。計算は rust/kernels の cad_geom.rs (cad_ocs)
import { CadArc, CadCircle, CadEllipse, CadEntity, CadHatch, CadInsert, CadLine, CadPolyline, CadSolid, CadText, Point2D } from '../../../src/cad-engine/common/model';
import { DocumentPostProcessor } from '../../../src/cad-engine/common/post-process';

// 【追加 0.953】法線が下向き (0, 0, -1) のだ円弧のパラメーター。だ円の中心と長軸は WCS だが、パラメーターは法線のまわりを反時計回りに
// 進むので、上から見ると時計回りになる。始まりと終わりを入れ替えて符号を返す。0.952 までは法線を見ず、鏡像にしただ円弧の
// 「残りの側」を描いた (全周のだ円は同じ。0.952 のレビュー G-9)
export function ellipseParamsTs(sp: number, ep: number, nz: number): [number, number] {
  if (!(nz < 0) || !Number.isFinite(sp) || !Number.isFinite(ep)) return [sp, ep];
  const span = ep - sp, TAU = Math.PI * 2;
  if (Math.abs(Math.abs(span) - TAU) < 1e-9 || Math.abs(span) < 1e-12) return [sp, ep];
  let a = -ep, b = -sp;
  // 【修正 0.1147】とても大きい値 (1e20 など) では TAU を足しても数が変わらず、輪が終わらなかった (LibreDWG 0.15 の GHSA-46mp =
  // 線の様式の角度を 0〜2π に寄せる輪が終わらなかったのと同じ型。DWG・DXF の下向きのだ円弧)。ふつうの値は今までどおり足して寄せ、
  // 大きな値は割った余りで寄せる (幅 ep − sp は変えない)
  if (a < -TAU * 64) {
    const a2 = ((a % TAU) + TAU) % TAU, b2 = a2 + (b - a);
    return Number.isFinite(b2) ? [a2, b2] : [sp, ep];
  }
  while (a < 0) { a += TAU; b += TAU; }
  return [a, b];
}
// 押し出しの向きが (0, 0, -1) の図形 (裏から見て描いた図形) を、左右を返して表から見た形にする
// 【変更 0.8202】DxfReader (0.971) から移した (DWG の傾いた押し出しでも使う)
export function ocsMatrixTs(nx: number, ny: number, nz: number) {
  let ax: number, ay: number, az: number;
  if (Math.abs(nx) < 1 / 64 && Math.abs(ny) < 1 / 64) { ax = nz; ay = 0; az = -nx; }
  else { ax = -ny; ay = nx; az = 0; }
  const la = Math.hypot(ax, ay, az); ax /= la; ay /= la; az /= la;
  let bx = ny * az - nz * ay, by = nz * ax - nx * az;
  const bz = nx * ay - ny * ax, lb = Math.hypot(bx, by, bz); bx /= lb; by /= lb;
  return { a: ax, b: bx, c: ay, d: by };
}
// 【追加 0.971】OCS の図形に (a b; c d) と平行移動 (tx, ty) を掛ける。文字・ブロックは向きと尺度を近似で合わせる (せん断は持たない)
export function ocsApplyTs(e: CadEntity, a: number, b: number, c: number, d: number, tx: number, ty: number): CadEntity {
  const tp = (q: Point2D) => new Point2D(a * q.x + b * q.y + tx, c * q.x + d * q.y + ty);
  const det = a * d - b * c;
  const axis = (deg: number) => {
    const t = deg * Math.PI / 180, ux = a * Math.cos(t) + b * Math.sin(t), uy = c * Math.cos(t) + d * Math.sin(t);
    const k = Math.hypot(ux, uy) || 1;
    return { rot: Math.atan2(uy, ux) * 180 / Math.PI, kx: k, ky: det / k };
  };
  const props = e._props;
  if (e instanceof CadArc) {
    const a0 = (e.isCw ? e.ea : e.sa) * Math.PI / 180, a1 = (e.isCw ? e.sa : e.ea) * Math.PI / 180;
    const q = DocumentPostProcessor.linearEllipse(e.r, 0, 0, e.r, a0, a1 > a0 ? a1 : a1 + 2 * Math.PI, a, b, c, d);
    return new CadEllipse(tp(e.centerPt), new Point2D(q.mx, q.my), q.ratio, q.sp, q.ep, props);
  }
  if (e instanceof CadCircle) {
    const q = DocumentPostProcessor.linearEllipse(e.r, 0, 0, e.r, 0, 2 * Math.PI, a, b, c, d);
    return new CadEllipse(tp(e.centerPt), new Point2D(q.mx, q.my), q.ratio, q.sp, q.ep, props);
  }
  if (e instanceof CadPolyline) {
    const pts = e.verticesArr.some(v => v.bulge) ? DocumentPostProcessor.bulgePoints(e.verticesArr, e.closedFlag) : e.verticesArr.map(v => v.point);
    const out = new CadPolyline(pts.map(q => new CadPolyline.Vertex(tp(q), 0)), e.closedFlag, props);
    if (e.segDash && !e.verticesArr.some(v => v.bulge)) out.segDash = true;   // 【追加 0.2841】ふくらみを点に分けたときは写さない
    return out;
  }
  if (e instanceof CadSolid) { e.p1 = tp(e.p1); e.p2 = tp(e.p2); e.p3 = tp(e.p3); e.p4 = tp(e.p4); return e; }
  if (e instanceof CadInsert) {
    const r = axis(e.rot || 0);
    e.pos = tp(e.pos); e.rot = r.rot; e.sx = e.sx * r.kx; e.sy = e.sy * r.ky;
    return e;
  }
  if (e instanceof CadText) {
    const r = axis(e.rot || 0);
    e.pos = tp(e.pos);
    if (e.alignPt) e.alignPt = tp(e.alignPt);
    e.rot = r.rot;
    const ky = Math.abs(r.ky);
    if (ky > 1e-9) { e.h = e.h * ky; e.wf = (e.wf || 1) * r.kx / ky; }
    if (det < 0) e.mirror = ((e.mirror || 0) ^ 4) || undefined;
    return e;
  }
  if (e instanceof CadHatch) { e.boundariesArr = e.boundariesArr.map(l => l.map(tp)); hatchPatLinearTs(e, a, b, c, d, tp); return e; }   // 【変更 0.977】模様の線も
  if (e instanceof CadLine) { e.startPt = tp(e.startPt); e.endPt = tp(e.endPt); return e; }
  return e;
}
// 【追加 0.8202】DWG の図形の押し出し (OCS) を WCS の XY に写す。上向きはそのまま、真下向きは今までの flipOcs (左右の裏返し)、
//   傾いたものは任意軸のアルゴリズムの行列を掛ける (DXF の flipByCodes と同じ。円・円弧は楕円になる)。elev は OCS の Z (高さ)。
//   0.8201 までは DWG では真下向きしか見ず、UCS を X 軸のまわりに回して描いた文字・円・ブロック (omd-test-drawings の normals・textplace)
//   が傾けずに出た。戻り値を使う (円・円弧・折れ線は新しい図形になる)
export function applyOcsTs(e: CadEntity, ex: number[] | null | undefined, elev = 0): CadEntity {
  if (!ex || ex.length < 3) return e;
  const len = Math.hypot(ex[0], ex[1], ex[2]);
  if (!(len > 0) || !Number.isFinite(len)) return e;
  const nx = ex[0] / len, ny = ex[1] / len, nz = ex[2] / len;
  if (Math.abs(nx) < 1e-9 && Math.abs(ny) < 1e-9) { if (nz < 0) flipOcsTs(e, [0, 0, -1]); return e; }
  const m = ocsMatrixTs(nx, ny, nz), z = Number.isFinite(elev) ? elev : 0;
  return ocsApplyTs(e, m.a, m.b, m.c, m.d, z * nx, z * ny);
}
export function flipOcsTs(e: CadEntity, ex: number[] | null | undefined) {
  if (!ex || !(ex[2] < 0) || Math.abs(ex[0]) > 1e-6 || Math.abs(ex[1]) > 1e-6) return;
  const fx = (p: Point2D) => new Point2D(-p.x, p.y);
  if (e instanceof CadArc) {
    const sa = e.sa, ea = e.ea;
    e.centerPt = fx(e.centerPt); e.sa = 180 - ea; e.ea = 180 - sa;
  } else if (e instanceof CadCircle) e.centerPt = fx(e.centerPt);
  else if (e instanceof CadPolyline) e.verticesArr = e.verticesArr.map(v => new CadPolyline.Vertex(fx(v.point), -v.bulge));
  else if (e instanceof CadSolid) { e.p1 = fx(e.p1); e.p2 = fx(e.p2); e.p3 = fx(e.p3); e.p4 = fx(e.p4); }
  else if (e instanceof CadInsert) { e.pos = fx(e.pos); e.sx = -e.sx; e.rot = -e.rot; }
  else if (e instanceof CadText) { flipTextTs(e); }
  else if (e instanceof CadHatch) { e.boundariesArr = e.boundariesArr.map(l => l.map(fx)); hatchPatLinearTs(e, -1, 0, 0, 1, fx); }
}
/** 【追加 0.977】ハッチングの模様の線の組 (向き・基準点・ずれ・破線) と角度に、線形の変換 (a b; c d) と点の変換 tp を掛ける。
 * 0.976 までは押し出しが負・斜めのハッチングで輪だけを直し、模様の向きは OCS のままだった (鏡像の図面の斜線が逆向き) */
export function hatchPatLinearTs(e: CadHatch, a: number, b: number, c: number, d: number, tp: (q: Point2D) => Point2D) {
  const dirDeg = (deg: number) => { const r = deg * Math.PI / 180; return Math.atan2(c * Math.cos(r) + d * Math.sin(r), a * Math.cos(r) + b * Math.sin(r)) * 180 / Math.PI; };
  if (Number.isFinite(e.ang)) e.ang = dirDeg(e.ang);
  if (e.grad) e.grad = { ...e.grad, ang: dirDeg(e.grad.ang) };   // 【追加 0.4164】グラデーションの向き
  if (e.patLines) e.patLines = e.patLines.map(l => {
    const r = l.a * Math.PI / 180, ux = Math.cos(r), uy = Math.sin(r);
    const Ux = a * ux + b * uy, Uy = c * ux + d * uy, k = Math.hypot(Ux, Uy) || 1;
    const q = tp(new Point2D(l.x, l.y));
    return { a: Math.atan2(Uy, Ux) * 180 / Math.PI, x: q.x, y: q.y, dx: a * l.dx + b * l.dy, dy: c * l.dx + d * l.dy, dash: e.patPaper ? l.dash : l.dash.map(v => v * k) };
  });
}
export function flipTextTs(e: CadText) {
  const a: any = e;
  if (a.pos) a.pos = new Point2D(-a.pos.x, a.pos.y);
  // 【修正 0.857】位置合わせ点の欄は alignPt。0.802 までは無い欄 align を見ていたので、押し出しが負の文字 (鏡像の図面・裏返したブロック) で
  // 中央・右寄せなどの文字だけ位置が反転されず、反対側に出た (0.802 のレビューの C5)
  if (a.alignPt) a.alignPt = new Point2D(-a.alignPt.x, a.alignPt.y);
  if (typeof a.rot === 'number') a.rot = 180 - a.rot;
  // 【追加 0.952】180 度から引いただけでは上下が逆になる (字が逆さで、基準線の下に出た)。上下の鏡像を足して、左右の鏡像にする
  a.mirror = ((a.mirror || 0) ^ 4) || undefined;
}
