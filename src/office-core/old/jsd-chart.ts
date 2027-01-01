// 【追加 0.14351】三四郎の貼り付けたグラフ。元の数値と見出しはグラフの部品の「Cel」、種類と系列の色は「Form」にある。
// 並びの説明は docs/formats/sanshiro-jsd.md。描くのは表計算と同じグラフの模型 (odf/chart.ts)。描けない種類は控えの値を字で出す
import type { XlDrawing } from '../ooxml/xlsx';
import { chartImage, type ChartSeries, type OdfChart } from '../odf/chart';
import { safeFormat } from '../ooxml/xlsx';
import type { OfficeUrls } from '../common/prelude';

const RANGES = 256, VALUES = 4096;   // 読む範囲の数と、1 つの範囲の値の数の上限
const COLORS = ['#0066FF', '#FF9900', '#009933'];   // 色の指定の無い系列 (4 番目より後は、描く側の標準の色)
type Value = number | string | null;

/* 「Cel」の値の並び (印 0x1004・0x1006)。ふつうは番地 (印 0x4003) の後ろにある。
   【変更 0.18151】番地は "シート名"! の付く形も読む。番地の記録が 1 つも無いグラフは、値の並びだけを読む。
   印 0x1002 (系列の数) があれば split に「その後の最初の並びの番号」を入れる (前が項目、後が系列) */
