// 【凍結 0.9991】0.9981 の src/office-core/dml-chart.ts (グラフの読みは rust/kernels/src/dml_chart.rs に移した)。wasm-kernels-9991 の突き合わせに使う。直さない
// =================================================================================================
// 【追加 0.961】Excel・Word・PowerPoint のグラフ (DrawingML の c:chartSpace、xl/charts/chartN.xml など) を読む
//
// 作者の依頼 (先送りしてきた実装候補_0956 の 3)。0.960 までは「📊 棒グラフ「…」(グラフの表示には対応していません)」の枠だけで、
// グラフシートは「対応していません」だった。読んだグラフは 0.854 の OpenDocument のグラフと同じ模型 (OdfChart) にして、
// odf-chart の chartSvg でそのまま描く (描き方・上限・描かないものは odf-chart と同じ)。
// 値は、グラフの部品が持つ値の控え (c:strCache・c:numCache、または c:strLit・c:numLit) から読む。元のシートの範囲は見に行かない
// (Excel・Word・PowerPoint はどれも控えを書く。数式を再計算しないのと同じく、保存された値を描く)。
// 読むもの: 棒 (縦・横、並べる・積み上げ・100% 積み上げ)、折れ線 (点の印の有無)、面、円・ドーナツ、散布図、組み合わせ (系列ごとの種類)、
//   題名 (自動の題名は系列が 1 つのときの系列の名前)、凡例の位置、軸の題名、系列と円の点の色 (無ければテーマの accent1〜6)、
//   項目の数値の表示形式 (日付など。NumFmt で文字にする)。
// 近く描くもの: 3D は平らに、株価・レーダー・等高線は折れ線、バブルは散布図、補助円グラフ付きは円。
// =================================================================================================
import { CHART_POINTS, CHART_SERIES, CHART_VALUES } from '../../../src/common/limits';
import { ooxmlAll, ooxmlAttr, ooxmlChild, ooxmlChildren, ooxmlNum } from '../../../src/office-core/common/prelude';
import { dmlColor, lumModOff } from './dml-color-ts';   // 【変更 0.10402】
import type { OfficeTheme } from '../../../src/office-core/common/prelude';
import { NumFmt } from '../../../src/office-core/common/numfmt';
import type { ChartSeries, OdfChart } from '../../../src/office-core/odf/chart';

const KIND: Record<string, string> = {
  barChart: 'bar', bar3DChart: 'bar', lineChart: 'line', line3DChart: 'line', stockChart: 'line', radarChart: 'line',
  surfaceChart: 'line', surface3DChart: 'line', areaChart: 'area', area3DChart: 'area', pieChart: 'circle', pie3DChart: 'circle',
  ofPieChart: 'circle', doughnutChart: 'ring', scatterChart: 'scatter', bubbleChart: 'scatter'
};
/** グラフの種類の呼び名 (描けなかったときの枠に出す) */
const DML_CHART_NAME: Record<string, string> = {
  barChart: '棒グラフ', bar3DChart: '棒グラフ', lineChart: '折れ線グラフ', line3DChart: '折れ線グラフ',
  pieChart: '円グラフ', pie3DChart: '円グラフ', ofPieChart: '円グラフ', doughnutChart: 'ドーナツグラフ', areaChart: '面グラフ', area3DChart: '面グラフ',
  scatterChart: '散布図', radarChart: 'レーダーチャート', bubbleChart: 'バブルチャート', stockChart: '株価チャート',
  surfaceChart: '等高線グラフ', surface3DChart: '等高線グラフ'
};
const DEFAULT_ACCENTS = ['#4472C4', '#ED7D31', '#A5A5A5', '#FFC000', '#5B9BD5', '#70AD47'];
const val = (el: Element | null, name: string) => ooxmlAttr(ooxmlChild(el, name), 'val');
/** 【追加 0.3486】真偽の要素 (CT_Boolean)。要素が無ければ dflt、要素があって val を省けば真 (ECMA-376 21.2.2.x の既定は val="true")。
 *  0.3485 までは「val が '1' か」だけを見て、<c:delete/>・val="true" を偽と読んだ (OOXML を OSS と比べた結果_20261212 の E10) */
