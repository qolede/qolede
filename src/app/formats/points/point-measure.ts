// =================================================================================================
// 【追加 0.1072】点群の測定の計算 (作者の依頼「CloudCompare のような機能を」の 2 本目「測定の拡張」)
//   ・点 (座標と点の値)・距離 (斜距離・水平・高低差・勾配)・角度 (3 点。3D と水平)・面積 (水平に写した面積・斜めの面積・周長)・
//     折れ線 (延長・水平の延長)
//   ・測った結果の一覧を CSV にする
// 【変更 0.11946】計算と文は rust/kernels の point_measure.rs (0.11945 までの TypeScript は tests/unit/ref/small-11946/point-measure.ts)。ここは渡すだけ。
// 点は [x, y, z] (ファイルの座標の順。原点を引いたものでも、差・面積は同じ)。画面の部品は読まない。
// =================================================================================================

import { f64Bytes, kernelsTextExact, takeF64, takeResult, withKernels } from '../../../common/kernels';

export type MeasureKind = 'point' | 'dist' | 'angle' | 'area' | 'line';   // 測り方の区分
export const MEASURE_LABEL: Record<MeasureKind, string> = { point: '点', dist: '距離', angle: '角度', area: '面積', line: '折れ線' };
/** その種類で、測り終える点の数 (0 は Enter・ダブルクリックで終える) */
export const MEASURE_POINTS: Record<MeasureKind, number> = { point: 1, dist: 2, angle: 3, area: 0, line: 0 };
/** 終えるのに要る最低の点の数 */
export const MEASURE_MIN: Record<MeasureKind, number> = { point: 1, dist: 2, angle: 3, area: 3, line: 2 };

type V3 = number[];   // 3 次元の点
const KIND: Record<MeasureKind, number> = { point: 0, dist: 1, angle: 2, area: 3, line: 4 };
/** 測った点から、数のままの値 (距離: 斜距離・水平・高低差 (b − a)・勾配 (水平が 0 なら NaN)、角度: 3D・水平に写した角、面積: 水平・斜め・周長・水平の周長、
 *  折れ線: 延長・水平の延長) と、結果の項目 (名前・値) */
export function measure(kind: MeasureKind, pts: V3[], org: V3 = [0, 0, 0], unit = 'm'): { nums: number[]; rows: [string, string][] } {
  return withKernels((k, put) => {
    const p = f64Bytes(pts.flatMap(a => [a[0], a[1], a[2]]));
    k.point_measure(KIND[kind], put(p).ptr, p.length / 8, org[0], org[1], org[2], unit === 'ft' ? 1 : 0);
    const t = kernelsTextExact(k)(0, k.text_len() >>> 0).split('\n');
    k.text_free();
    const rows: [string, string][] = [];
    for (let i = 0; i + 1 < t.length; i += 2) rows.push([t[i], t[i + 1]]);
    return { nums: Array.from(takeF64(k)), rows };
  });
}

/** 数を 3 桁 (mm) までの文字にする */
export const fmtPointLen = (v: number, digits = 3) => Number.isFinite(v) ? v.toLocaleString('ja-JP', { maximumFractionDigits: digits, minimumFractionDigits: 0 }) : '—';

export interface MeasureResult { kind: MeasureKind; pts: number[][]; values: [string, string][]; }   // 測った結果

/**
 * 測った点から、結果の項目 (名前・値) を作る。pts は原点からの差、org を足すと座標。unit は 'm' か 'ft'。
 * extra は点の値 (分類・強度・色) の文字 (点のときだけ)
 */
export function measureValues(kind: MeasureKind, pts: number[][], org: number[], unit: string, extra: [string, string][] = []): [string, string][] {
  const { rows } = measure(kind, pts, org, unit);
  return kind === 'point' ? rows.concat(extra) : rows;
}

/** 結果の一覧を CSV (BOM つきの UTF-8 で開ける文字) にする。1 行に 1 つの結果、点の座標も並べる */
export function measureCsv(list: MeasureResult[], org: number[], unit: string): string {
  const head = unit + '\0' + list.map(r => MEASURE_LABEL[r.kind] + '\0' + r.values.map(([k, x]) => k + ' ' + x).join(' / ') + '\0').join('');
  return withKernels((k, put) => {
    const s = put(new TextEncoder().encode(head)), c = put(f64Bytes(list.map(r => r.pts.length)));
    const p = f64Bytes(list.flatMap(r => r.pts.flatMap(a => [a[0], a[1], a[2]])));
    k.point_measure_csv(s.ptr, s.len, c.ptr, list.length, put(p).ptr, p.length / 8, org[0], org[1], org[2]);
    return new TextDecoder().decode(takeResult(k));
  });
}
