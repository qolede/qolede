// =================================================================================================
// 【追加 0.854】OpenDocument のグラフ (office:chart) を読んで、SVG の絵にする
//
// グラフは単独のファイル (.odc・.otc・.fodc) と、ods・odt・odp の中に埋め込まれた部品 (Object N/content.xml) の 2 通りで
// 来る。どちらもここで同じ模型 (OdfChart) にして、SVG の文字列を作る。埋め込みは SVG を画像 (Blob URL) にして、各形式の
// 今の画像の置き方 (シートの図・文書の図・スライドの図) にそのまま乗せる。同梱のライブラリは増やさない。
// 値は、グラフの部品が持つ「控えの表」(table:table table:name="local-table") から読む (LibreOffice は埋め込みのグラフにも
// 元の表の値の控えを書く。元のシートの範囲を見に行かないので、ods の数式を再計算しないのと同じく、保存された値を描く)。
// 描くもの: 棒 (縦・横、並べる・積み上げ・100% 積み上げ)、折れ線 (点の印)、面、円 (ドーナツも)、散布図 (点と線)、
//   レーダー (線・塗り)、株価 (高値と安値の線、始値と終値の印か箱)、バブル、ガント (開始から終了の棒)、
//   題名・副題・凡例・軸の題名・目盛りと補助線・項目名、系列の色 (書いてあればその色、無ければ LibreOffice の既定の色)、データラベル、第 2 軸。
// 描かないもの: 3D の見た目 (平らに描く)、等高線 (折れ線で近く描く)、近似曲線、誤差範囲、軸の対数目盛り。
// =================================================================================================
import { ignored } from '../../common/ignore';
import { takeResult, utf16Bytes, withKernels } from '../../common/wasm/kernels';   // 【追加 0.11254】
import { elTree, mediaFromBytes } from '../common/prelude';
import { htmlEl as h_ } from '../../common/text/html';   // 【変更 0.1674】0.1673 までは office-core/prelude
import type { DocProps } from '../common/cfb';
import type { OfficeMediaRef, OfficeUrls, OfficeZip } from '../common/prelude';
import { odfAttr, odfChild, odfDescendants } from './xml';

export interface ChartSeries {   // グラフの系列 1 つ
  name: string; values: (number | null)[]; xs: (number | null)[] | null; color: string | null; kind: string | null; pointColors?: (string | null)[];
  marks?: boolean; line?: boolean;   // 【追加 0.854】系列ごとの点の印・線の有無 (LibreOffice は系列の書式の chart:symbol-type・draw:stroke に書く)。無ければグラフ全体の設定
  stack?: boolean;   // 【追加 0.964】false なら積み上げに入れない (積み上げの棒と、積み上げない折れ線の組み合わせ。無ければグラフ全体の設定)
  /* 【追加 0.3486】データラベル (値・割合・項目名・系列名)。無ければ出さない */
  labels?: { val?: boolean; pct?: boolean; cat?: boolean; ser?: boolean } | null;
  axis2?: boolean;   // 【追加 0.3486】第 2 軸 (右の値の軸) の系列
  sizes?: (number | null)[];   // バブルの大きさ (面積の比)
  dash?: number;   // 【追加 0.14551】線の形 (1 点線・3 一点鎖線。無ければ実線)
}
export interface OdfChart {   // グラフ 1 つ
  kind: string;                 // bar・line・area・circle・ring・scatter (chart: を外したもの)
  horizontal: boolean; stacked: boolean; percent: boolean; lines: boolean; symbols: boolean;
  title: string; subtitle: string; xTitle: string; yTitle: string;
  legend: string | null;        // start・end・top・bottom ・ null (出さない)
  categories: string[]; series: ChartSeries[];
  w: number; h: number;         // 元の大きさ (px)。無ければ 0
  candle?: boolean; upColor?: string; downColor?: string;   // 株価: 始値と終値を箱にするか・箱の色
  seriesAll?: number;           // 【追加 0.900】系列を上限で切ったときの、元の系列の数 (切っていなければ無い)
  yMin?: number; yMax?: number; // 【追加 0.964】値の軸の最小・最大の指定 (Excel の「軸の書式設定」の固定値)
  xMin?: number; xMax?: number; // 【追加 0.13721】散布図の横軸の最小・最大の指定
  yRev?: boolean; xRev?: boolean; catRev?: boolean;   // 【追加 0.13811】軸の反転 (値の軸・散布図の横軸・項目の軸)
  y2Rev?: boolean; xFar?: boolean; yFar?: boolean; xAtMax?: boolean; xAtMin?: boolean; xEnd?: boolean; yEnd?: boolean;   // 【追加 0.13831】第 2 軸の反転と、軸の文字を相手の軸の最大の側に置く指定 (xFar は項目・横軸の文字、yFar は値の軸の文字)。xAtMax・xAtMin は項目の軸が値の最大・最小で交わる。xEnd・yEnd は軸が相手の軸の最大で交わる (軸の題の側)
  blanks?: string;              // 【追加 0.3486】空のセルの描き方 (gap: 線を切る・zero: 0 とする・span: つなぐ)。無ければ今までどおりつなぐ
  y2Title?: string;             // 【追加 0.3486】第 2 軸の題名
  y2Min?: number; y2Max?: number; // 【追加 0.13321】第 2 軸の最小・最大の指定 (Lotus 1-2-3)
  pieTurn?: { angle: number; cw: boolean; outerFirst: boolean };   // 【追加 0.14581】ODF の円・ドーナツの並べ方 (始まりの角度は 3 時から反時計回りの度、cw は時計回り、outerFirst はドーナツの最初の系列を外側の輪にする)。無ければ 12 時から時計回り (Excel)
}

