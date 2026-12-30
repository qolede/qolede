// 【追加 0.11254】0.11253 までの odf-chart.ts の凍結 (chartSvg・niceScale・fmtNum・labelText が SVG の文字列を TypeScript で組み立てていた版)。
// rust/kernels/src/office/common/chart_svg.rs の chart_svg と wasm-kernels-11254 が同じ文字列かを比べる。
// =================================================================================================
// 【追加 0.854】OpenDocument のグラフ (office:chart) を読んで、SVG の絵にする
//
// グラフは単独のファイル (.odc・.otc・.fodc) と、ods・odt・odp の中に埋め込まれた部品 (Object N/content.xml) の 2 通りで
// 来る。どちらもここで同じ模型 (OdfChart) にして、SVG の文字列を作る。埋め込みは SVG を画像 (Blob URL) にして、各形式の
// 今の画像の置き方 (シートの図・文書の図・スライドの図) にそのまま乗せる。同梱のライブラリは増やさない。
// 値は、グラフの部品が持つ「控えの表」(table:table table:name="local-table") から読む (LibreOffice は埋め込みのグラフにも
// 元の表の値の控えを書く。元のシートの範囲を見に行かないので、ods の数式を再計算しないのと同じく、保存された値を描く)。
// 描くもの: 棒 (縦・横、並べる・積み上げ・100% 積み上げ)、折れ線 (点の印)、面、円 (ドーナツも)、散布図 (点と線)、
//   題名・副題・凡例・軸の題名・目盛りと補助線・項目名、系列の色 (書いてあればその色、無ければ LibreOffice の既定の色)。
// 描かないもの: 3D の見た目 (平らに描く)、株価・バブル・レーダー・ネット (棒か折れ線で近く描く)、近似曲線、誤差範囲、
//   データラベル、第 2 軸 (同じ軸に描く)、軸の対数目盛り。
// =================================================================================================
import { CHART_DRAW_POINTS, CHART_POINTS, CHART_ROWS, CHART_SERIES, CHART_VALUES, ODT_DEPTH } from '../../../src/common/limits';
import { ignored } from '../../../src/common/ignore';
import { hex6, mediaFromBytes, ooxmlNum } from '../../../src/office-core/common/prelude';
import { htmlEl as h_ } from '../../../src/common/text/html';   // 【変更 0.1674】0.1673 までは office-core/prelude
import type { DocProps } from '../../../src/office-core/common/cfb';
import type { OfficeMediaRef, OfficeUrls, OfficeZip } from '../../../src/office-core/common/prelude';
import { odfLocalName, odfAttr, odfLenPx, odfChild, odfChildren, odfPath } from '../../../src/office-core/odf/xml';

export interface ChartSeries {
  name: string; values: (number | null)[]; xs: (number | null)[] | null; color: string | null; kind: string | null; pointColors?: (string | null)[];
  marks?: boolean; line?: boolean;   // 【追加 0.854】系列ごとの点の印・線の有無 (LibreOffice は系列の書式の chart:symbol-type・draw:stroke に書く)。無ければグラフ全体の設定
  stack?: boolean;   // 【追加 0.964】false なら積み上げに入れない (積み上げの棒と、積み上げない折れ線の組み合わせ。無ければグラフ全体の設定)
  /** 【追加 0.3486】データラベル (値・割合・項目名・系列名)。無ければ出さない */
  labels?: { val?: boolean; pct?: boolean; cat?: boolean; ser?: boolean } | null;
  axis2?: boolean;   // 【追加 0.3486】第 2 軸 (右の値の軸) の系列
}
export interface OdfChart {
  kind: string;                 // bar・line・area・circle・ring・scatter (chart: を外したもの)
  horizontal: boolean; stacked: boolean; percent: boolean; lines: boolean; symbols: boolean;
  title: string; subtitle: string; xTitle: string; yTitle: string;
  legend: string | null;        // start・end・top・bottom ・ null (出さない)
  categories: string[]; series: ChartSeries[];
  w: number; h: number;         // 元の大きさ (px)。無ければ 0
  seriesAll?: number;           // 【追加 0.900】系列を上限で切ったときの、元の系列の数 (切っていなければ無い)
  xMin?: number; xMax?: number;
  yMin?: number; yMax?: number; // 【追加 0.964】値の軸の最小・最大の指定 (Excel の「軸の書式設定」の固定値)
  blanks?: string;              // 【追加 0.3486】空のセルの描き方 (gap: 線を切る・zero: 0 とする・span: つなぐ)。無ければ今までどおりつなぐ
  y2Title?: string;             // 【追加 0.3486】第 2 軸の題名
}
// LibreOffice の既定の系列の色
const PALETTE = ['#004586', '#FF420E', '#FFD320', '#579D1C', '#7E0021', '#83CAFF', '#314004', '#AECF00', '#4B1F6F', '#FF950E', '#C5000B', '#0084D1'];

