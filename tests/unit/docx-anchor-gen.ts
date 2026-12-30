// 【追加 0.10832】Word の図の置き方 (wp:inline・wp:anchor) を乱数で作り、0.10831 の TypeScript (tests/unit/ref/docx-anchor-ts.ts) と anchor_json を比べる
// (wasm-kernels-10832 と Chromium での突き合わせの道具が使う)。browser = true なら CDATA も入れる
import { readAnchor } from '../../src/office-core/ooxml/docx';
import { refAnchor } from './ref/docx-anchor-ts';
import { canonProps } from './wasm-kernels-10781-help';
const WP = 'http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing';
export function anchorGen(seed: number, browser = false): string {
  let s = (seed * 2654435761 + 10832) >>> 0;
  const r = () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296; };
  const ri = (n: number) => Math.floor(r() * n);
  const pick = <T>(a: T[]): T => a[ri(a.length)];
  const num = () => pick(['0', '-0', '952500', '-12700', '1.5', 'x', '', ' 7 ', '1e6', 'Infinity', '0x10', '9525', '19050']);
  const esc = (v: string) => v.replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;');
  const at = (pairs: [string, () => string][], p = 0.6) => pairs.filter(() => r() < p).map(([k, f]) => ' ' + k + '="' + esc(f()) + '"').join('');
  const txt = (vals: string[]) => pick(vals) + (browser && r() < 0.2 ? '<![CDATA[ 5 ]]>' : '') + (r() < 0.1 ? '<!--c-->' : '');
  const pos = (n: string) => '<wp:' + n + at([['relativeFrom', () => pick(['page', 'margin', 'column', 'paragraph', ''])]]) + '>'
    + (r() < 0.6 ? '<wp:posOffset>' + txt(['12700', ' 952500 ', '', 'x', '-0', '1e3']) + '</wp:posOffset>' : '')
    + (r() < 0.4 ? '<wp:align>' + txt(['center', ' right ', '', '\t', 'left\n', '　']) + '</wp:align>' : '') + '</wp:' + n + '>';
  const kids: (() => string)[] = [
    () => '<wp:extent' + at([['cx', num], ['cy', num]], 0.8) + '/>', () => '<wp:simplePos' + at([['x', num], ['y', num]]) + '/>',
    () => pos('positionH'), () => pos('positionV'), () => '<wp:' + pick(['wrapNone', 'wrapSquare', 'wrapTight', 'wrapTopAndBottom', 'wrapThrough', 'wrap']) + '/>', () => '<wp:docPr id="1"/>',
  ];
  const one = () => {
    const anc = r() < 0.7;
    const a = anc ? at([['simplePos', () => pick(['1', '0', 'true'])], ['behindDoc', () => pick(['1', '0', 'true', 'false', ''])], ['distL', num], ['distR', num], ['distT', num], ['distB', num]]) : at([['distT', num]]);
    return '<wp:' + (anc ? 'anchor' : 'inline') + a + '>' + Array.from({ length: ri(7) }, () => pick(kids)()).join('') + '</wp:' + (anc ? 'anchor' : 'inline') + '>';
  };
  return '<w:root xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:wp="' + WP + '">' + Array.from({ length: 1 + ri(4) }, one).join('') + '</w:root>';
}
export function compareAnchors(i: number, parseDoc: (t: string) => Document, browser = false): string | null {
  const xml = anchorGen(i, browser);
  const doc = parseDoc(xml);
  const out: string[] = [];
  for (const e of Array.from(doc.documentElement.children)) {
    const a = canonProps(refAnchor(e)), b = canonProps(readAnchor(e));
    if (a !== b) out.push(a + ' ≠ ' + b);
  }
  return out.length ? 'i=' + i + '\n' + out.slice(0, 3).join('\n') + '\n' + xml : null;
}