// ---- 読む ---------------------------------------------------------------------------------------
/* 【変更 0.11321】読みは rust/kernels/src/office/odf/chart.rs の odf_chart_read (控えの表・範囲の番地・系列・書式の名前引き)。ここは根の要素を elTree にして渡し、
 *  返った JSON を受けるだけ。0.11213 までの TypeScript は tests/unit/ref/odf-chart-11254-ts.ts。
 *  office:chart の文書 (単独のファイルの content.xml、または埋め込みの Object N/content.xml) を読む */
export function readOdfChart(content: Document | Element, styles: Document | Element | null): OdfChart | null {
  const croot = 'documentElement' in content ? content.documentElement : content;
  const sroot = styles ? ('documentElement' in styles ? styles.documentElement : styles) : null;
  const ct = utf16Bytes(elTree(croot).join('')), stx = sroot ? utf16Bytes(elTree(sroot).join('')) : new Uint8Array(0);
  const r = withKernels((k, put) => {
    const a = put(ct), b = put(stx);
    const st = k.odf_chart_read(a.ptr, ct.length >> 1, b.ptr, stx.length >> 1);
    if (st === -2) throw new RangeError('Invalid array length');   // JS の Array(小数) と同じ
    return JSON.parse(new TextDecoder().decode(takeResult(k))) as OdfChart | null;
  });
  return r;
}

// ---- 描く (SVG の文字列) --------------------------------------------------------------------------
/* 【追加 0.14581】描くためのグラフ: readOdfChart に、ODF の円・ドーナツの並べ方を足す。既定は 12 時から反時計回り (ODF 1.4 Part 3 19.15.1)。
 *  値の軸 (chart:dimension="y") の chart:reverse-direction が true なら時計回り、項目の軸 (x) の指定が true なら最初の系列が外側の輪、chart:angle-offset (20.2、既定 90 度) は始まりの角度 */
