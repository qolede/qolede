// 【追加 0.13711】.xls の散布図の横軸の最小・最大・目盛り間隔 (【追加 0.13721】軸の反転)。表示用ライブラリの .xls の読みは縦軸の値しか返さないので、
// グラフの記録 (MS-XLS の Axis・ValueRange) を自分で読み、ファイルの後ろに控え ([JSON][長さ u32]"QDXA") を付けて渡す。
// 控えは lib-patches.mjs の XLS_SMOOTH の書き換えが外し、読みの結果の散布図に入れる
import { readCfb } from './cfb';

export interface XlsXAxis { min?: number; max?: number; major?: number; rev?: boolean;
  catRev?: boolean;    // 【追加 0.13741】項目軸 (棒・折れ線・面の横の軸) を反転する
  xMaxCross?: boolean; // 【追加 0.13741】反転した横の軸の最大の位置で、値の軸が交わる
  yMaxCross?: boolean; // 【追加 0.13741】反転した値の軸の最大の位置で、横の軸が交わる (【変更 0.13761】反転の無い時も読む)
  yCrossAt?: number;   // 【追加 0.13761】横の軸が値の軸と交わる値の指定
  catPos?: 'low' | 'high';   // 【追加 0.13771】横の軸 (項目の軸・散布の横軸) の目盛りの数字・項目名を、描画域の下端か上端に置く指定
  valPos?: 'low' | 'high';   // 【追加 0.13771】縦の軸の同じ指定
  legend?: 'b' | 't' | 'l';   // 【追加 0.13771】凡例の位置 (下・上・左)。読みは凡例の位置を返さず、右に出た
  labelPos?: [number, string][];   // 【追加 0.13781】値の札の位置 (系列の番号と、外側・内側の端・中央・内側の根元)
  xCrossAt?: number;   // 【追加 0.13801】散布図の、縦軸が交わる横の値
  sec?: number[];      // 【追加 0.13751】第 2 軸の系列の番号 (記録の順)。読みは第 2 軸を返さない
  y2?: { min?: number; max?: number; major?: number; rev?: boolean };   // 【追加 0.13751】第 2 の値の軸の指定
}
/** シートの名前 → そのシートのグラフ (記録の順) の横軸の指定。指定の無いグラフは null */
export type XlsXAxes = Record<string, (XlsXAxis | null)[]>;
/** 【追加】シートの列の幅の指定 (DefColWidth・StandardWidth・ColInfo)。表示用ライブラリは既定の幅を読まず 8.43 にし、利用者が決めた印の無い列の幅も返さない */
export interface XlsColSpec { base?: number; std?: number; cols?: [number, number, number][] }

const BOF = 0x0809, EOF = 0x000A, BOUNDSHEET = 0x0085, FILEPASS = 0x002F, AXIS_PARENT = 0x1041, DEF_COL_WIDTH = 0x0055, STANDARD_WIDTH = 0x0099, COL_INFO = 0x007D, AXIS = 0x101D, VALUE_RANGE = 0x101F, CAT_SER_RANGE = 0x1020;
const CHART_FORMAT = 0x1014, SER_TO_CRT = 0x1045, TICK = 0x101E, LEGEND = 0x1015, TEXT = 0x1025, OBJECT_LINK = 0x1027;

