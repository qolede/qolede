// =================================================================================================
// 【追加 0.1072】点群の測定の計算 (作者の依頼「CloudCompare のような機能を」の 2 本目「測定の拡張」)
//   ・点 (座標と点の値)・距離 (斜距離・水平・高低差・勾配)・角度 (3 点。3D と水平)・面積 (水平に写した面積・斜めの面積・周長)・
//     折れ線 (延長・水平の延長)
//   ・測った結果の一覧を CSV にする
// 点は [x, y, z] (ファイルの座標の順。原点を引いたものでも、差・面積は同じ)。画面の部品は読まない。
// =================================================================================================

export type MeasureKind = 'point' | 'dist' | 'angle' | 'area' | 'line';
export const MEASURE_LABEL: Record<MeasureKind, string> = { point: '点', dist: '距離', angle: '角度', area: '面積', line: '折れ線' };
/** その種類で、測り終える点の数 (0 は Enter・ダブルクリックで終える) */
export const MEASURE_POINTS: Record<MeasureKind, number> = { point: 1, dist: 2, angle: 3, area: 0, line: 0 };
/** 終えるのに要る最低の点の数 */
export const MEASURE_MIN: Record<MeasureKind, number> = { point: 1, dist: 2, angle: 3, area: 3, line: 2 };

type V3 = number[];
const sub = (a: V3, b: V3) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];   // ベクトルの差
const len = (v: V3) => Math.hypot(v[0], v[1], v[2]);   // ベクトルの長さ

export interface DistResult { slope: number; horiz: number; dz: number; grade: number | null }
/** 2 点の斜距離・水平距離・高低差 (b − a)・勾配 (高低差 / 水平。水平が 0 なら null) */
export function distance(a: V3, b: V3): DistResult {
  const d = sub(b, a), h = Math.hypot(d[0], d[1]);
  return { slope: len(d), horiz: h, dz: d[2], grade: h > 0 ? d[2] / h : null };
}

/** b を頂点とした角 a-b-c (度)。3D の角と、水平に写した角。長さ 0 の辺があれば NaN */
export function angleAt(a: V3, b: V3, c: V3): { deg3: number; degH: number } {
  const u = sub(a, b), v = sub(c, b);
  const ang = (x: number[], y: number[]) => {   // 2 つの向きの間の角 (決まらなければ NaN)
    const lx = Math.hypot(...x), ly = Math.hypot(...y);
    if (!(lx > 0 && ly > 0)) return NaN;
    let k = 0;
    for (let i = 0; i < x.length; i++) k += x[i] * y[i];
    return Math.acos(Math.max(-1, Math.min(1, k / (lx * ly)))) * 180 / Math.PI;
  };
  return { deg3: ang(u, v), degH: ang([u[0], u[1]], [v[0], v[1]]) };
}

/** 閉じた多角形の水平の面積 (靴ひもの式。向きは問わない) */
export function areaXY(p: V3[]): number {
  let s = 0;
  for (let i = 0; i < p.length; i++) { const a = p[i], b = p[(i + 1) % p.length]; s += a[0] * b[1] - b[0] * a[1]; }
  return Math.abs(s) / 2;
}
/**
 * 閉じた多角形の斜めの面積。平らな多角形なら、その面の上の面積 (Newell の式)。平らでなければ、重心からの扇の三角形の面積の和
 * (どちらか大きい方。Newell は平らでないと小さく出る)
 */
export function area3D(p: V3[]): number {
  if (p.length < 3) return 0;
  let nx = 0, ny = 0, nz = 0;
  for (let i = 0; i < p.length; i++) {
    const a = p[i], b = p[(i + 1) % p.length];
    nx += (a[1] - b[1]) * (a[2] + b[2]); ny += (a[2] - b[2]) * (a[0] + b[0]); nz += (a[0] - b[0]) * (a[1] + b[1]);
  }
  const newell = Math.hypot(nx, ny, nz) / 2;
  const c = [0, 0, 0];
  for (const q of p) { c[0] += q[0] / p.length; c[1] += q[1] / p.length; c[2] += q[2] / p.length; }
  let fan = 0;
  for (let i = 0; i < p.length; i++) {
    const u = sub(p[i], c), v = sub(p[(i + 1) % p.length], c);
    fan += Math.hypot(u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]) / 2;
  }
  return Math.max(newell, fan);
}
/** 折れ線の延長 (closed なら最後と最初も結ぶ)。3D と水平 */
export function pathLength(p: V3[], closed = false): { len3: number; lenH: number } {
  let l3 = 0, lh = 0;
  const m = closed ? p.length : p.length - 1;
  for (let i = 0; i < m; i++) { const d = sub(p[(i + 1) % p.length], p[i]); l3 += len(d); lh += Math.hypot(d[0], d[1]); }
  return { len3: l3, lenH: lh };
}

