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
// 【変更 0.9991】読みは rust/kernels/src/office/common/dml_chart.rs の dml_chart (色は ooxml/package.rs の dml_color)。ここは部品に渡して、項目の数値に表示形式 (NumFmt) を
//   当てるだけ。0.9981 までの TypeScript は tests/unit/ref/dml-chart-ts.ts
import { CHART_POINTS, CHART_SERIES, CHART_VALUES } from '../../common/limits';
import { takeResult, utf16Bytes, withKernels } from '../../common/wasm/kernels';
import { OfficeError } from '../common/prelude';
import type { OfficeTheme } from '../common/prelude';
import { NumFmt } from '../common/numfmt';
import type { OdfChart } from '../odf/chart';

/* グラフの部品を読んだもの: chart はグラフ (読めなければ null)、bad は読みで例外になる所があった、kind・title は描けないときの枠に出す種類の呼び名と題名 */
export interface DmlChartRead { chart: OdfChart | null; bad: boolean; kind: string; title: string }

/* c:chartSpace の部品の文字 (text) を読む。theme は系列の既定の色に使う */
export function dmlChartRead(text: string | null, theme: OfficeTheme | null, date1904 = false): DmlChartRead {
  if (text === null) return { chart: null, bad: false, kind: 'グラフ', title: '' };
  const th = theme ? Object.entries(theme.colors).flat().join('\u0001') : '';
  const r = withKernels((k, put) => {
    const t = put(utf16Bytes(text)), h = put(utf16Bytes(th));
    k.dml_chart(t.ptr, text.length, h.ptr, th.length, theme ? 1 : 0, CHART_VALUES, CHART_SERIES, CHART_POINTS);
    return JSON.parse(new TextDecoder().decode(takeResult(k))) as DmlChartRead & { chart: (OdfChart & { catFmt?: string }) | null };
  });
  const c = r.chart;
  if (c && c.catFmt !== undefined) {
    // 項目の数値の控えは表示形式 (日付など) で文字にする
    const code = c.catFmt;
    delete c.catFmt;
    c.categories = c.categories.map(v => {
      const n = v.trim() === '' || !Number.isFinite(Number(v)) ? null : Number(v);
      if (n === null) return v;
      try { return NumFmt.format(n, code, { date1904 }).text; } catch { return v; }
    });
  }
  return { chart: c, bad: !!r.bad, kind: r.kind, title: r.title };
}
/* c:chartSpace の部品の文字を OdfChart にする。グラフでなければ null、読みで例外になる所があれば OfficeError */
export function readDmlChart(text: string | null, theme: OfficeTheme | null, date1904 = false): OdfChart | null {
  const r = dmlChartRead(text, theme, date1904);
  if (r.bad) throw new OfficeError('グラフを読めませんでした。');
  return r.chart;
}
/* グラフシートの関係 Id: mode 0 はシートの部品の drawing、1 は描画の部品の中のグラフ (c:chart)。無ければ null。部品が根から壊れていれば OfficeError */
export function chartRelId(text: string, mode: 0 | 1, name: string): string | null {
  return withKernels((k, put) => {
    const t = put(utf16Bytes(text));
    if (k.ooxml_chart_ref(t.ptr, text.length, mode) < 0) throw new OfficeError(name + ' を読めませんでした (XML として壊れています)。');
    return new TextDecoder().decode(takeResult(k)) || null;
  });
}