// ---- 控えの表 -----------------------------------------------------------------------------------
type Grid = (string | number | null)[][];
// 【変更 0.854】LibreOffice は系列の範囲を元のシートの番地 (グラフ.F2:グラフ.F6) で書き、控えの表のセルに元の範囲を svg:desc で添える。
// 控えの表は A 列から詰めて並ぶので、元の番地のままでは位置が合わない (シートの A1 から始まる表のグラフだけ合っていた)。
// desc を「元の範囲 → 控えの表の位置」の対応にして引く
interface GridInfo { g: Grid; desc: Map<string, { r: number; c: number }>; }
// 範囲の書き方から $ と ' を除く (絶対参照の印とシート名の囲みは位置の見比べに要らない)
const normRange = (s: string) => s.replaceAll('$', '').replaceAll('\'', '').trim();
// OpenDocument のグラフの中の表 (table:table) を、行と列の値の並びと、範囲の名前 → 位置の表にする
function readGrid(t: Element | null): GridInfo {
  const g: Grid = [];
  const desc = new Map<string, { r: number; c: number }>();
  if (!t) return { g, desc };
  const rows = (p: Element, depth: number) => {
    if (depth > ODT_DEPTH) return;
    for (const e of odfChildren(p)) {
      const k = odfLocalName(e);
      if (k === 'table-header-rows' || k === 'table-rows' || k === 'table-row-group') { rows(e, depth + 1); continue; }
      if (k !== 'table-row') continue;
      const rep = Math.max(1, Math.min(1000, ooxmlNum(odfAttr(e, 'number-rows-repeated'), 1)));
      const row: (string | number | null)[] = [];
      for (const c of odfChildren(e)) {
        if (odfLocalName(c) !== 'table-cell' && odfLocalName(c) !== 'covered-table-cell') continue;
        const cr = Math.max(1, Math.min(1000, ooxmlNum(odfAttr(c, 'number-columns-repeated'), 1)));
        const vt = odfAttr(c, 'value-type');
        let v: string | number | null = null;
        if (vt === 'float' || vt === 'percentage' || vt === 'currency') v = ooxmlNum(odfAttr(c, 'value'), null);
        else { const p = odfChildren(c, 'p').map(x => x.textContent || '').join('\n'); v = p || null; }
        const d = odfChild(odfChild(c, 'g'), 'desc');
        if (d?.textContent && !desc.has(normRange(d.textContent))) desc.set(normRange(d.textContent), { r: g.length, c: row.length });
        for (let i = 0; i < cr && row.length < 1000; i++) row.push(v);
      }
      for (let i = 0; i < rep && g.length < CHART_ROWS; i++) g.push(row);
    }
  };
  rows(t, 0);
  return { g, desc };
}
/** "local-table.$B$2:.$B$5" ・ "'表 1'.B2:B5" → 控えの表の中の矩形 (0 始まり)。読めなければ null */
export function chartRange(s: string | null | undefined): { r1: number; c1: number; r2: number; c2: number } | null {
  if (!s) return null;
  // 複数の範囲は空白で区切られる。最初だけを使う (シートの名前の引用符の中の空白では切らない)
  const first = (/^(?:'[^']*'|[^\s'])+/.exec(s.trim()) || [''])[0];
  const cell = (x: string) => {
    const m = /\$?([A-Za-z]{1,3})\$?(\d{1,7})$/.exec(x.replace(/^.*\./, ''));
    if (!m) return null;
    let c = 0;
    for (const ch of m[1].toUpperCase()) c = c * 26 + ch.charCodeAt(0) - 64;
    return { r: +m[2] - 1, c: c - 1 };
  };
  const [a, b] = first.split(':');
  const p = cell(a), q = b ? cell(b) : p;
  if (!p || !q) return null;
  return { r1: Math.min(p.r, q.r), c1: Math.min(p.c, q.c), r2: Math.max(p.r, q.r), c2: Math.max(p.c, q.c) };
}
/** 範囲の値を控えの表から読む。元のシートの番地は desc の対応で、local-table の番地はそのままの位置で引く。引けなければ null */
function cellsOf(gi: GridInfo, s: string | null | undefined): (string | number | null)[] | null {
  const r = chartRange(s);
  if (!r || !s) return null;
  const first = (/^(?:'[^']*'|[^\s'])+/.exec(s.trim()) || [''])[0];
  const hit = gi.desc.get(normRange(first));
  let r0 = r.r1, c0 = r.c1;
  if (hit) { r0 = hit.r; c0 = hit.c; }
  else if (/\./.test(first) && !/^(\.|local-table\.)/i.test(normRange(first))) return null;   // 控えの表に対応の無い、元のシートの番地
  const out: (string | number | null)[] = [];
  for (let i = 0; i <= r.r2 - r.r1 && r0 + i < gi.g.length && out.length < CHART_VALUES; i++)
    for (let j = 0; j <= r.c2 - r.c1 && out.length < CHART_VALUES; j++) { const row = gi.g[r0 + i]; out.push(row ? (row[c0 + j] ?? null) : null); }
  return out;
}
// asNum は数 (または数の字) なら数、それ以外は null。textOf は要素の中の段落 (text:p) の字を空白でつなぐ
const asNum = (v: string | number | null) => typeof v === 'number' ? v : (typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v)) ? Number(v) : null);
const textOf = (el: Element | null) => el ? odfChildren(el, 'p').map(p => (p.textContent || '').trim()).join(' ') : '';

