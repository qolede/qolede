// 【追加 0.13441】属性の値で色を分ける決まり (Shapefile の塗り分け。formats/geo/shp-color)。画面に触らない。
//   ・数の項目で違う値が THEME_KINDS より多ければ、件数がほぼ同じになる 5 段に分ける (薄い黄 → 濃い赤)。
//   ・ほかは値ごとに色を分ける。多いときは件数の多い順に THEME_KINDS 色、残りは「その他」。空の値は「値なし」(灰色)。

export const THEME_KINDS = 12;
const KIND_COLORS = ['#1f77b4', '#ff7f0e', '#2ca02c', '#d62728', '#9467bd', '#8c564b', '#e377c2', '#bcbd22', '#17becf', '#aec7e8', '#ffbb78', '#98df8a'];
const STEP_COLORS = ['#ffffb2', '#fecc5c', '#fd8d3c', '#f03b20', '#bd0026'];
const OTHER_COLOR = '#7f7f7f', NONE_COLOR = '#c7c7c7';

// 凡例の 1 区分 (名前・色・件数)
export interface ThemeClass { label: string; color: string; count: number; }
export interface Theme { classes: ThemeClass[]; of: Int16Array; note: string; }   // of[i]: i 番の値の区分 (classes の番号)

const fmt = (v: number) => (Math.round(v * 1000) / 1000).toLocaleString('ja-JP', { maximumFractionDigits: 3 });

/* 値の並び (空は値なし) を区分に分ける。numeric: 数の項目 */
export function makeTheme(values: string[], numeric: boolean): Theme {
  const of = new Int16Array(values.length).fill(-1);
  const seen = new Map<string, number>();
  for (const v of values) if (v !== '') seen.set(v, (seen.get(v) || 0) + 1);
  const classes: ThemeClass[] = [];
  let note = '';
  const nums = numeric && seen.size > THEME_KINDS ? values.map(v => v === '' ? NaN : Number(v)) : null;
  const sorted = nums ? Float64Array.from(nums.filter(Number.isFinite)).sort() : null;
  if (nums && sorted && sorted.length) {
    // 5 段の境目 (件数の 1/5 ごとの値)。同じ値が続く所は段をまとめる
    const edges: number[] = [];
    for (let k = 1; k < 5; k++) { const e = sorted[Math.floor(k * sorted.length / 5)]; if (e > sorted[0] && e !== edges[edges.length - 1]) edges.push(e); }
    const top = sorted[sorted.length - 1];
    const even = !edges.length;   // ほとんどが同じ値で件数では分けられないときは、値の幅を 5 等分する
    if (even) for (let k = 1; k < 5; k++) edges.push(sorted[0] + (top - sorted[0]) * k / 5);
    const lows = [sorted[0], ...edges];
    lows.forEach((low, i) => classes.push({
      label: i === lows.length - 1 ? fmt(low) + ' 以上 (最大 ' + fmt(top) + ')' : fmt(low) + ' 以上 ' + fmt(lows[i + 1]) + ' 未満',
      color: STEP_COLORS[lows.length === 1 ? 2 : Math.round(i * 4 / (lows.length - 1))], count: 0 }));
    nums.forEach((v, i) => {
      if (!Number.isFinite(v)) return;
      let c = 0;
      while (c + 1 < lows.length && v >= lows[c + 1]) c++;
      of[i] = c; classes[c].count++;
    });
    note = even ? '同じ値が多いので、値の幅を等しく分けています' : '件数がほぼ同じになるように段に分けています';
  } else {
    let keys = [...seen.keys()].sort((a, b) => seen.get(b)! - seen.get(a)!);
    const rest = keys.length > THEME_KINDS ? keys.length - THEME_KINDS : 0;
    keys = keys.slice(0, THEME_KINDS);
    keys.sort(numeric ? (a, b) => Number(a) - Number(b) : (a, b) => a.localeCompare(b, 'ja'));
    const no = new Map(keys.map((k, i) => [k, i]));
    keys.forEach((k, i) => classes.push({ label: k, color: KIND_COLORS[i], count: seen.get(k)! }));
    const other = rest ? classes.push({ label: 'その他 (' + rest.toLocaleString('ja-JP') + ' 種類)', color: OTHER_COLOR, count: 0 }) - 1 : -1;
    values.forEach((v, i) => {
      if (v === '') return;
      const c = no.get(v);
      if (c !== undefined) of[i] = c;
      else { of[i] = other; classes[other].count++; }
    });
  }
  const none = of.reduce((n, c) => n + (c < 0 ? 1 : 0), 0);
  if (none) {
    const c = classes.push({ label: '値なし', color: NONE_COLOR, count: none }) - 1;
    for (let i = 0; i < of.length; i++) if (of[i] < 0) of[i] = c;
  }
  return { classes, of, note };
}
