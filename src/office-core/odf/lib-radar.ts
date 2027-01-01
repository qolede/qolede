// =================================================================================================
// レーダーのグラフの向きと、ドーナツの輪の順 (下の ringXml) を仕様に合わせる (ODF 1.4 Part 3 19.15.1: レーダーの角度の軸は 12 時から反時計回り)
//
// 表示用ライブラリは時計回りに描くので、ODF のレーダーに限り、渡す前に控えの表を「先頭はそのまま、2 番目から後ろを逆順」に
// 作り直し、系列と項目の番地を控えの表に向ける (ライブラリは local-table の番地なら控えの表を読む)。
// 系列の順・名前・凡例は変えない。Excel などのグラフと、内蔵の描画 (chart_svg) には関係しない
// =================================================================================================
import { readOdfChart } from './chart';
import { odfAttr, odfDescendants, odfLocalName } from './xml';
import { parseXml } from '../common/prelude';

const URN = 'urn:oasis:names:tc:opendocument:xmlns:';
const CHART = URN + 'chart:1.0', TABLE = URN + 'table:1.0', OFFICE = URN + 'office:1.0', TEXT = URN + 'text:1.0';

/* レーダーのグラフの部品らしいか (XML を読む前の下見) */
export const looksRadar = (xml: string) => /:class\s*=\s*["']chart:(?:filled-)?radar["']/.test(xml);

const col = (i: number): string => (i >= 26 ? col(Math.floor(i / 26) - 1) : '') + String.fromCharCode(65 + i % 26);

/* 属性の値を書き換える (局所名で見て、無ければ足す) */
function put(e: Element, ns: string, qname: string, value: string) {
  const local = qname.slice(qname.indexOf(':') + 1);
  const a = Array.from(e.attributes).find(x => x.name === qname || x.localName === local);
  if (a) a.value = value; else e.setAttributeNS(ns, qname, value);
}

/* グラフの部品 (Object N/content.xml) を作り直した XML にする。直さないときは null */
export function radarXml(xml: string): string | null {
  const doc = parseXml(xml, 'content.xml');
  const root = doc.documentElement;
  const chart = odfDescendants(root, 'chart').find(e => odfAttr(e, 'class') !== null);   // office:chart は class を持たない
  if (!chart || !/^chart:(?:filled-)?radar$/.test(odfAttr(chart, 'class') || '')) return null;
  // 向きを逆にする指定 (chart:reverse-direction) があれば、時計回りのままでよい
  if (odfDescendants(root, 'chart-properties').some(p => odfAttr(p, 'reverse-direction') === 'true')) return null;
  // 元のシートの番地は、控えの表の desc で対応が分かるものだけ直す (分からないと項目名や値を取り違える)
  const norm = (s: string) => s.replace(/[$']/g, '').trim();
  const known = new Set(odfDescendants(root, 'desc').map(d => norm(d.textContent || '')));
  const all: Element[] = [];
  const walk = (e: Element) => { for (let c = e.firstElementChild; c; c = c.nextElementSibling) { all.push(c); walk(c); } };
  walk(chart);
  for (const e of all) {
    for (const a of Array.from(e.attributes)) {
      if (!/:(?:values-cell-range-address|label-cell-address)$|^table:cell-range-address$/.test(a.name) || odfLocalName(e) === 'plot-area') continue;
      if (!/^\.|^local-table\./i.test(norm(a.value)) && !known.has(norm(a.value))) return null;
    }
  }
  const model = readOdfChart(doc, null);
  const n = model?.categories.length ?? 0;
  const plot = odfDescendants(chart, 'plot-area')[0];
  const series = odfDescendants(plot, 'series');
  if (!model || !plot || n < 3 || !series.length || series.length !== model.series.length || model.series.some(s => s.values.length > n)) return null;
  const order = [0, ...Array.from({ length: n - 1 }, (_, i) => n - 1 - i)];

  const el = (ns: string, name: string) => doc.createElementNS(ns, name);
  const cell = (v: string | number | null) => {
    const c = el(TABLE, 'table:table-cell');
    if (v === null || Number.isNaN(v)) return c;
    c.setAttributeNS(OFFICE, 'office:value-type', typeof v === 'number' ? 'float' : 'string');
    if (typeof v === 'number') c.setAttributeNS(OFFICE, 'office:value', String(v));
    const p = el(TEXT, 'text:p');
    p.textContent = String(v);
    c.appendChild(p);
    return c;
  };
  const row = (vs: (string | number | null)[]) => { const r = el(TABLE, 'table:table-row'); for (const v of vs) r.appendChild(cell(v)); return r; };
  const table = el(TABLE, 'table:table');
  table.setAttributeNS(TABLE, 'table:name', 'local-table');
  table.appendChild(row(['', ...model.series.map(s => s.name)]));
  for (const i of order) table.appendChild(row([model.categories[i] ?? '', ...model.series.map(s => s.values[i] ?? null)]));
  for (const t of odfDescendants(chart, 'table')) t.parentNode?.removeChild(t);
  chart.appendChild(table);

  const range = (c: number) => `local-table.$${col(c)}$2:.$${col(c)}$${n + 1}`;
  for (const cat of odfDescendants(plot, 'categories')) put(cat, TABLE, 'table:cell-range-address', range(0));
  series.forEach((s, k) => {
    put(s, CHART, 'chart:values-cell-range-address', range(k + 1));
    if (odfAttr(s, 'label-cell-address') !== null) put(s, CHART, 'chart:label-cell-address', `local-table.$${col(k + 1)}$1`);
    // 点ごとの書式も同じ順に並べ替える
    const points = odfDescendants(s, 'data-point');
    if (!points.some(p => odfAttr(p, 'style-name') !== null)) return;
    const each: Element[] = [];
    for (const p of points) {
      const rep = Math.min(n, Math.max(1, Number(odfAttr(p, 'repeated')) || 1));
      for (let i = 0; i < rep && each.length < n; i++) { const q = p.cloneNode(false) as Element; for (const a of Array.from(q.attributes)) if (a.localName.endsWith('repeated')) q.removeAttributeNode(a); each.push(q); }
      s.removeChild(p);
    }
    while (each.length < n) each.push(el(CHART, 'chart:data-point'));
    for (const i of order) s.appendChild(each[i]!);
  });
  return new XMLSerializer().serializeToString(doc);
}

/* 【追加 0.14581】ドーナツの輪の順。ODF の既定は最初の系列が内側 (19.15.1 chart:ring)、表示用ライブラリは最初の系列を外側に描くので、
 * 項目の軸の chart:reverse-direction が true でない図は、系列の並びを逆にして渡す。直さないときは null */
export const looksRing = (xml: string) => /:class\s*=\s*["']chart:ring["']/.test(xml);
export function ringXml(xml: string): string | null {
  const doc = parseXml(xml, 'content.xml');
  const root = doc.documentElement;
  const plot = odfDescendants(root, 'plot-area')[0];
  const series = odfDescendants(plot, 'series');
  if (series.length < 2) return null;
  const props = new Map(odfDescendants(root, 'style').map(s => [odfAttr(s, 'name') || '', odfDescendants(s, 'chart-properties')[0]]));
  if (odfDescendants(root, 'axis').some(a => odfAttr(a, 'dimension') === 'x' && odfAttr(props.get(odfAttr(a, 'style-name') || ''), 'reverse-direction') === 'true')) return null;
  const parent = series[0]!.parentNode!, after = series[series.length - 1]!.nextSibling;
  for (const s of [...series].reverse()) parent.insertBefore(s, after);
  return new XMLSerializer().serializeToString(doc);
}