// ---- 読む ---------------------------------------------------------------------------------------
/** office:chart の文書 (単独のファイルの content.xml、または埋め込みの Object N/content.xml) を読む */
export function readOdfChart(content: Document | Element, styles: Document | Element | null): OdfChart | null {
  const croot = 'documentElement' in content ? content.documentElement : content;
  const sroot = styles ? ('documentElement' in styles ? styles.documentElement : styles) : null;
  const ch = odfPath(croot, 'body', 'chart', 'chart') || (odfLocalName(croot) === 'chart' ? croot : null);
  if (!ch) return null;
  // 書式 (自動のスタイル) の名前 → 性質
  const props = new Map<string, Record<string, string>>();
  for (const root of [sroot, croot]) {
    for (const sec of odfChildren(root)) {
      if (odfLocalName(sec) !== 'automatic-styles' && odfLocalName(sec) !== 'styles') continue;
      for (const s of odfChildren(sec, 'style')) {
        const name = odfAttr(s, 'name');
        if (!name) continue;
        const rec: Record<string, string> = {};
        for (const p of odfChildren(s)) for (let i = 0; i < p.attributes.length; i++) { let n = p.attributes[i].localName || p.attributes[i].name; const k = n.indexOf(':'); if (k >= 0) n = n.slice(k + 1); rec[n] = p.attributes[i].value; }
        props.set(name, rec);
      }
    }
  }
  // 要素の自動スタイル (style-name) のグラフの書式。無ければ空
  const st = (el: Element | null) => props.get(odfAttr(el, 'style-name') || '') || {};
  const kind = (odfAttr(ch, 'class') || 'chart:bar').replace(/^chart:/, '');
  const plot = odfChild(ch, 'plot-area');
  const pp = st(plot);
  const gi = readGrid(odfChildren(ch, 'table').find(t => (odfAttr(t, 'name') || '') === 'local-table') || odfChild(ch, 'table'));
  const g = gi.g;
  const col = (c: number) => g.slice(1).map(r => r[c] ?? null);   // 控えの表の並び (1 行目が系列の名前) の c 列の値
  const axes = odfChildren(plot, 'axis');
  const xAxis = axes.find(a => odfAttr(a, 'dimension') === 'x') || null;
  const yAxis = axes.find(a => odfAttr(a, 'dimension') === 'y') || null;
  let categories = (cellsOf(gi, odfAttr(odfChild(xAxis, 'categories'), 'cell-range-address')) || []).map(v => v === null ? '' : String(v));
  const series: ChartSeries[] = [];
  // 【修正 0.900】系列の数 (CHART_SERIES) と、グラフ 1 つの値の合計 (CHART_POINTS) に上限を置く。超えた系列は読まず、絵の下に知らせを書く。
  // 0.887 までは系列の数に上限が無く、1 万行の控えの表を指す系列を 400 個並べた 30 KB のファイルで画面が固まり続けた (0.877 のレビュー R2)
  let points = 0, seriesAll = 0;
  const full = () => series.length >= CHART_SERIES || points >= CHART_POINTS;
  odfChildren(plot, 'series').forEach((s, i) => {
    seriesAll++;
    if (full()) return;
    // 引けない範囲は、控えの表の並び (系列 i は i+1 列目、1 行目が名前) で読む
    const vals = (cellsOf(gi, odfAttr(s, 'values-cell-range-address')) || col(i + 1)).map(asNum);
    const lab = cellsOf(gi, odfAttr(s, 'label-cell-address'));
    const label = lab ? lab[0] : (g[0] ? g[0][i + 1] : null);
    const dom = odfChild(s, 'domain');
    const xs = dom ? (cellsOf(gi, odfAttr(dom, 'cell-range-address')) || col(0)).map(asNum) : null;
    points += vals.length + (xs ? xs.length : 0);
    const sp = st(s);
    const color = hex6(sp['fill-color']) || hex6(sp['stroke-color']) || null;
    series.push({ name: label === null || label === undefined ? '系列 ' + (i + 1) : String(label), values: vals, xs, color, kind: (odfAttr(s, 'class') || '').replace(/^chart:/, '') || null,
      marks: sp['symbol-type'] ? sp['symbol-type'] !== 'none' : undefined, line: sp['stroke'] ? sp['stroke'] !== 'none' : undefined });
  });
  // 範囲の書き込みが無い (または読めない) グラフは、控えの表の並び (1 列目が項目、1 行目が系列の名前) で読む
  if (!series.length || series.every(s => !s.values.length)) {
    series.length = 0;
    points = 0;
    const head = g[0] || [];
    seriesAll = Math.max(0, head.length - 1);
    for (let c = 1; c < head.length && !full(); c++) {
      points += Math.max(0, g.length - 1);
      series.push({ name: head[c] === null ? '系列 ' + c : String(head[c]), values: col(c).map(asNum), xs: null, color: null, kind: null });
    }
    if (!categories.length) categories = col(0).map(v => v === null ? '' : String(v));
  }
  if (!categories.length) categories = (series[0] ? series[0].values : []).map((_, i) => String(i + 1));
  // 円グラフの点ごとの色 (chart:data-point)
  const firstS = odfChildren(plot, 'series')[0];
  const pointColors = firstS ? odfChildren(firstS, 'data-point').flatMap(dp => { const c = hex6(st(dp)['fill-color']); return Array(Math.max(1, Math.min(1000, ooxmlNum(odfAttr(dp, 'repeated'), 1)))).fill(c); }) : [];
  if ((kind === 'circle' || kind === 'ring') && series[0] && pointColors.some(Boolean)) series[0].pointColors = pointColors;
  const leg = odfChild(ch, 'legend');
  return {
    kind, horizontal: pp['vertical'] === 'true', stacked: pp['stacked'] === 'true' || pp['percentage'] === 'true', percent: pp['percentage'] === 'true',
    lines: pp['lines'] !== 'false', symbols: (pp['symbol-type'] || 'automatic') !== 'none',
    title: textOf(odfChild(ch, 'title')), subtitle: textOf(odfChild(ch, 'subtitle')),
    xTitle: textOf(odfChild(xAxis, 'title')), yTitle: textOf(odfChild(yAxis, 'title')),
    legend: leg ? (odfAttr(leg, 'legend-position') || 'end') : null,
    categories, series, w: odfLenPx(odfAttr(ch, 'width')) || 0, h: odfLenPx(odfAttr(ch, 'height')) || 0,
    ...(seriesAll > series.length ? { seriesAll } : {})
  };
}

