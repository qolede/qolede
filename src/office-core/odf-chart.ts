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
import { CHART_POINTS, CHART_ROWS, CHART_SERIES, CHART_VALUES, ODT_DEPTH } from '../common/limits';
import { ignored } from '../common/ignore';
import { takeResult, withKernels } from '../common/kernels';   // 【追加 0.12404】
import { hex6, mediaFromBytes, ooxmlNum } from './prelude';
import { htmlEl as h_ } from '../common/html';   // 【変更 0.1674】0.1673 までは office-core/prelude
import type { DocProps } from './cfb';
import type { OfficeMediaRef, OfficeUrls, OfficeZip } from './prelude';
import { odfLocalName, odfAttr, odfLenPx, odfChild, odfChildren, odfPath } from './odf-xml';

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
  yMin?: number; yMax?: number; // 【追加 0.964】値の軸の最小・最大の指定 (Excel の「軸の書式設定」の固定値)
  blanks?: string;              // 【追加 0.3486】空のセルの描き方 (gap: 線を切る・zero: 0 とする・span: つなぐ)。無ければ今までどおりつなぐ
  y2Title?: string;             // 【追加 0.3486】第 2 軸の題名
}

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
/** 【変更 0.12404】グラフを SVG の文字列にする所は rust/kernels/src/chart_svg.rs。ここでは模型を数の並びと文字の並びに写して渡すだけ。
 *  数の並び: [w, h, c.w, c.h, 横・積み上げ・割合・線・印, seriesAll, yMin, yMax, 凡例の符号, 空のセルの符号, 項目の数, 系列の数, 円の点の色の数,
 *   系列ごとに (値の数, xs の有無, xs の数, marks, line, stack, axis2, labels, 値…, xs…)]。文字の並び (NUL でつなぐ): 種類・題名・副題・x 題名・y 題名・y2 題名・項目…・
 *  系列ごとに (名前・色・種類)・円の点の色…。null は NaN・空の文字、真偽の 3 値は 0 (無い)・1 (真)・2 (偽) */
function packChart(c: OdfChart, w: number, h: number): { nums: Float64Array; strs: Uint8Array } {
  const tri = (b: boolean | undefined) => b === undefined ? 0 : b ? 1 : 2;
  const legend = !c.legend ? 0 : c.legend === 'bottom' ? 1 : c.legend === 'top' ? 2 : c.legend === 'start' ? 3 : 4;
  const pcs = c.series[0]?.pointColors || [];
  const nums: number[] = [w, h, c.w, c.h, +c.horizontal, +c.stacked, +c.percent, +c.lines, +c.symbols, c.seriesAll ?? 0,
    c.yMin !== undefined ? c.yMin : NaN, c.yMax !== undefined ? c.yMax : NaN, legend, c.blanks === 'gap' ? 1 : c.blanks === 'zero' ? 2 : 0,
    c.categories.length, c.series.length, pcs.length];
  const strs: string[] = [c.kind, c.title, c.subtitle, c.xTitle, c.yTitle, c.y2Title || '', ...c.categories];
  for (const s of c.series) {
    const lb = s.labels;
    nums.push(s.values.length, s.xs ? 1 : 0, s.xs ? s.xs.length : 0, tri(s.marks), tri(s.line), tri(s.stack), s.axis2 ? 1 : 0,
      lb ? (lb.val ? 1 : 0) | (lb.pct ? 2 : 0) | (lb.cat ? 4 : 0) | (lb.ser ? 8 : 0) : -1);
    for (const v of s.values) nums.push(v === null || v === undefined ? NaN : v);
    if (s.xs) for (const v of s.xs) nums.push(v === null || v === undefined ? NaN : v);
    strs.push(s.name, s.color || '', s.kind || '');
  }
  for (const p of pcs) strs.push(p || '');
  return { nums: Float64Array.from(nums), strs: new TextEncoder().encode(strs.join('\0')) };
}
/** グラフを SVG の文字列にする。w・h は描く大きさ (px) */
export function chartSvg(c: OdfChart, w: number, h: number): string {
  const { nums, strs } = packChart(c, w, h);
  return new TextDecoder().decode(withKernels((k, put) => { const a = put(new Uint8Array(nums.buffer)), b = put(strs); k.chart_svg(a.ptr, nums.length, b.ptr, strs.length); return takeResult(k); }));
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