export function readOdfChartShown(content: Document | Element, styles: Document | Element | null): OdfChart | null {
  const c = readOdfChart(content, styles);
  if (!c || (c.kind !== 'circle' && c.kind !== 'ring')) return c;
  const root = 'documentElement' in content ? content.documentElement : content;
  const props = new Map<string, Element>();
  for (const s of odfDescendants(root, 'style')) { const p = odfChild(s, 'chart-properties'); if (p) props.set(odfAttr(s, 'name') || '', p); }
  const of = (e: Element) => props.get(odfAttr(e, 'style-name') || '');
  const reversed = (dim: string) => odfDescendants(root, 'axis').some(a => odfAttr(a, 'dimension') === dim && odfAttr(of(a), 'reverse-direction') === 'true');
  const cw = reversed('y');
  const used = [...odfDescendants(root, 'plot-area'), ...odfDescendants(root, 'series')].map(e => odfAttr(of(e), 'angle-offset')).find(v => v !== null);
  const m = /^(-?[\d.]+)(?:\s*(deg|grad|rad))?$/.exec((used ?? '').trim());   // 空白の並びで照合が 2 乗にならない形
  const angle = m ? Number(m[1]) * (m[2] === 'rad' ? 180 / Math.PI : m[2] === 'grad' ? 0.9 : 1) : 90;
  c.pieTurn = { angle: Number.isFinite(angle) ? angle : 90, cw, outerFirst: reversed('x') };
  return c;
}

/* 【変更 0.11254】グラフを SVG の文字列にする所は rust/kernels/src/office/common/chart_svg.rs。ここでは模型を数の並びと文字の並びに写して渡すだけ。
 *  数の並び: [w, h, c.w, c.h, 横・積み上げ・割合・線・印, seriesAll, yMin, yMax, 凡例の符号, 空のセルの符号, 項目の数, 系列の数, 円の点の色の数,
 *   系列ごとに (値の数, xs の有無, xs の数, marks, line, stack, axis2, labels, 値…, xs…)]。文字の並び (NUL でつなぐ): 種類・題名・副題・x 題名・y 題名・y2 題名・項目…・
 *  系列ごとに (名前・色・種類)・円の点の色…。null は NaN・空の文字、真偽の 3 値は 0 (無い)・1 (真)・2 (偽) */