// ---- 描く (SVG の文字列) --------------------------------------------------------------------------
const esc = (s: string) => s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
const f = (n: number) => (Math.round(n * 100) / 100).toString();
/** 目盛り: 見やすい刻み (1・2・5 × 10^n) で min〜max を覆う */
export function niceScale(min: number, max: number, ticks = 5) {
  if (!Number.isFinite(min) || !Number.isFinite(max)) { min = 0; max = 1; }
  if (min === max) { if (min === 0) max = 1; else if (min > 0) min = 0; else max = 0; }
  const span = max - min;
  const raw = span / Math.max(1, ticks);
  const p = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 5, 10].map(m => m * p).find(s => s >= raw) || 10 * p;
  const lo = Math.floor(min / step) * step, hi = Math.ceil(max / step) * step;
  const out: number[] = [];
  for (let v = lo; v <= hi + step / 2 && out.length < 50; v += step) out.push(Math.round(v / step) * step);
  return { lo, hi, step, ticks: out };
}
const scatterLess = (c: OdfChart) => c.kind !== 'scatter' && c.kind !== 'bubble';
/** 【追加 0.3486】データラベルの文字 (Excel と同じく、項目名・系列名・値・割合の順に「, 」でつなぐ) */
function labelText(lb: NonNullable<ChartSeries['labels']>, v: number | null, pct: number | null, cat: string, ser: string): string {
  const out: string[] = [];
  if (lb.ser && ser) out.push(ser);
  if (lb.cat && cat) out.push(cat);
  if (lb.val && v !== null) out.push(fmtNum(v, false));
  if (lb.pct && pct !== null && Number.isFinite(pct)) out.push(Math.round(pct) + '%');
  return out.join(', ');
}
const fmtNum = (v: number, pct: boolean) => {
  const r = Number(v.toPrecision(12));   // 浮動小数点の端数 (0.30000000000000004 など) を落とす
  const s = Math.abs(r) >= 1000 ? r.toLocaleString('en-US', { maximumFractionDigits: 2 }) : String(r);
  return pct ? s + '%' : s;
};
/** グラフを SVG の文字列にする。w・h は描く大きさ (px) */
export function chartSvg(c: OdfChart, w: number, h: number): string {
  w = Math.max(80, w || c.w || 480); h = Math.max(60, h || c.h || 320);
  const FONT = 'font-family="Meiryo, \'Yu Gothic\', \'MS PGothic\', sans-serif"';
  const parts: string[] = [];
  // SVG の <text> を 1 つ足す
  const text = (x: number, y: number, s: string, size: number, anchor = 'middle', extra = '') =>
    parts.push('<text x="' + f(x) + '" y="' + f(y) + '" font-size="' + size + '" text-anchor="' + anchor + '" ' + extra + '>' + esc(s) + '</text>');
  let top = 8, bottom = h - 8, left = 8, right = w - 8;
  if (c.title) { text(w / 2, top + 16, c.title, 15, 'middle', 'font-weight="bold"'); top += 24; }
  if (c.subtitle) { text(w / 2, top + 12, c.subtitle, 11); top += 18; }
  // 系列 i の色 (指定が無ければ既定の色の並びから順に)
  const colorOf = (i: number, s?: ChartSeries) => (s?.color) || PALETTE[i % PALETTE.length];
  // 【追加 0.900】描く点が多いグラフは、項目を step 個に 1 つだけ描く (全部の系列で同じ項目を残すので、積み上げも崩れない)。
  // 幅の画素よりずっと多い点を 1 つずつ SVG の部品にすると、SVG の文字が数百 MB になった (R2)
  const longest = Math.max(0, ...c.series.map(s => s.values.length));
  const step = Math.max(1, Math.ceil(longest * c.series.length / CHART_DRAW_POINTS));
  // 知らせ (系列を切った・点を間引いた) は絵の左下に小さく書く (埋め込みのグラフでも見えるように、絵の中に入れる)
  const notes: string[] = [];
  if (c.seriesAll) notes.push('系列が多いため、' + c.seriesAll.toLocaleString('ja-JP') + ' 個のうち先頭の ' + c.series.length.toLocaleString('ja-JP') + ' 個だけを描いています');
  if (step > 1 && c.kind !== 'circle' && c.kind !== 'ring') notes.push('点が多いため、' + step + ' 個に 1 個だけを描いています');
  if (notes.length) { bottom -= 14; text(left, h - 6, notes.join('。'), 10, 'start', 'fill="#666"'); }
  const pie = c.kind === 'circle' || c.kind === 'ring';
  // 凡例
  // 【追加 0.13811】軸の反転と凡例の順 (chart_svg.rs と同じ)
  const yRev = !!c.yRev, xRev = !!c.xRev, catRev = !!c.catRev, y2Rev = !!c.y2Rev, xFar = !!c.xFar, yFar = !!c.yFar;
  const items = pie ? c.categories.map((name, i) => ({ name, color: (c.series[0]?.pointColors || [])[i] || PALETTE[i % PALETTE.length] }))
    : c.series.map((s, i) => ({ name: s.name, color: colorOf(i, s) }));
  if (!pie && c.kind !== 'scatter' && c.kind !== 'bubble' && ((c.horizontal && !c.stacked && !c.catRev && c.series.every(s => (s.kind || c.kind) === 'bar')) || (!c.horizontal && c.stacked && (c.legend === 'start' || c.legend === 'end')))) items.reverse();
  if (c.legend && items.length) {
    const lw = Math.min(w * 0.35, 24 + Math.max(...items.map(it => it.name.length)) * 11);
    if (c.legend === 'bottom' || c.legend === 'top') {
      const y = c.legend === 'bottom' ? bottom - 6 : top + 10;
      let x = left;
      const totalW = items.reduce((a, it) => a + 22 + it.name.length * 11 + 10, 0);
      x = Math.max(left, (w - totalW) / 2);
      for (const it of items) { parts.push('<rect x="' + f(x) + '" y="' + f(y - 9) + '" width="10" height="10" fill="' + it.color + '"/>'); text(x + 14, y, it.name, 11, 'start'); x += 22 + it.name.length * 11 + 10; }
      if (c.legend === 'bottom') bottom -= 22; else top += 22;
    } else {
      const x0 = c.legend === 'start' ? left : right - lw;
      let y = (top + bottom) / 2 - items.length * 9;
      for (const it of items) { parts.push('<rect x="' + f(x0) + '" y="' + f(y - 9) + '" width="10" height="10" fill="' + it.color + '"/>'); text(x0 + 14, y, it.name, 11, 'start'); y += 18; }
      if (c.legend === 'start') left += lw + 8; else right -= lw + 8;
    }
  }
  if (pie) {
    const vals = (c.series[0] ? c.series[0].values : []).map(v => Math.max(0, v || 0));
    const sum = vals.reduce((a, b) => a + b, 0) || 1;
    const cx = (left + right) / 2, cy = (top + bottom) / 2, r = Math.max(10, Math.min(right - left, bottom - top) / 2 - 4);
    const r0 = c.kind === 'ring' ? r * 0.5 : 0;
    let a = -Math.PI / 2;
    vals.forEach((v, i) => {
      const da = v / sum * Math.PI * 2;
      if (da <= 0) return;
      const color = items[i] ? items[i].color : PALETTE[i % PALETTE.length];
      if (da >= Math.PI * 2 - 1e-9) { parts.push('<circle cx="' + f(cx) + '" cy="' + f(cy) + '" r="' + f(r) + '" fill="' + color + '" stroke="#fff"/>'); a += da; return; }
      const p = (ang: number, rr: number) => f(cx + rr * Math.cos(ang)) + ' ' + f(cy + rr * Math.sin(ang));
      const large = da > Math.PI ? 1 : 0;
      const d = r0 ? 'M' + p(a, r) + ' A' + f(r) + ' ' + f(r) + ' 0 ' + large + ' 1 ' + p(a + da, r) + ' L' + p(a + da, r0) + ' A' + f(r0) + ' ' + f(r0) + ' 0 ' + large + ' 0 ' + p(a, r0) + ' Z'
        : 'M' + f(cx) + ' ' + f(cy) + ' L' + p(a, r) + ' A' + f(r) + ' ' + f(r) + ' 0 ' + large + ' 1 ' + p(a + da, r) + ' Z';
      parts.push('<path d="' + d + '" fill="' + color + '" stroke="#fff" stroke-width="1"/>');
      a += da;
    });
    // 【追加 0.3486】データラベル (扇の真ん中の向き、半径の 7 割の所)
    const lb = c.series[0]?.labels;
    if (lb) {
      let a2 = -Math.PI / 2;
      vals.forEach((v, i) => {
        const da = v / sum * Math.PI * 2;
        const t = labelText(lb, v, v / sum * 100, c.categories[i] || '', c.series[0].name);
        const m = a2 + da / 2, rr = r0 ? (r + r0) / 2 : r * 0.7;
        if (t && da > 0) text(cx + rr * Math.cos(m), cy + rr * Math.sin(m) + 4, t, 10, 'middle', 'fill="#000" stroke="#fff" stroke-width="2.5" paint-order="stroke"');
        a2 += da;
      });
    }
    return wrap(parts, w, h, FONT);
  }
  // 軸のある形
  const scatter = c.kind === 'scatter' || c.kind === 'bubble';
  const n = scatter ? 0 : Math.max(c.categories.length, ...c.series.map(s => s.values.length));
  // 値の範囲
  let vmin = Infinity, vmax = -Infinity;
  // 【変更 0.964】積み上げるのは stack が false でない系列だけ (積み上げの棒 + 折れ線のグラフで、折れ線まで積み上げ、100 % の合計にも
  // 入れていた。0.963 のレビュー F-5)。積み上げない系列は値そのもので範囲に入れる
  // 棒と、折れ線・面は別々に積み上げる (Excel のグループごと)
  const stk = (s: ChartSeries) => c.stacked && s.stack !== false;
  const isBar = (s: ChartSeries) => (s.kind || c.kind) === 'bar';
  const stackTot = (i: number, bar: boolean) => c.series.reduce((a, t) => a + (stk(t) && isBar(t) === bar ? Math.abs(t.values[i] || 0) : 0), 0);
  if (c.stacked && !scatter) {
    for (const bar of [true, false]) for (let i = 0; i < n; i++) {
      let pos = 0, neg = 0, tot = 0, any = false;
      for (const s of c.series) { if (!stk(s) || isBar(s) !== bar) continue; any = true; const v = s.values[i] || 0; if (v >= 0) pos += v; else neg += v; tot += Math.abs(v); }
      if (!any) continue;
      if (c.percent) { vmin = Math.min(vmin, tot ? neg / tot * 100 : 0); vmax = Math.max(vmax, tot ? pos / tot * 100 : 0); }
      else { vmin = Math.min(vmin, neg); vmax = Math.max(vmax, pos); }
    }
    for (const s of c.series) if (!stk(s)) for (const v of s.values) if (v !== null) { vmin = Math.min(vmin, v); vmax = Math.max(vmax, v); }
  } else for (const s of c.series) if (!s.axis2) for (const v of s.values) if (v !== null) { vmin = Math.min(vmin, v); vmax = Math.max(vmax, v); }
  if (c.kind === 'bar' || c.kind === 'area' || c.stacked) { vmin = Math.min(vmin, 0); vmax = Math.max(vmax, 0); }
  if (c.blanks === 'zero') { vmin = Math.min(vmin, 0); vmax = Math.max(vmax, 0); }
  // 【追加 0.3486】第 2 軸の系列は、右の軸の目盛りで描く (積み上げない)
  const sec = scatterLess(c) ? c.series.filter(s => s.axis2) : [];
  let y2: { lo: number; hi: number; step: number; ticks: number[] } | null = null;
  if (sec.length) {
    let a = Infinity, b = -Infinity;
    for (const s of sec) for (const v of s.values) if (v !== null) { a = Math.min(a, v); b = Math.max(b, v); }
    if (sec.some(s => (s.kind || c.kind) === 'bar' || (s.kind || c.kind) === 'area') || c.blanks === 'zero') { a = Math.min(a, 0); b = Math.max(b, 0); }
    y2 = niceScale(a, b);
  }
  if (!Number.isFinite(vmin) && y2) { vmin = y2.lo; vmax = y2.hi; }
  // 【追加 0.964】値の軸の最小・最大の指定があれば、それに合わせる (0.963 のレビュー F-4)
  const fixLo = c.yMin !== undefined && Number.isFinite(c.yMin) ? c.yMin : null, fixHi = c.yMax !== undefined && Number.isFinite(c.yMax) ? c.yMax : null;
  const ys = niceScale(fixLo ?? vmin, fixHi ?? vmax);
  if (fixLo !== null && fixHi !== null && fixHi > fixLo) { ys.lo = fixLo; ys.hi = fixHi; }
  else if (fixLo !== null && fixLo < ys.hi) ys.lo = fixLo;
  else if (fixHi !== null && fixHi > ys.lo) ys.hi = fixHi;
  ys.ticks = ys.ticks.filter(t => t >= ys.lo - 1e-9 && t <= ys.hi + 1e-9);
  // 散布図の横軸
  if (ys.ticks.length > 1) {
    const step = ys.ticks[1] - ys.ticks[0];
    if (c.xAtMin && fixLo === null && vmin < 0 && ys.lo >= vmin) { ys.lo -= step; ys.ticks.unshift(ys.lo); }
    if (c.xAtMax && fixHi === null && vmax > 0 && ys.hi <= vmax) { ys.hi += step; ys.ticks.push(ys.hi); }
  }
  let xs = { lo: 0, hi: 1, step: 1, ticks: [0, 1] };
  if (scatter) {
    let xmin = Infinity, xmax = -Infinity;
    for (const s of c.series) (s.xs || s.values.map((_, i) => i + 1)).forEach(x => { if (x !== null) { xmin = Math.min(xmin, x); xmax = Math.max(xmax, x); } });
    // 【追加 0.13721】横軸の最小・最大の指定 (chart_svg.rs と同じ)
    const lo = c.xMin !== undefined && Number.isFinite(c.xMin) ? c.xMin : null, hi = c.xMax !== undefined && Number.isFinite(c.xMax) ? c.xMax : null;
    xs = niceScale(lo ?? xmin, hi ?? xmax);
    if (lo !== null && lo < (hi ?? xs.hi)) xs.lo = lo;
    if (hi !== null && hi > xs.lo) xs.hi = hi;
    xs.ticks = xs.ticks.filter(t => t >= xs.lo - 1e-9 && t <= xs.hi + 1e-9);
  }
  // 余白: 縦の目盛りの文字・軸の題名・項目名
  const valLabels = ys.ticks.map(v => fmtNum(v, c.percent));
  const valW = Math.max(...valLabels.map(s => s.length)) * 7 + 8;
  const topX = c.horizontal ? catRev !== yFar : yRev !== xFar, rightV = c.horizontal ? yRev !== xFar : ((catRev || xRev) !== yFar) && !y2;
  const titleTop = c.horizontal ? catRev !== !!c.yEnd : yRev !== !!c.xEnd, titleRight = c.horizontal ? yRev !== !!c.xEnd : ((catRev || xRev) !== !!c.yEnd) && !y2;
  const sideTitle = c.horizontal ? c.xTitle : c.yTitle, acrossTitle = c.horizontal ? c.yTitle : c.xTitle;
  if (sideTitle) { const x = titleRight ? right - 8 : left + 8; text(x, (top + bottom) / 2, sideTitle, 11, 'middle', 'transform="rotate(-90 ' + f(x) + ' ' + f((top + bottom) / 2) + ')"'); if (titleRight) right -= 18; else left += 18; }
  let acrossY = 0;
  if (acrossTitle) { if (titleTop) { acrossY = top + 12; top += 18; } else { bottom -= 18; acrossY = bottom + 14; } }
  const catW = c.horizontal ? Math.min(w * 0.3, Math.max(0, ...c.categories.map(s => s.length)) * 11 + 8) : 0;
  const val2Labels = y2 ? y2.ticks.map(v => fmtNum(v, false)) : [];
  const val2W = y2 && !c.horizontal ? Math.max(...val2Labels.map(s => s.length)) * 7 + 8 + (c.y2Title ? 18 : 0) : 0;
  if (y2 && c.horizontal) top += 16;
  const labelled = c.series.some(s => !!s.labels);
  const vW = c.horizontal ? catW : valW;
  const px0 = left + (c.horizontal && yRev && labelled ? 30 : 0) + (rightV ? 4 : vW), px1 = right - 4 - val2W - (rightV ? vW : 0), py0 = top + (topX ? 22 : 4), py1 = bottom - (topX && !(c.horizontal && y2) ? (!c.horizontal && yRev && labelled ? 14 : 0) : 18);
  const under = topX ? py0 - 6 : py1 + 13;
  const sideX = rightV ? px1 + 4 : px0 - 4, sideAnchor = rightV ? 'start' : 'end';
  if (acrossTitle) text((px0 + px1) / 2, acrossY, acrossTitle, 11);
  const W = Math.max(10, px1 - px0), H = Math.max(10, py1 - py0);
  // 値 → 位置
  const vy = (v: number) => { const d = (v - ys.lo) / (ys.hi - ys.lo); return c.horizontal ? (yRev ? px0 + W - d * W : px0 + d * W) : yRev ? py1 - H + d * H : py1 - d * H; };
  // 補助線と目盛り
  ys.ticks.forEach((v, i) => {
    const p = vy(v);
    if (c.horizontal) { parts.push('<line x1="' + f(p) + '" y1="' + f(py0) + '" x2="' + f(p) + '" y2="' + f(py1) + '" stroke="#b3b3b3" stroke-width="0.6"/>'); text(p, under, valLabels[i], 10); }
    else { parts.push('<line x1="' + f(px0) + '" y1="' + f(p) + '" x2="' + f(px1) + '" y2="' + f(p) + '" stroke="#b3b3b3" stroke-width="0.6"/>'); text(sideX, p + 3.5, valLabels[i], 10, sideAnchor); }
  });
  parts.push('<rect x="' + f(px0) + '" y="' + f(py0) + '" width="' + f(W) + '" height="' + f(H) + '" fill="none" stroke="#b3b3b3" stroke-width="0.6"/>');
  // 【追加 0.3486】第 2 軸の目盛り (縦の棒・折れ線は右、横の棒は上)
  const vy2 = (v: number) => !y2 ? vy(v) : c.horizontal ? (y2Rev ? px0 + W - (v - y2.lo) / (y2.hi - y2.lo) * W : px0 + (v - y2.lo) / (y2.hi - y2.lo) * W) : y2Rev ? py1 - H + (v - y2.lo) / (y2.hi - y2.lo) * H : py1 - (v - y2.lo) / (y2.hi - y2.lo) * H;
  const vyOf = (s: ChartSeries) => (s.axis2 && y2 ? vy2 : vy);
  if (y2) {
    y2.ticks.forEach((v, i) => { const p = vy2(v); if (c.horizontal) text(p, topX ? py1 + 13 : py0 - 4, val2Labels[i], 10); else text(px1 + 4, p + 3.5, val2Labels[i], 10, 'start'); });
    if (c.y2Title && !c.horizontal) { const x = px1 + val2W - 6; text(x, (py0 + py1) / 2, c.y2Title, 11, 'middle', 'transform="rotate(90 ' + f(x) + ' ' + f((py0 + py1) / 2) + ')"'); }
  }
  // 【追加 0.13601】点と折れ線は描画域で切る (chart_svg.rs の in_box・clip_run と同じ)
  const inBox = (p: number[]) => p[0] >= px0 - 0.01 && p[0] <= px0 + W + 0.01 && p[1] >= py1 - H - 0.01 && p[1] <= py1 + 0.01;
  const clipRun = (pts: number[][]): number[][][] => {
    const out: number[][][] = []; let open = false;
    for (let i = 1; i < pts.length; i++) {
      const p = pts[i - 1], q = pts[i]; let t0 = 0, t1 = 1, seen = [...p, ...q].every(Number.isFinite);
      if (seen && !(inBox(p) && inBox(q))) {
        const dx = q[0] - p[0], dy = q[1] - p[1];
        for (const [d, room] of [[-dx, p[0] - px0], [dx, px0 + W - p[0]], [-dy, p[1] - (py1 - H)], [dy, py1 - p[1]]]) {
          if (d === 0) { if (room < -0.01) seen = false; } else if (d < 0) t0 = Math.max(t0, room / d); else t1 = Math.min(t1, room / d);
        }
        if (t0 >= t1) seen = false;
      }
      if (!seen) { open = false; continue; }
      const at = (t: number) => t === 0 ? p : t === 1 ? q : [p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t];
      if (open && t0 === 0) out[out.length - 1].push(at(t1)); else out.push([at(t0), at(t1)]);
      open = t1 === 1;
    }
    return out;
  };
  if (scatter) {
    const sx = (x: number) => { const d = (x - xs.lo) / (xs.hi - xs.lo) * W; return xRev ? px0 + W - d : px0 + d; };
    xs.ticks.forEach(x => { const p = sx(x); parts.push('<line x1="' + f(p) + '" y1="' + f(py0) + '" x2="' + f(p) + '" y2="' + f(py1) + '" stroke="#e0e0e0" stroke-width="0.6"/>'); text(p, under, fmtNum(x, false), 10); });
    c.series.forEach((s, si) => {
      const col = colorOf(si, s);
      const pts: number[][] = [];
      s.values.forEach((v, i) => {
        if (i % step) return;   // 【追加 0.900】間引き (R2)
        const x = s.xs ? s.xs[i] : i + 1;
        if (v === null || x === null || x === undefined) return;
        const X = sx(x), Y = vy(v);
        pts.push([X, Y]);
        if (s.marks !== false && inBox([X, Y])) parts.push('<rect x="' + f(X - 3) + '" y="' + f(Y - 3) + '" width="6" height="6" fill="' + col + '"/>');
      });
      if (s.line ?? c.lines) for (const r of clipRun(pts)) parts.push('<polyline points="' + r.map(p => f(p[0]) + ',' + f(p[1])).join(' ') + '" fill="none" stroke="' + col + '" stroke-width="2"/>');
    });
    return wrap(parts, w, h, FONT);
  }
  // 項目の位置
  const slot = (c.horizontal ? H : W) / Math.max(1, n);
  // 横の棒は、最初の項目を下に置く (LibreOffice・Excel と同じ)
  const cpos = (i: number) => c.horizontal ? py1 - slot * (i + 0.5) : px0 + slot * (i + 0.5);
  c.categories.slice(0, n).forEach((name, i) => {
    if (c.horizontal) text(sideX, cpos(i) + 3.5, name, 10, sideAnchor);
    else if (n <= 40 || i % Math.ceil(n / 40) === 0) text(cpos(i), under, name, 10);
  });
  const inside = (p: number) => c.horizontal ? Math.max(px0, Math.min(px0 + W, p)) : Math.max(py1 - H, Math.min(py1, p));   // 【追加 0.13331】棒と面は枠の中に切り詰める
  const barSeries = c.series.filter(s => (s.kind || c.kind) === 'bar');
  const cross = c.xAtMax ? ys.hi : c.xAtMin ? ys.lo : Math.max(ys.lo, Math.min(ys.hi, 0));
  const base = vy(cross);
  const labelParts: string[] = [];   // データラベルは最後に (図の上に) 重ねる
  // label はデータラベルを後で重ねる並びに足す (空の字は足さない)。pctOf は積み上げの合計に対する割合 (%)
  const label = (x: number, y: number, t: string, anchor = 'middle') => { if (t) labelParts.push('<text x="' + f(x) + '" y="' + f(y) + '" font-size="10" text-anchor="' + anchor + '" stroke="#fff" stroke-width="2.5" paint-order="stroke">' + esc(t) + '</text>'); };
  const pctOf = (s: ChartSeries, i: number, v: number) => { const tot = stackTot(i, isBar(s)); return tot ? Math.abs(v) / tot * 100 : null; };
  // 棒
  if (barSeries.length) {
    // 【変更 0.3486】第 2 軸の棒は、第 1 軸の棒と別の組として同じ幅に重ねる (Excel と同じ)
    const grp = (s: ChartSeries) => barSeries.filter(t => !!t.axis2 === !!s.axis2);
    const posAcc: number[] = [], negAcc: number[] = [];
    c.series.forEach((s, si) => {
      if ((s.kind || c.kind) !== 'bar') return;
      const g = grp(s), bi = g.indexOf(s);
      const nb = c.stacked && !s.axis2 ? 1 : g.length;
      const bw = slot * 0.7 / nb * step;   // 【変更 0.900】間引いたときは、その分だけ太くする (R2)
      const col = colorOf(si, s);
      const vv = vyOf(s);
      for (let i = 0; i < n; i += step) {
        let v = s.values[i];
        if ((v === null || v === undefined) && c.blanks === 'zero') v = 0;
        if (v === null || v === undefined) continue;
        const raw = v;
        if (c.percent && stk(s)) { const tot = stackTot(i, isBar(s)); v = tot ? v / tot * 100 : 0; }
        let a0 = 0;
        if (stk(s) && !s.axis2) { if (v >= 0) { a0 = posAcc[i] || 0; posAcc[i] = a0 + v; } else { a0 = negAcc[i] || 0; negAcc[i] = a0 + v; } }
        const from = (c.xAtMax || c.xAtMin) && !stk(s) && !s.axis2 ? cross : 0;
        const p0 = inside(vv(a0 + from)), p1 = inside(vv(from !== 0 ? v : a0 + v));
        const at = catRev ? nb - 1 - bi : bi;
        const off = c.stacked && !s.axis2 ? -bw / 2 : c.horizontal ? slot * 0.35 - (at + 1) * bw : -slot * 0.35 + at * bw;
        if (s.labels) {
          const t = labelText(s.labels, raw, pctOf(s, i, raw), c.categories[i] || '', s.name);
          if (c.horizontal) { if (yRev) label(Math.min(p0, p1) - 3, cpos(i) + off + bw / 2 + 3.5, t, 'end'); else label(Math.max(p0, p1) + 3, cpos(i) + off + bw / 2 + 3.5, t, 'start'); }
          else label(cpos(i) + off + bw / 2, yRev ? Math.max(p0, p1) + 11 : Math.min(p0, p1) - 3, t);
        }
        // 【修正 0.964】横の棒は、項目の中でも系列 1 を下に置く (項目と同じ向き。Excel・LibreOffice と同じ。0.963 のレビュー F-6)
        if (c.horizontal) parts.push('<rect x="' + f(Math.min(p0, p1)) + '" y="' + f(cpos(i) + off) + '" width="' + f(Math.abs(p1 - p0)) + '" height="' + f(bw) + '" fill="' + col + '"/>');
        else parts.push('<rect x="' + f(cpos(i) + off) + '" y="' + f(Math.min(p0, p1)) + '" width="' + f(bw) + '" height="' + f(Math.abs(p1 - p0)) + '" fill="' + col + '"/>');
      }
    });
  }
  // 折れ線・面 (積み上げも)
  const acc: number[] = [];
  c.series.forEach((s, si) => {
    const k = s.kind || c.kind;
    if (k === 'bar') return;
    const col = colorOf(si, s);
    const pts: [number, number][] = [];
    const prev = acc.slice();
    const ptAt: number[] = [];   // 【追加 0.14371】点ごとの項目の番号 (本体と同じ直し。空の項目を飛ばすと点の順番とずれる)
    const vv = vyOf(s), st = stk(s) && !s.axis2;
    // 【追加 0.3486】空のセル: gap は線を切る (切れ目ごとに描く)、zero は 0 とする。無い (ODF) ときと span は今までどおりつなぐ
    const runs: [number, number][][] = [[]];
    for (let i = 0; i < n; i += step) {
      let v = s.values[i];
      if ((v === null || v === undefined) && c.blanks === 'zero') v = 0;
      if (v === null || v === undefined) { if (c.blanks === 'gap' && runs[runs.length - 1].length) runs.push([]); continue; }
      const raw = v;
      if (c.percent && stk(s)) { const tot = stackTot(i, isBar(s)); v = tot ? v / tot * 100 : 0; }
      const val = st ? (acc[i] || 0) + v : v;
      if (st) acc[i] = val;
      const pt: [number, number] = c.horizontal ? [vv(val), cpos(i)] : [cpos(i), vv(val)];
      pts.push(pt);
      ptAt.push(i);
      runs[runs.length - 1].push(pt);
      if (s.labels && (k === 'area' || inBox(pt))) label(pt[0], pt[1] - 6, labelText(s.labels, raw, pctOf(s, i, raw), c.categories[i] || '', s.name));
    }
    if (!pts.length) return;
    const line = pts.map(p => f(p[0]) + ',' + f(p[1])).join(' ');
    if (k === 'area') {
      const back = stk(s) ? pts.map((p, j) => { const b = prev[ptAt[j]] || 0; return c.horizontal ? [inside(vy(b)), p[1]] : [p[0], inside(vy(b))]; }).reverse() : [c.horizontal ? [base, pts[pts.length - 1][1]] : [pts[pts.length - 1][0], base], c.horizontal ? [base, pts[0][1]] : [pts[0][0], base]];
      parts.push('<polygon points="' + line + ' ' + back.map(p => f(p[0]) + ',' + f(p[1])).join(' ') + '" fill="' + col + '" fill-opacity="0.85"/>');
    } else {
      const showLine = s.line ?? c.lines;
      if (showLine) for (const r of runs.flatMap(clipRun)) parts.push('<polyline points="' + r.map(p => f(p[0]) + ',' + f(p[1])).join(' ') + '" fill="none" stroke="' + col + '" stroke-width="2"/>');
      if (s.marks ?? (c.symbols || !showLine)) for (const p of pts.filter(inBox)) parts.push('<rect x="' + f(p[0] - 3) + '" y="' + f(p[1] - 3) + '" width="6" height="6" fill="' + col + '"/>');
    }
  });
  if (ys.lo < 0 && ys.hi > 0) parts.push(c.horizontal ? '<line x1="' + f(base) + '" y1="' + f(py0) + '" x2="' + f(base) + '" y2="' + f(py1) + '" stroke="#666" stroke-width="0.8"/>'
    : '<line x1="' + f(px0) + '" y1="' + f(base) + '" x2="' + f(px1) + '" y2="' + f(base) + '" stroke="#666" stroke-width="0.8"/>');
  parts.push(...labelParts);
  return wrap(parts, w, h, FONT);
}
function wrap(parts: string[], w: number, h: number, font: string) {
  return '<svg xmlns="http://www.w3.org/2000/svg" width="' + f(w) + '" height="' + f(h) + '" viewBox="0 0 ' + f(w) + ' ' + f(h) + '" ' + font + ' fill="#000">' +
    '<rect width="100%" height="100%" fill="#ffffff"/>' + parts.join('') + '</svg>';
}