const flag = (el: Element | null, name: string, dflt: boolean) => {
  const e = ooxmlChild(el, name);
  if (!e) return dflt;
  const v = ooxmlAttr(e, 'val');
  return v === null || v === '1' || v === 'true';
};
/** 【追加 0.3486】データラベル (c:dLbls) の出すもの。何も出さなければ null */
function labelsOf(d: Element | null): ChartSeries['labels'] | undefined {
  if (!d) return undefined;
  if (flag(d, 'delete', false)) return null;
  const lb = { val: flag(d, 'showVal', false), pct: flag(d, 'showPercent', false), cat: flag(d, 'showCatName', false), ser: flag(d, 'showSerName', false) };
  return lb.val || lb.pct || lb.cat || lb.ser ? lb : null;
}
/** 子孫の要素を名前 (localName) で集める (all と同じ。getElementsByTagNameNS を使わないので、試験用の DOM でも読める) */
function desc(el: Element | null, name: string, out: Element[] = []): Element[] {
  for (const k of ooxmlChildren(el)) { if (k.localName === name) out.push(k); desc(k, name, out); }
  return out;
}

/** 既定の系列の色: テーマの accent1〜6。7 個目からは Excel と同じく暗く・明るくした色を順に使う */
export function chartAccent(i: number, theme: OfficeTheme | null): string {
  const c = theme ? theme.colors : null;
  const base = (c && c['accent' + ((i % 6) + 1)]) || DEFAULT_ACCENTS[i % 6];
  const round = Math.floor(i / 6) % 4;
  return round === 0 ? base : round === 1 ? lumModOff(base, 0.6, 0) : round === 2 ? lumModOff(base, 0.8, 0.2) : lumModOff(base, 0.8, 0);
}

/** 値の控え (strRef・numRef・multiLvlStrRef の中の Cache、または Lit) を、idx の順の配列にする */
function cacheOf(ref: Element | null): { vals: (string | null)[]; code: string | null } {
  if (!ref) return { vals: [], code: null };
  let cache: Element | null = null;
  for (const k of ooxmlChildren(ref)) {
    const n = k.localName;
    if (n === 'strLit' || n === 'numLit') { cache = k; break; }
    if (n === 'strRef' || n === 'numRef' || n === 'multiLvlStrRef') { cache = ooxmlChildren(k).find(x => /Cache$/.test(x.localName)) || null; break; }
  }
  if (!cache) return { vals: [], code: null };
  // 階層のある項目 (multiLvlStrCache) は、いちばん内側 (最初の lvl) を使う
  const lvl = ooxmlChild(cache, 'lvl');
  const src = lvl || cache;
  const count = Math.min(CHART_VALUES, Math.max(0, ooxmlNum(val(cache, 'ptCount'), 0)));
  const vals: (string | null)[] = new Array(count).fill(null);
  for (const pt of ooxmlChildren(src, 'pt')) {
    const i = ooxmlNum(ooxmlAttr(pt, 'idx'), -1);
    if (i < 0 || i >= CHART_VALUES) continue;
    while (vals.length <= i) vals.push(null);
    const v = ooxmlChild(pt, 'v');
    vals[i] = v ? (v.textContent || '') : null;
  }
  return { vals, code: (ooxmlChild(cache, 'formatCode') || { textContent: null }).textContent };
}
const toNum = (s: string | null) => s === null || s.trim() === '' || !Number.isFinite(Number(s)) ? null : Number(s);
/** 項目の名前: 数値の控えは表示形式 (日付など) で文字にする */
function categoryText(ref: Element | null, date1904: boolean): string[] {
  const { vals, code } = cacheOf(ref);
  const numeric = !!ref && ooxmlChildren(ref).some(k => k.localName === 'numRef' || k.localName === 'numLit');
  return vals.map(v => {
    if (v === null) return '';
    if (!numeric || !code || code === 'General') return v;
    const n = toNum(v);
    if (n === null) return v;
    try { return NumFmt.format(n, code, { date1904 }).text; } catch { return v; }
  });
}
/** 文字の入れ物 (c:tx の rich か strRef、c:title) の文字 */
function richText(el: Element | null): string {
  if (!el) return '';
  const tx = ooxmlChild(el, 'tx') || el;
  const rich = ooxmlChild(tx, 'rich');
  if (rich) return ooxmlChildren(rich, 'p').map(p => desc(p, 't').map(t => t.textContent || '').join('')).join(' ').trim();
  const c = cacheOf(tx).vals.filter(v => v !== null);
  if (c.length) return c.join(' ').trim();
  return (ooxmlChild(tx, 'v') || { textContent: '' }).textContent!.trim();
}
/** 塗りか線の色 (spPr の solidFill、または ln の solidFill)。noFill は 'none' */
function spColor(sp: Element | null, theme: OfficeTheme | null, lineFirst: boolean): string | null {
  if (!sp) return null;
  // fill は塗り (solidFill、無ければ gradFill の最初の色) の色、line は線 (ln の solidFill) の色
  const fill = () => { const s = ooxmlChild(sp, 'solidFill'); if (s) { const c = dmlColor(s, theme); return c ? c.color : null; } const g = ooxmlChild(sp, 'gradFill'); if (g) { const c = dmlColor(desc(g, 'gs')[0] || null, theme); return c ? c.color : null; } return null; };
  const line = () => { const ln = ooxmlChild(sp, 'ln'); const s = ooxmlChild(ln, 'solidFill'); if (!s) return null; const c = dmlColor(s, theme); return c ? c.color : null; };
  return lineFirst ? (line() || fill()) : (fill() || line());
}
// 線を引かない (ln が noFill) か
const lineOff = (sp: Element | null) => !!ooxmlChild(ooxmlChild(sp, 'ln'), 'noFill');