/** Workbook (BIFF8) か Book (BIFF5) の流れから読む。暗号化されたものは読まない */
export function xlsAxesFromStream(s: Uint8Array, widths?: Record<string, XlsColSpec>): XlsXAxes {
  const dv = new DataView(s.buffer, s.byteOffset, s.byteLength);
  const out: XlsXAxes = {};
  const sheets: { at: number; name: string }[] = [];
  let biff8 = true;
  for (let p = 0; p + 4 <= s.length;) {
    const id = dv.getUint16(p, true), n = dv.getUint16(p + 2, true), d = p + 4;
    if (d + n > s.length || id === FILEPASS) return out;
    if (id === BOF && n >= 2) biff8 = dv.getUint16(d, true) === 0x0600;
    if (id === BOUNDSHEET && n >= 8) {
      const cch = s[d + 6]!, wide = biff8 && (s[d + 7]! & 1) === 1, a = d + (biff8 ? 8 : 7);
      const name = new TextDecoder(wide ? 'utf-16le' : biff8 ? 'windows-1252' : 'shift_jis').decode(s.subarray(a, a + cch * (wide ? 2 : 1)));
      sheets.push({ at: dv.getUint32(d, true), name });
    }
    if (id === EOF) break;
    p = d + n;
  }
  // 【追加 0.13851】同じ場所を指すシートの記録が多いと、同じ記録を何度もたどる (壊れたファイル)。同じ場所は 1 度だけ、
  // たどる記録の数は全部でファイルに入る記録の数の 2 倍まで (正しいファイルのシートは重ならない)
  const seen = new Set<number>();
  let room = s.length >> 1;
  for (const sh of sheets) {
    if (seen.has(sh.at)) continue;
    seen.add(sh.at);
    const charts: (XlsXAxis | null)[] = [];
    let depth = 0, chartDepth = 0, primary = true, axis = -1;
    let dlp = 0;
    const spec: XlsColSpec = {};
    // 【追加 0.13751】グラフごとの、系列の属するグループの番号と、第 2 軸のグループの番号・値の軸の指定
    let crts: number[] = [], sec = new Set<number>(), y2: NonNullable<XlsXAxis['y2']> = {};
    const closeChart = () => {
      const list = crts.flatMap((c, i) => sec.has(c) ? [i] : []);
      if (list.length && list.length < crts.length) charts[charts.length - 1] = { ...charts[charts.length - 1], sec: list, y2 };
    };
    for (let p = sh.at; p + 4 <= s.length && room-- > 0;) {
      const id = dv.getUint16(p, true), n = dv.getUint16(p + 2, true), d = p + 4;
      if (d + n > s.length) break;
      if (id === BOF && n >= 4) {
        depth++;
        if (!chartDepth && dv.getUint16(d + 2, true) === 0x0020) { chartDepth = depth; charts.push(null); primary = true; axis = -1; crts = []; sec = new Set(); y2 = {}; }
      } else if (id === EOF) {
        if (depth === chartDepth) { closeChart(); chartDepth = 0; }
        if (--depth <= 0) break;
      } else if (depth === 1 && !chartDepth && id === DEF_COL_WIDTH && n >= 2) {
        const v = dv.getUint16(d, true);
        if (v <= 255) spec.base = v;
      } else if (depth === 1 && !chartDepth && id === STANDARD_WIDTH && n >= 2) {
        spec.std = dv.getUint16(d, true) / 256;
      } else if (depth === 1 && !chartDepth && id === COL_INFO && n >= 10) {
        // 隠した列 (1) と、利用者が決めた印 (2) のある列は、ライブラリが返す
        const first = dv.getUint16(d, true), last = Math.min(255, dv.getUint16(d + 2, true));
        if (!(dv.getUint16(d + 8, true) & 3) && first <= last && (spec.cols?.length ?? 0) < 256) (spec.cols ??= []).push([first + 1, last + 1, dv.getUint16(d + 4, true) / 256]);
      } else if (chartDepth) {
        if (id === AXIS_PARENT && n >= 2) primary = dv.getUint16(d, true) === 0;
        else if (id === AXIS && n >= 2) axis = dv.getUint16(d, true);
        else if (id === TICK && n >= 3 && primary && (axis === 0 || axis === 1)) {   // 【追加 0.13771】目盛りの数字の位置 (1 下端 / 2 上端)
          const t = s[d + 2], pos = t === 1 ? 'low' : t === 2 ? 'high' : undefined;
          if (pos) charts[charts.length - 1] = { ...charts[charts.length - 1], ...(axis === 0 ? { catPos: pos } : { valPos: pos }) };
        }
        else if (id === TEXT && n >= 30) dlp = dv.getUint16(d + 28, true) & 0x0F;
        else if (id === OBJECT_LINK && n >= 6 && dv.getUint16(d, true) === 4 && dv.getUint16(d + 4, true) === 0xFFFF) {   // 【追加 0.13781】系列の値の札全体 (点ごとの指定は読まない)
          const pos = [undefined, 'outEnd', 'inEnd', 'ctr', 'inBase'][dlp];
          if (pos) charts[charts.length - 1] = { ...charts[charts.length - 1], labelPos: [...(charts[charts.length - 1]?.labelPos ?? []), [dv.getUint16(d + 2, true), pos]] };
        }
        else if (id === LEGEND && n >= 17) {   // 【追加 0.13771】wType: 0 下・2 上・4 左 (3 右と 1 右上は読みのまま)
          let pos: 'b' | 't' | 'l' | undefined = ({ 0: 'b', 2: 't', 4: 'l' } as const)[s[d + 16] as 0 | 2 | 4];
          // 7 = 置き場所を枠で持つ (Excel が保存した本)。横並び (fVert でない) は上下のどちら側か、縦並びは左端かを枠の位置 (グラフの 1/4000 単位) で決める
          if (s[d + 16] === 7 && n >= 20) pos = !(dv.getUint16(d + 18, true) & 0x10) ? (dv.getUint32(d + 4, true) > 2000 ? 'b' : 't') : dv.getUint32(d, true) < 1000 ? 'l' : undefined;
          if (pos) charts[charts.length - 1] = { ...charts[charts.length - 1], legend: pos };
        }
        else if (id === SER_TO_CRT && n >= 2) crts.push(dv.getUint16(d, true));
        else if (id === CHART_FORMAT && n >= 20 && !primary) sec.add(dv.getUint16(d + 18, true));
        else if (id === VALUE_RANGE && n >= 42 && !primary && axis === 1) {
          const flags = dv.getUint16(d + 40, true);
          const val = (i: number) => { const v = dv.getFloat64(d + i * 8, true); return flags & 0x20 ? 10 ** v : v; };
          if (!(flags & 1) && Number.isFinite(val(0))) y2.min = val(0);
          if (!(flags & 2) && Number.isFinite(val(1))) y2.max = val(1);
          if (!(flags & 4) && !(flags & 0x20) && val(2) > 0 && Number.isFinite(val(2))) y2.major = val(2);
          if (flags & 0x40) y2.rev = true;
        }
        else if (id === VALUE_RANGE && n >= 42 && primary && axis === 0) {
          const flags = dv.getUint16(d + 40, true);
          const val = (i: number) => { const v = dv.getFloat64(d + i * 8, true); return flags & 0x20 ? 10 ** v : v; };   // 対数の軸は指数で入っている
          const a: XlsXAxis = charts[charts.length - 1] ?? {};
          if (!(flags & 1) && Number.isFinite(val(0))) a.min = val(0);
          if (!(flags & 2) && Number.isFinite(val(1))) a.max = val(1);
          if (!(flags & 4) && !(flags & 0x20) && val(2) > 0 && Number.isFinite(val(2))) a.major = val(2);
          if (flags & 0x40) a.rev = true;   // 【追加 0.13721】軸を反転する
          if (flags & 0x80) a.xMaxCross = true;
          else if (!(flags & 0x10)) {   // 【追加 0.13801】散布図の横の軸の、交わる値の指定
            const v = dv.getFloat64(d + 32, true), at = flags & 0x20 ? 10 ** v : v;
            if (Number.isFinite(at) && at !== 0) a.xCrossAt = at;
          }
          if (Object.keys(a).length) charts[charts.length - 1] = a;
        }
        else if (id === VALUE_RANGE && n >= 42 && primary && axis === 1) {
          const flags = dv.getUint16(d + 40, true);
          if (flags & 0x80) charts[charts.length - 1] = { ...charts[charts.length - 1], yMaxCross: true };
          else if (!(flags & 0x10)) {   // 【追加 0.13761】交わる値の指定 (numCross)
            const v = dv.getFloat64(d + 32, true), at = flags & 0x20 ? 10 ** v : v;
            if (Number.isFinite(at) && at !== 0) charts[charts.length - 1] = { ...charts[charts.length - 1], yCrossAt: at };
          }
        } else if (id === CAT_SER_RANGE && n >= 8 && primary && axis === 0) {
          const flags = dv.getUint16(d + 6, true);
          if (flags & 6) charts[charts.length - 1] = { ...charts[charts.length - 1], ...(flags & 4 ? { catRev: true } : {}), ...(flags & 2 ? { xMaxCross: true } : {}) };
        }
      }
      p = d + n;
    }
    if (charts.length) out[sh.name] = charts;
    if (widths && Object.keys(spec).length) widths[sh.name] = spec;
  }
  return out;
}

/** 指定があれば控えを後ろに付けた写しを返す。無ければ (読めなければ) 元のまま */
export function withXlsAxes(buf: ArrayBuffer): ArrayBuffer {
  let axes: XlsXAxes;
  const widths: Record<string, XlsColSpec> = {};
  try {
    const cfb = readCfb(buf);
    const s = cfb.stream('Workbook') || cfb.stream('Book');
    if (!s) return buf;
    axes = xlsAxesFromStream(s, widths);
  } catch { return buf; }
  const hasWidths = Object.keys(widths).length > 0;
  if (!hasWidths && !Object.values(axes).some(c => c.some(Boolean))) return buf;
  // "*w" は列の幅の指定 (シートの名前に * は使えないので、重ならない)
  const json = new TextEncoder().encode(JSON.stringify(hasWidths ? { ...axes, '*w': widths } : axes));
  const out = new Uint8Array(buf.byteLength + json.length + 8);
  out.set(new Uint8Array(buf));
  out.set(json, buf.byteLength);
  new DataView(out.buffer).setUint32(buf.byteLength + json.length, json.length, true);
  out.set([0x51, 0x44, 0x58, 0x41], out.length - 4);   // "QDXA"
  return out.buffer;
}