// ---- 埋め込みのグラフ -----------------------------------------------------------------------------
/** draw:object (xlink:href="./Object 1"、またはフラット XML の中の office:document) のグラフを読む。グラフでなければ null */
export async function embeddedChart(obj: Element, z: OfficeZip | null): Promise<OdfChart | null> {
  const inline = odfChild(obj, 'document');
  if (inline) return readOdfChart(inline, inline);
  const href = (odfAttr(obj, 'href') || '').replace(/^\.\//, '').replace(/\/$/, '');
  if (!href || !z || /^[a-z][a-z0-9+.-]*:/i.test(href) || /\.\./.test(href)) return null;
  try {
    const content = await z.xml(href + '/content.xml');
    if (!content) return null;
    const styles = await z.xml(href + '/styles.xml').catch((e: unknown) => { ignored('グラフの styles.xml は無くても描ける', e); return null; });
    return readOdfChart(content, styles);
  } catch (e) { ignored('読めない埋め込みの部品は代わりの枠にする', e); return null; }
}
/** グラフを SVG の画像 (Blob URL) にする。文書を閉じた後は URL を作らない */
export function chartImage(c: OdfChart, w: number, h: number, urls: OfficeUrls): OfficeMediaRef {
  return mediaFromBytes(new TextEncoder().encode(chartSvg(c, w, h)), urls, null);
}

// ---- 単独のグラフのファイル (.odc・.otc・.fodc) ---------------------------------------------------
/** グラフ 1 枚を、用紙 1 枚の文書として出す (文書と同じ表示に乗る) */
export function chartDoc(format: string, c: OdfChart, info: DocProps, urls: OfficeUrls, destroy: () => void) {
  const w = c.w || 640, h = c.h || 400;
  return {
    kind: 'word', format, info, pages: 0, stats: { charts: 1, series: c.series.length, categories: c.categories.length }, destroy,
    async render(host: HTMLElement) {
      const pg = h_('section', 'ofd-page');
      pg.style.cssText = 'position:relative;overflow:hidden;padding:0;box-sizing:border-box;width:' + w + 'px;height:' + h + 'px;min-height:' + h + 'px;background:#fff';
      const m = chartImage(c, w, h, urls);
      if (m.url) { const img = h_('img'); img.alt = c.title || 'グラフ'; img.src = m.url; img.style.cssText = 'display:block;width:100%;height:100%'; pg.appendChild(img); }
      host.appendChild(pg);
      this.pages = 1;
      return [{ el: pg }];
    }
  };
}