export interface JsdRange { at: string; values: Value[]; tag: number; format: string | null }
export function jsdRanges(b: Uint8Array): JsdRange[] & { split?: number } {
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const u16 = (p: number) => p + 2 <= b.length ? dv.getUint16(p, true) : -1;
  const text = (p: number, n: number) => new TextDecoder('utf-16le').decode(b.subarray(p, p + (n & ~1))).split('\0')[0]!;
  const out: JsdRange[] & { split?: number } = [];
  const list = (at: string, q: number) => {   // q の印 0x1004・0x1006 から値を読み、終わりの位置を返す
    const tag = u16(q), count = Math.min(u16(q + 2), VALUES), values: Value[] = [];
    let format: string | null = null;
    for (q += 4; values.length < count && q + 2 <= b.length;) {
      const t = u16(q), len = u16(q + 2);
      if (t === 0x3000 && q + 10 <= b.length) { values.push(dv.getFloat64(q + 2, true)); q += 10; }
      else if (t === 0x4001 && len >= 0) { values.push(text(q + 4, len)); q += 4 + len; }
      else if (t === 0x100E) { values.push(null); q += 4; }
      else if (t === 0x100F) q += 4;   // 【追加 0.18191】値の後ろに入る印 (u16 が 1 つ続く) は読み飛ばす
      else if (t === 0x4005 && len >= 0) { format ??= text(q + 4, len); q += 4 + len; }
      else if (t === 0x0003) q += 2;
      else break;
    }
    out.push({ at, values, tag, format });
    return q;
  };
  const mark = (from: number, to: number) => {   // from から to の手前までにある印 0x1002
    for (let p = from; p + 2 <= to && out.split === undefined; p++) if (u16(p) === 0x1002) out.split = out.length;
  };
  let end = 0;
  for (let p = 0; p + 4 <= b.length && out.length < RANGES;) {
    if (u16(p) !== 0x4003) { p++; continue; }
    const n = u16(p + 2), at = text(p + 4, n);
    if (!/^(?:"[^"]*"!|'[^']*'!|[^"'!]+!)?\$?[A-Z]{1,3}\$?\d+(:\$?[A-Z]{1,3}\$?\d+)?$/.test(at)) { p++; continue; }
    if (end) mark(end, p); else mark(4, p);
    p += 4 + n;
    // 値の並びは、番地のすぐ後 (知らない印が挟まる時は、次の番地までの間で探す)
    let q = p;
    while (q + 4 <= b.length && u16(q) !== 0x1004 && u16(q) !== 0x1006 && u16(q) !== 0x4003) q++;
    if (u16(q) !== 0x1004 && u16(q) !== 0x1006) continue;
    mark(p, q);
    end = list(at, q);
    p = Math.max(p, end);
  }
  if (out.length) return out;
  // 番地の無いグラフ: 0x1001, 0x1006 (項目), 0x1002 m, 0x1006 (値) × m。先頭 4 バイトと、元の表の場所 (0x4004) は読み飛ばす
  let start = 4;
  if (u16(start) === 0x4004 && u16(start + 2) >= 0) start += 4 + u16(start + 2);
  for (let p = start, from = start; p + 4 <= b.length && out.length < RANGES;) {
    if (u16(p) !== 0x1006 && u16(p) !== 0x1004) { p++; continue; }
    const size = out.length, q = list('', p);
    if (!out[size]!.values.length) { out.pop(); p++; continue; }
    out.pop(); mark(from, p); list('', p);
    p = from = q;
  }
  return out;
}

/* 「Form」の種類 (0x1035)・並べ方 (0x1033) と、系列ごとの色。colors は塗り (棒・面)、lines は線の色、dashes は線の形 (1 点線・3 一点鎖線) */
export function jsdForm(b: Uint8Array | null): { type: number; arrange: number; colors: Map<number, string>; lines: Map<number, string>; dashes: Map<number, number> } {
  const colors = new Map<number, string>(), lines = new Map<number, string>(), dashes = new Map<number, number>(), out = { type: 0, arrange: 0, colors, lines, dashes };
  if (!b) return out;
  const find = (from: number, lo: number, hi: number) => { for (let p = from; p + 4 <= b.length; p++) if (b[p] === lo && b[p + 1] === hi) return p; return -1; };
  const type = find(20, 0x35, 0x10), arrange = find(20, 0x33, 0x10);
  if (type >= 0) out.type = b[type + 2]! | b[type + 3]! << 8;
  if (arrange >= 0) out.arrange = b[arrange + 2]! | b[arrange + 3]! << 8;
  const heads: number[] = [];
  for (let p = find(20, 0x30, 0x46); p >= 0 && heads.length < RANGES; p = find(p + 4, 0x30, 0x46)) heads.push(p);
  heads.forEach((p, i) => {
    // 【変更 0.14551】まとまりは 30 46 10 + u16 の系列の番号。番号は 3 バイト後ろ (2 バイト後ろから読むと、どの系列にも当たらなかった)
    const part = b.subarray(p + 5, heads[i + 1] ?? b.length), no = b[p + 3]! | b[p + 4]! << 8;
    const color = (lo: number) => { for (let q = 0; q + 6 <= part.length; q++) if (part[q] === lo && part[q + 1] === 0x20 && part[q + 5] === 0) return '#' + [2, 3, 4].map(k => part[q + k]!.toString(16).padStart(2, '0')).join('').toUpperCase(); return null; };
    const c = color(0x05) ?? color(0x04);   // 塗りの色、無ければ線の色
    if (c && !colors.has(no)) colors.set(no, c);
    // 【追加 0.14551】線の色 (0x2004) と線の形 (0x1005。0 = 実線、1 = 点線、3 = 一点鎖線)
    const l = color(0x04);
    if (l && !lines.has(no)) lines.set(no, l);
    for (let q = 0; q + 4 <= part.length; q++) if (part[q] === 0x05 && part[q + 1] === 0x10) { const v = part[q + 2]! | part[q + 3]! << 8; if ((v === 1 || v === 3) && !dashes.has(no)) dashes.set(no, v); break; }
  });
  return out;
}

/* 値の並びを、項目名と系列に分ける。よくある順は、見出しの列、系列ごとの「名前のセル 1 個」と「値の範囲」 */
export function jsdSeries(ranges: { values: Value[]; tag?: number; format?: string | null }[], split?: number): { categories: string[]; series: { name: string; values: (number | null)[] }[] } {
  let categories: string[] = [], name = '';
  const series: { name: string; values: (number | null)[] }[] = [];
  const label = (v: Value, format?: string | null) => v === null ? '' : typeof v === 'number' && format ? safeFormat(v, format).text : String(v);
  ranges.forEach(({ values, tag, format }, i) => {
    const numbers = values.some(v => typeof v === 'number');
    // 【追加 0.18151】印 0x1002 より前の並びは項目 (日付などの数でも系列にしない)
    if (split !== undefined && i < split) { if (values.length > 1 || (numbers && !categories.length)) categories = values.map(v => label(v, format)); else name = label(values[0] ?? null, format); return; }
    if (values.length === 1 && (split !== undefined ? tag === 0x1004 || !numbers : !numbers)) name = String(values[0] ?? '');
    else if (!numbers) { if (split === undefined && !categories.length) categories = values.map(v => v === null ? '' : String(v)); else name = ''; }   // 数の 1 つも無い系列は出さない (推測)
    else { series.push({ name, values: values.map(v => typeof v === 'number' && Number.isFinite(v) ? v : null) }); name = ''; }
  });
  return { categories, series };
}

/* グラフの模型。描けない種類 (箱ひげ・3D の降下線・不明) は null */
export function jsdChartModel(cel: Uint8Array, form: Uint8Array | null): OdfChart | null {
  const { type, arrange, colors, lines, dashes } = jsdForm(form);
  const kind = ({ 0: 'bar', 1: 'bar', 2: 'line', 3: 'line', 4: 'area', 5: 'line', 6: 'bar', 7: 'circle', 10: 'scatter', 13: 'bar', 14: 'line' } as Record<number, string>)[type];
  // 種類 5 は株価とみられる (推測) が、系列の順 (始値・高値・安値・終値) が分からないので、折れ線で描く (推測)
  const ranges = jsdRanges(cel);
  const data = jsdSeries(ranges, kind === 'scatter' ? undefined : ranges.split);   // 散布図は並びの組で読む (分けない)
  if (!kind || !data.series.length) return null;
  // 【変更 0.14491】散布図は、数の並び 2 つで 1 本の系列 (横軸の値、縦軸の値。名前は縦軸の側)。並びが奇数の時は、始めの並びを共通の横軸にする
  let list: { name: string; values: (number | null)[]; xs: (number | null)[] | null }[] = data.series.map(s => ({ ...s, xs: null }));
  if (kind === 'scatter' && list.length > 1) list = list.length % 2
    ? list.slice(1).map(s => ({ ...s, xs: list[0]!.values }))
    : Array.from({ length: list.length / 2 }, (_, i) => ({ ...list[2 * i + 1]!, xs: list[2 * i]!.values }));
  const long = Math.max(...list.map(s => s.values.length));
  // 【変更 0.14551】折れ線と散布図は、塗りの色ではなく線の色と線の形を使い、点の印は付けない
  const stroked = kind === 'line' || kind === 'scatter';
  const series: ChartSeries[] = list.map((s, i) => ({ name: s.name, values: s.values, xs: s.xs, color: (stroked ? lines : colors).get(i) ?? COLORS[i] ?? null, kind: null,
    ...(stroked ? { marks: false, ...(dashes.has(i) ? { dash: dashes.get(i)! } : {}) } : {}) }));
  const band = type === 1;   // 帯グラフは横向きの 100% 積み上げ
  return { kind, horizontal: band, stacked: band || (arrange === 4 && type !== 5), percent: band, lines: true, symbols: false,
    title: '', subtitle: '', xTitle: '', yTitle: '', legend: series.some(s => s.name) || kind === 'circle' ? 'top' : null,
    categories: data.categories.length ? data.categories : Array.from({ length: long }, (_, i) => String(i + 1)), series, w: 0, h: 0 };
}

/* グラフを枠に入れる。wide・high は物の大きさ (0.01 mm) */
export function jsdChart(d: XlDrawing, urls: OfficeUrls, cel: Uint8Array, form: Uint8Array | null, wide: number, high: number): void {
  const c = jsdChartModel(cel, form);
  if (c) {
    const px = (v: number, or: number) => v > 0 ? Math.min(Math.round(v * 96 / 2540), 4000) : or;
    d.pic = chartImage(c, px(wide, 480), px(high, 320), urls);
    return;
  }
  const lines = jsdRanges(cel).slice(0, 32).map(r => r.values.map(v => v ?? '').join('  '));
  d.text = ['(グラフ)', ...lines].join('\n');
}