/** 数を 3 桁 (mm) までの文字にする */
export const fmtPointLen = (v: number, digits = 3) => Number.isFinite(v) ? v.toLocaleString('ja-JP', { maximumFractionDigits: digits, minimumFractionDigits: 0 }) : '—';

export interface MeasureResult { kind: MeasureKind; pts: number[][]; values: [string, string][]; }

/**
 * 測った点から、結果の項目 (名前・値) を作る。pts は原点からの差、org を足すと座標。unit は 'm' か 'ft'。
 * extra は点の値 (分類・強度・色) の文字 (点のときだけ)
 */
export function measureValues(kind: MeasureKind, pts: number[][], org: number[], unit: string, extra: [string, string][] = []): [string, string][] {
  const U = ' ' + unit, U2 = ' ' + unit + '²';
  if (kind === 'point') {
    const p = pts[0];
    const xyz: [string, string][] = [['x', fmtPointLen(p[0] + org[0])], ['y', fmtPointLen(p[1] + org[1])], ['z', fmtPointLen(p[2] + org[2])]];
    return xyz.concat(extra);
  }
  if (kind === 'dist') {
    const d = distance(pts[0], pts[1]);
    return [['斜距離', fmtPointLen(d.slope) + U], ['水平距離', fmtPointLen(d.horiz) + U], ['高低差', fmtPointLen(d.dz) + U],
      ['勾配', d.grade === null ? '—' : fmtPointLen(d.grade * 100, 2) + ' % (1 : ' + (d.grade === 0 ? '∞' : fmtPointLen(Math.abs(1 / d.grade), 2)) + ')']];
  }
  if (kind === 'angle') {
    const a = angleAt(pts[0], pts[1], pts[2]);
    return [['角度', fmtPointLen(a.deg3, 2) + '°'], ['水平に写した角度', fmtPointLen(a.degH, 2) + '°']];
  }
  if (kind === 'area') {
    const l = pathLength(pts, true);
    return [['水平の面積', fmtPointLen(areaXY(pts), 3) + U2], ['斜めの面積', fmtPointLen(area3D(pts), 3) + U2], ['周長', fmtPointLen(l.len3) + U], ['水平の周長', fmtPointLen(l.lenH) + U], ['点の数', String(pts.length)]];
  }
  const l = pathLength(pts, false);
  return [['延長', fmtPointLen(l.len3) + U], ['水平の延長', fmtPointLen(l.lenH) + U], ['点の数', String(pts.length)]];
}

/** 結果の一覧を CSV (BOM つきの UTF-8 で開ける文字) にする。1 行に 1 つの結果、点の座標も並べる */
export function measureCsv(list: MeasureResult[], org: number[], unit: string): string {
  const q = (s: string) => /[",\n\r]/.test(s) ? '"' + s.replaceAll('"', '""') + '"' : s;   // CSV の値を、要るときだけ引用符で囲む
  const rows = ['番号,種類,値,点 (x y z、' + unit + ')'];
  list.forEach((r, i) => {
    const v = r.values.map(([k, x]) => k + ' ' + x).join(' / ');
    const p = r.pts.map(a => [a[0] + org[0], a[1] + org[1], a[2] + org[2]].map(n => n.toFixed(3)).join(' ')).join(' ; ');
    rows.push([String(i + 1), MEASURE_LABEL[r.kind], q(v), q(p)].join(','));
  });
  return rows.join('\r\n') + '\r\n';
}
