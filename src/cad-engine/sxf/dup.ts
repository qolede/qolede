// 【追加 0.14571】重複図形 (表示確認要件書 R7.12 の 5-2 (3))。図形とは仕様の要素 1 つ (寸法線なら矢印や補助線を含む全体) で、
//   座標・大きさ・レイヤ・色・線種・線幅などのすべてのパラメータが同じものを重なりとし、許容差は見ない。比べるのは用紙と
//   複合図形定義 (部分図・作図グループ・作図部品) の中ごと。描くために線や円に分けた後の形では比べない
//   (隣り合う寸法の補助線のように、別の図形の一部が重なるだけのものを数えてしまう)

const EXCLUDED = /^(SUV|[SDCM]-SUV(-.*)?|C-ORD(-.*)?)$/i;   // 図面確認の対象外のレイヤ (check と同じ)

/** 図形でないフィーチャ (定義・図面の情報) */
const SFC_DEFINITIONS = new Set(['drawing_sheet_feature', 'drawing_attribute_feature', 'layer_feature', 'pre_defined_font_feature', 'user_defined_font_feature',
  'pre_defined_colour_feature', 'user_defined_colour_feature', 'width_feature', 'text_font_feature', 'pre_defined_colour']);
/** 複合曲線の構成要素になる曲線 */
const SFC_CURVES = new Set(['line_feature', 'polyline_feature', 'circle_feature', 'arc_feature', 'ellipse_feature', 'ellipse_arc_feature', 'spline_feature', 'clothoid_feature']);

/** SFC (フィーチャの注釈で書いた図面) の重複図形の数。部分図などの定義は、要素の後ろに sfig_org_feature が続く。
 *  レイヤの表は図形より後ろに書かれるので、定義ごとに分けておき、最後に数える */
export function sfcDuplicates(text: string): number {
  const layers: string[] = [];
  const groups: Array<Array<[string, string]>> = [[]];
  for (const m of text.matchAll(/\/\*SXF(?:3\.1|3)?\s*#\s*\d+\s*=\s*(\w+)\s*\(([\s\S]*?)\)\s*;?\s*SXF(?:3\.1|3)?\*\//g)) {
    const name = m[1] === 'composite_curve_feature' ? 'composite_curve_org_feature' : m[1], args = m[2].replace(/[\r\n]+/g, '').trim();
    const group = groups[groups.length - 1];
    if (name === 'layer_feature') layers.push(args.replace(/^\\?'/, '').replace(/\\?'\s*,[^,]*$/, ''));
    else if (name === 'sfig_org_feature') groups.push([]);
    // 複合曲線は塗りの外形の定義で、直前に続く曲線はその構成要素 (単独の図形ではない)
    else if (name === 'composite_curve_org_feature') { while (group.length && SFC_CURVES.has(group[group.length - 1][0])) group.pop(); }
    else if (!SFC_DEFINITIONS.has(name)) group.push([name, args]);
  }
  let dup = 0;
  for (const group of groups) {
    const seen = new Set<string>();
    for (const [name, args] of group) {
      const layer = /^'(\d+)'/.exec(args);
      if (layer && EXCLUDED.test(layers[Number(layer[1]) - 1] || '')) continue;
      const key = name + '(' + args;
      if (seen.has(key)) dup++; else seen.add(key);
    }
  }
  return dup;
}

/** P21 (AP202) の重複図形の数。用紙と部分図などの表現 (items の並び) ごとに、要素が指す先をたどった中身とレイヤで比べる */
export function p21Duplicates(text: string): number {
  const bodies = new Map<string, string>();
  for (const m of text.matchAll(/#(\d+)\s*=\s*((?:'(?:[^']|'')*'|\/\*[\s\S]*?\*\/|[^;'/]|\/(?!\*))*);/g)) bodies.set(m[1], m[2]);
  const typeIs = (body: string, re: RegExp) => re.test(body.slice(0, body.startsWith('(') ? undefined : body.indexOf('(') + 1));
  const layerOf = new Map<string, string>(), parent = new Map<string, string>();
  const root = (i: string): string => { let r = i; while (parent.has(r) && parent.get(r) !== r) r = parent.get(r)!; return r; };
  for (const body of bodies.values()) {
    if (/^PRESENTATION_LAYER_ASSIGNMENT\s*\(/.test(body)) {
      const m = /\(\s*'((?:[^']|'')*)'\s*,\s*'(?:[^']|'')*'\s*,\s*\(([^)]*)\)/.exec(body);
      if (m) for (const r of m[2].matchAll(/#(\d+)/g)) layerOf.set(r[1], m[1]);
    } else if (/^DIMENSION_CALLOUT_RELATIONSHIP\s*\(/.test(body)) {   // 寸法は 2 つのまとまりで 1 つの図形
      const r = [...body.matchAll(/#(\d+)/g)].map(x => x[1]);
      if (r.length >= 2) { const a = root(r[0]), b = root(r[1]); if (a !== b) parent.set(b, a); }
    }
  }
  // 中身を番号にする (同じ中身は同じ番号)。指す先の番号に置き換えるので、参照の番号が違っても中身が同じなら同じになる
  const ids = new Map<string, number>(), memo = new Map<string, number>(), excluded = new Set<number>();
  const canon = (id: string, depth: number): number => {
    let n = memo.get(id);
    if (n !== undefined) return n;
    memo.set(id, -1);
    let out = false;
    const layer = layerOf.get(id);
    const body = (bodies.get(id) || '').replace(/'(?:[^']|'')*'|#(\d+)|\s+/g, (s, ref) => {
      if (ref === undefined) return s[0] === "'" ? s : '';
      const c = depth < 40 ? canon(ref, depth + 1) : -1;
      if (excluded.has(c)) out = true;
      return '#' + c;
    }) + (layer === undefined ? '' : '@' + layer);
    n = ids.get(body);
    if (n === undefined) ids.set(body, n = ids.size);
    if (out || (layer !== undefined && EXCLUDED.test(layer))) excluded.add(n);
    memo.set(id, n);
    return n;
  };
  let dup = 0;
  for (const body of bodies.values()) {
    if (!typeIs(body, /SUBFIGURE_REPRESENTATION|SHEET_REVISION|SYMBOL_REPRESENTATION\b|DRAUGHTING_MODEL/)) continue;
    const list = /\(\s*(#\d+(?:\s*,\s*#\d+)*)\s*\)/.exec(body);
    if (!list) continue;
    const figures = new Map<string, number[]>();
    for (const r of list[1].matchAll(/#(\d+)/g)) {
      if (!typeIs(bodies.get(r[1]) || '', /OCCURRENCE|CALLOUT|STYLED_ITEM|MAPPED_ITEM/)) continue;
      const k = root(r[1]), f = figures.get(k);
      if (f) f.push(canon(r[1], 0)); else figures.set(k, [canon(r[1], 0)]);
    }
    const seen = new Set<string>();
    for (const f of figures.values()) {
      if (f.some(n => excluded.has(n))) continue;
      const key = f.sort((a, b) => a - b).join(',');
      if (seen.has(key)) dup++; else seen.add(key);
    }
  }
  return dup;
}