function packChart(c: OdfChart, w: number, h: number): { nums: Float64Array; strs: Uint8Array } {
  const tri = (b: boolean | undefined) => b === undefined ? 0 : b ? 1 : 2;   // 真偽と「指定なし」を数に (0 なし・1 真・2 偽)
  const legend = !c.legend ? 0 : c.legend === 'bottom' ? 1 : c.legend === 'top' ? 2 : c.legend === 'start' ? 3 : 4;
  const pcs = c.series[0]?.pointColors || [];
  const nums: number[] = [w, h, c.w, c.h, +c.horizontal, +c.stacked, +c.percent, +c.lines, +c.symbols, c.seriesAll ?? 0,
    c.yMin !== undefined ? c.yMin : NaN, c.yMax !== undefined ? c.yMax : NaN, legend, c.blanks === 'gap' ? 1 : c.blanks === 'zero' ? 2 : 0,
    c.categories.length, c.series.length, pcs.length];
  const strs: string[] = [c.kind, c.title, c.subtitle, c.xTitle, c.yTitle, c.y2Title || '', ...c.categories];
  for (const s of c.series) {
    const lb = s.labels;
    nums.push(s.values.length, s.xs ? 1 : 0, s.xs ? s.xs.length : 0, tri(s.marks), s.dash && s.line !== false ? 2 + s.dash : tri(s.line), tri(s.stack), s.axis2 ? 1 : 0,
      lb ? (lb.val ? 1 : 0) | (lb.pct ? 2 : 0) | (lb.cat ? 4 : 0) | (lb.ser ? 8 : 0) : -1);
    for (const v of s.values) nums.push(v === null || v === undefined ? NaN : v);
    if (s.xs) for (const v of s.xs) nums.push(v === null || v === undefined ? NaN : v);
    strs.push(s.name, s.color || '', s.kind || '');
  }
  for (const p of pcs) strs.push(p || '');
  const xFix = c.xMin !== undefined || c.xMax !== undefined;
  const flags = (c.yRev ? 1 : 0) | (c.xRev ? 2 : 0) | (c.catRev ? 4 : 0) | (c.y2Rev ? 8 : 0) | (c.xFar ? 16 : 0) | (c.yFar ? 32 : 0) | (c.xAtMax ? 64 : 0) | (c.xAtMin ? 128 : 0) | (c.xEnd ? 256 : 0) | (c.yEnd ? 512 : 0);
  const extra = c.candle !== undefined || c.series.some(s => s.sizes) || !!c.pieTurn;   // 株価・バブル・ODF の円だけの指定
  if (extra || flags || xFix || c.y2Min !== undefined || c.y2Max !== undefined) nums.push(c.y2Min ?? NaN, c.y2Max ?? NaN);   // 数の並びの末尾
  if (extra || flags || xFix) nums.push(c.xMin ?? NaN, c.xMax ?? NaN);   // 【追加 0.13721】その後ろに横軸
  if (extra || flags) nums.push(flags);   // 【追加 0.13811】その後ろに軸の反転の印
  if (extra) {
    nums.push(c.candle ? 1 : 0);
    strs.push(c.upColor || '', c.downColor || '');
    for (const s of c.series) { nums.push(s.sizes?.length ?? 0); for (const v of s.sizes || []) nums.push(v ?? NaN); }
    if (c.pieTurn) nums.push(c.pieTurn.angle, c.pieTurn.cw ? 1 : 0, c.pieTurn.outerFirst ? 1 : 0);
  }
  return { nums: Float64Array.from(nums), strs: new TextEncoder().encode(strs.join('\0')) };
}
/* グラフを SVG の文字列にする。w・h は描く大きさ (px) */
export function chartSvg(c: OdfChart, w: number, h: number): string {
  const { nums, strs } = packChart(c, w, h);
  return new TextDecoder().decode(withKernels((k, put) => { const a = put(new Uint8Array(nums.buffer)), b = put(strs); k.chart_svg(a.ptr, nums.length, b.ptr, strs.length); return takeResult(k); }));
}

// ---- 埋め込みのグラフ -----------------------------------------------------------------------------
/* draw:object (xlink:href="./Object 1"、またはフラット XML の中の office:document) のグラフを読む。グラフでなければ null */
export async function embeddedChart(obj: Element, z: OfficeZip | null): Promise<OdfChart | null> {
  const inline = odfChild(obj, 'document');
  if (inline) return readOdfChartShown(inline, inline);
  const href = (odfAttr(obj, 'href') || '').replace(/^\.\//, '').replace(/\/$/, '');
  if (!href || !z || /^[a-z][a-z0-9+.-]*:/i.test(href) || /\.\./.test(href)) return null;
  try {
    const content = await z.xml(href + '/content.xml');
    if (!content) return null;
    const styles = await z.xml(href + '/styles.xml').catch((e: unknown) => { ignored('グラフの styles.xml は無くても描ける', e); return null; });
    return readOdfChartShown(content, styles);
  } catch (e) { ignored('読めない埋め込みの部品は代わりの枠にする', e); return null; }
}
/* グラフを SVG の画像 (Blob URL) にする。文書を閉じた後は URL を作らない */
export function chartImage(c: OdfChart, w: number, h: number, urls: OfficeUrls): OfficeMediaRef {
  return mediaFromBytes(new TextEncoder().encode(chartSvg(c, w, h)), urls, null);
}

// ---- 単独のグラフのファイル (.odc・.otc・.fodc) ---------------------------------------------------
/* グラフ 1 枚を、用紙 1 枚の文書として出す (文書と同じ表示に乗る) */
export function chartDoc(format: string, c: OdfChart, info: DocProps, urls: OfficeUrls, destroy: () => void) {
  const w = c.w || 640, h = c.h || 400;
  return {
    kind: 'word', format, info, pages: 0, stats: { charts: 1, series: c.series.length, categories: c.categories.length }, destroy,
    async render(host: HTMLElement) {   // グラフのページを描く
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