/** c:chartSpace の文書を OdfChart にする。グラフでなければ null。theme は系列の既定の色に使う */
export function readDmlChart(doc: Document | Element | null, theme: OfficeTheme | null, date1904 = false): OdfChart | null {
  if (!doc) return null;
  const root = 'documentElement' in doc ? doc.documentElement : doc;
  const chart = root && root.localName === 'chartSpace' ? ooxmlChild(root, 'chart') : (root && root.localName === 'chart' ? root : null);
  const plot = ooxmlChild(chart, 'plotArea');
  if (!chart || !plot) return null;
  const groups = ooxmlChildren(plot).filter(k => KIND[k.localName]);
  if (!groups.length) return null;
  const first = groups[0];
  const kind = KIND[first.localName];
  const barGroup = groups.find(g => /^bar/.test(g.localName)) || null;
  const grouping = val(barGroup || first, 'grouping') || '';
  const horizontal = !!barGroup && val(barGroup, 'barDir') === 'bar';
  // 【追加 0.3486】第 2 軸のグループ: グループの値の軸 (c:axId の指す valAx) が、最初の値の軸と違うもの。散布図・円は除く
  const valAxes = ooxmlChildren(plot, 'valAx');
  const firstVal = valAxes[0] ? val(valAxes[0], 'axId') : null;
  const secondary = new Set<Element>();
  if (valAxes.length > 1) for (const g of groups) {
    if (/^(scatter|bubble|pie|doughnut|ofPie)/.test(g.localName)) continue;
    const ids = ooxmlChildren(g, 'axId').map(a => ooxmlAttr(a, 'val'));
    const vAx = valAxes.find(a => ids.includes(val(a, 'axId')));
    if (vAx && val(vAx, 'axId') !== firstVal && !flag(vAx, 'delete', false)) secondary.add(g);
  }
  const series: ChartSeries[] = [];
  let categories: string[] = [];
  let points = 0, seriesAll = 0, symbols = true, lines = true;
  for (const g of groups) {
    const gk = KIND[g.localName];
    if (g.localName === 'lineChart' && val(g, 'marker') === '0') symbols = false;
    if (g.localName === 'scatterChart' && /^(marker|none)$/.test(val(g, 'scatterStyle') || '')) lines = false;
    const lineLike = gk === 'line' || gk === 'scatter';
    // 【追加 0.964】積み上げはグループごと (積み上げの棒 + 折れ線で、折れ線は積み上げない。0.963 のレビュー F-5)
    const gStacked = /stacked/i.test(val(g, 'grouping') || '');
    for (const s of ooxmlChildren(g, 'ser')) {
      seriesAll++;
      if (series.length >= CHART_SERIES || points >= CHART_POINTS) continue;
      const scatter = gk === 'scatter';
      const vRef = scatter ? ooxmlChild(s, 'yVal') : ooxmlChild(s, 'val');
      const cRef = scatter ? ooxmlChild(s, 'xVal') : ooxmlChild(s, 'cat');
      const values = cacheOf(vRef).vals.map(toNum);
      // 【変更 0.964】散布図の X が文字・空だけなら 1, 2, 3… とする (Excel と同じ。0.963 は何も描かなかった。0.963 のレビュー F-7)
      let xs = scatter && cRef ? cacheOf(cRef).vals.map(toNum) : null;
      if (xs && !xs.some(x => x !== null)) xs = null;
      else if (xs) xs = xs.map((x, i) => x === null ? i + 1 : x);
      if (!categories.length && !scatter && cRef) categories = categoryText(cRef, date1904);
      points += values.length + (xs ? xs.length : 0);
      const sp = ooxmlChild(s, 'spPr');
      const idx = ooxmlNum(val(s, 'idx'), series.length);
      const sym = val(ooxmlChild(s, 'marker'), 'symbol');
      const one: ChartSeries = {
        name: richText(ooxmlChild(s, 'tx') ? s : null) || '系列 ' + (series.length + 1),
        values, xs, color: spColor(sp, theme, lineLike) || chartAccent(idx, theme),
        kind: gk === kind ? null : gk
      };
      if (!gStacked) one.stack = false;
      // 【追加 0.3486】データラベル (系列の指定、無ければグループの指定) と第 2 軸
      const lb = labelsOf(ooxmlChild(s, 'dLbls'));
      const lbAll = lb === undefined ? labelsOf(ooxmlChild(g, 'dLbls')) : lb;
      if (lbAll) one.labels = lbAll;
      if (secondary.has(g)) one.axis2 = true;
      if (lineLike) {
        if (sym) one.marks = sym !== 'none';
        if (lineOff(sp)) one.line = false;
      }
      // 円の点ごとの色 (既定はテーマの accent を順に。c:dPt があればその色)
      if (gk === 'circle' || gk === 'ring') {
        const vary = flag(g, 'varyColors', true);   // 【変更 0.3486】val を省いた・"false" も読む (E10)
        const pc: (string | null)[] = values.map((_, i) => vary ? chartAccent(i, theme) : one.color);
        for (const dp of ooxmlChildren(s, 'dPt')) {
          const i = ooxmlNum(val(dp, 'idx'), -1);
          const c = spColor(ooxmlChild(dp, 'spPr'), theme, false);
          if (i >= 0 && i < pc.length && c) pc[i] = c;
        }
        one.pointColors = pc;
      }
      series.push(one);
    }
  }
  // 【追加 0.964】どの系列にも値が無い (控えの値の無い、参照 c:f だけのグラフ) ときは、空の図でなく「描けません」の枠にする (0.963 のレビュー F-8)
  if (series.length && !series.some(s => s.values.some(v => v !== null))) return null;
  if (!categories.length) categories = (series[0] ? series[0].values : []).map((_, i) => String(i + 1));
  // 題名: c:title に文字があればそれ。文字の無い c:title は自動の題名 (系列が 1 つならその名前、円なら系列の名前)
  const tEl = ooxmlChild(chart, 'title');
  let title = tEl ? richText(tEl) : '';
  // 【変更 0.3486】自動の題名: 文字の無い c:title か、c:title が無くても autoTitleDeleted が偽と書いてあり、系列が 1 つのとき (Excel・LibreOffice と同じ)
  const autoDel = flag(chart, 'autoTitleDeleted', !tEl);
  if (!title && !autoDel && seriesAll === 1 && series.length === 1) title = series[0].name;
  // 軸の題名: 項目の軸 (散布図は下の値の軸) を xTitle、値の軸を yTitle
  const axes = ooxmlChildren(plot).filter(k => /Ax$/.test(k.localName));
  const isX = (a: Element) => kind === 'scatter' ? /^[bt]$/.test(val(a, 'axPos') || '') : a.localName === 'catAx' || a.localName === 'dateAx';
  const xAx = axes.find(isX) || null, yAx = axes.find(a => a.localName === 'valAx' && !isX(a)) || null;
  const axTitle = (a: Element | null) => a && ooxmlChild(a, 'title') && !flag(a, 'delete', false) ? richText(ooxmlChild(a, 'title')) : '';   // 【変更 0.3486】<c:delete/> も (E10)
  const y2Ax = secondary.size ? valAxes.find(a => val(a, 'axId') !== firstVal && !flag(a, 'delete', false)) || null : null;
  // 【追加 0.3486】空のセルの描き方 (c:dispBlanksAs。無ければ Excel 2007 以降の既定の gap)
  const blanks = val(chart, 'dispBlanksAs') || 'gap';
  // 【追加 0.964】軸の向き (c:scaling の orientation = maxMin は「軸を反転する」) と、値の軸の最小・最大 (0.963 のレビュー F-4)
  const pie = kind === 'circle' || kind === 'ring';
  if (!pie && kind !== 'scatter' && val(ooxmlChild(xAx, 'scaling'), 'orientation') === 'maxMin') {
    categories = categories.toReversed();
  }
  // 【追加 0.13841】第 2 軸の系列は第 2 の項目の軸の向きに従う (dml_chart.rs と同じ)
  if (!pie && kind !== 'scatter') {
    const flipped = (a: typeof xAx | undefined) => !!a && val(ooxmlChild(a, 'scaling'), 'orientation') === 'maxMin';
    const x2Ax = axes.filter(isX)[1];
    for (const s of series) if (s.axis2 ? flipped(x2Ax || xAx) : flipped(xAx)) { s.values = s.values.toReversed(); if (s.pointColors) s.pointColors = s.pointColors.toReversed(); }
  }
  // 【追加 0.13811】軸の反転の印 (dml_chart.rs と同じ)
  const rev = (a: typeof yAx) => val(ooxmlChild(a, 'scaling'), 'orientation') === 'maxMin';
  const far = (a: typeof yAx) => { const p = val(a, 'tickLblPos'); return !pie && (p === 'high' ? true : p === 'low' ? false : val(a, 'crosses') === 'max'); };
  const ysc = ooxmlChild(yAx, 'scaling');
  const yMin = ysc && ooxmlChild(ysc, 'min') ? Number(val(ysc, 'min')) : NaN, yMax = ysc && ooxmlChild(ysc, 'max') ? Number(val(ysc, 'max')) : NaN;
  // 【追加 0.13721】散布図の横軸の最小・最大の指定 (dml_chart.rs と同じ)
  const xsc = kind === 'scatter' ? ooxmlChild(xAx, 'scaling') : null;
  const xMin = xsc && ooxmlChild(xsc, 'min') ? Number(val(xsc, 'min')) : NaN, xMax = xsc && ooxmlChild(xsc, 'max') ? Number(val(xsc, 'max')) : NaN;
  const leg = ooxmlChild(chart, 'legend');
  const lp = val(leg, 'legendPos') || 'r';
  return {
    kind, horizontal, stacked: /stacked/i.test(grouping), percent: grouping === 'percentStacked',
    lines, symbols,
    title, subtitle: '', xTitle: pie ? '' : axTitle(xAx), yTitle: pie ? '' : axTitle(yAx),
    legend: leg && !flag(leg, 'delete', false) ? ({ l: 'start', r: 'end', tr: 'end', t: 'top', b: 'bottom' } as Record<string, string>)[lp] || 'end' : null,
    categories, series, w: 0, h: 0,
    ...(seriesAll > series.length ? { seriesAll } : {}),
    ...(!pie && Number.isFinite(yMin) ? { yMin } : {}), ...(!pie && Number.isFinite(yMax) ? { yMax } : {}),
    ...(!pie && rev(yAx) ? { yRev: true } : {}), ...(kind === 'scatter' && rev(xAx) ? { xRev: true } : {}), ...(!pie && kind !== 'scatter' && rev(xAx) ? { catRev: true } : {}),
    ...(!pie && rev(y2Ax) ? { y2Rev: true } : {}), ...(far(xAx) ? { xFar: true } : {}), ...(far(yAx) ? { yFar: true } : {}),
    ...(!pie && val(xAx, 'crosses') === 'max' ? { xEnd: true } : {}), ...(!pie && val(yAx, 'crosses') === 'max' ? { yEnd: true } : {}),
    ...(!pie && kind !== 'scatter' && val(xAx, 'crosses') === 'max' ? { xAtMax: true } : {}), ...(!pie && kind !== 'scatter' && val(xAx, 'crosses') === 'min' ? { xAtMin: true } : {}),
    ...(Number.isFinite(xMin) ? { xMin } : {}), ...(Number.isFinite(xMax) ? { xMax } : {}),
    ...(!pie && /^(gap|zero|span)$/.test(blanks) ? { blanks } : {}),
    ...(y2Ax && axTitle(y2Ax) ? { y2Title: axTitle(y2Ax) } : {})
  };
}
/** グラフの部品の、種類の呼び名と題名 (描けないときの枠に出す) */
export function dmlChartLabel(doc: Document | null): { kind: string; title: string } {
  const t = doc ? ooxmlAll(doc, 'title')[0] : null;
  const pa = doc ? ooxmlAll(doc, 'plotArea')[0] : null;
  const ty = ooxmlChildren(pa).find(k => /Chart$/.test(k.localName));
  return { kind: ty ? DML_CHART_NAME[ty.localName] || 'グラフ' : 'グラフ', title: t ? ooxmlAll(t, 't').map(x => x.textContent).join('') : '' };
}
/** シートのグラフ (chartsheet) の部品から、描画の部品を辿ってグラフの部品の場所を探す */
export function chartPartOfDrawing(drawing: Document | null): Element | null {
  return drawing ? ooxmlAll(drawing, 'chart').find(c => c.namespaceURI && /drawingml\/2006\/chart/.test(c.namespaceURI)) || null : null;
}
