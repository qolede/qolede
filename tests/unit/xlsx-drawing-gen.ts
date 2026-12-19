// 【追加 0.10642】Excel のシートの図の部品 (xl/drawings/drawingN.xml) を乱数で作る (wasm-kernels-10642 と Chromium での突き合わせ tests/unit/zz の道具が使う)。
// 図そのものは dml-draw-gen.ts の drawGen (中の x:embed のため x の接頭辞を宣言する)。browser = true ならコメント・CDATA・PI と、途中で切った文書 (happy-dom は読み方が違う) も入れる
import { drawGen, DRAW_NS } from './dml-draw-gen';

const XDR = 'http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing';
export function drawingGen(seed: number, names: string[], browser = false): string {
  let s = (seed * 2246822519 + 10642) >>> 0;
  const r = () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296; };
  const ri = (n: number) => Math.floor(r() * n);
  const pick = <T>(a: T[]): T => a[ri(a.length)];
  const num = () => pick(['0', '3', '12', '9525', '-95250', '', ' 7 ', 'x', '1e3', '-0', '0x10', '2.5', '190500', 'Infinity', '\t4\n']);
  const el = (n: string, v: string) => r() < 0.9 ? '<xdr:' + n + '>' + (browser && r() < 0.05 ? '<![CDATA[' + v + ']]>' : v) + '</xdr:' + n + '>' : '';
  const at = (n: string) => r() < 0.95 ? '<xdr:' + n + '>' + el('col', num()) + el('colOff', num()) + el('row', num()) + el('rowOff', num()) + '</xdr:' + n + '>' : '';
  const node = () => drawGen(ri(1e6), names).replace(/^<root[^>]*>/, '').slice(0, -'</root>'.length);
  let body = '';
  const n = ri(6);
  for (let i = 0; i < n; i++) {
    const kind = pick(['twoCellAnchor', 'twoCellAnchor', 'oneCellAnchor', 'absoluteAnchor', 'other']);
    let a = '';
    if (kind !== 'absoluteAnchor' || r() < 0.3) a += at('from');
    if (kind === 'twoCellAnchor' || r() < 0.2) a += at('to');
    if (kind !== 'twoCellAnchor' || r() < 0.2) a += r() < 0.9 ? '<xdr:ext cx="' + num() + '" cy="' + num() + '"/>' : '';
    if (kind === 'absoluteAnchor' || r() < 0.1) a += '<xdr:pos x="' + num() + '" y="' + num() + '"' + (browser && r() < 0.2 ? ' y="1"' : '') + '/>';
    if (r() < 0.9) a += node();
    if (r() < 0.2) a += node();   // 2 つ目は使わない
    if (r() < 0.7) a += '<xdr:clientData/>';
    if (browser && r() < 0.1) a = '<!-- c -->' + a + '<?pi x?>';
    if (r() < 0.1) a = 'text ' + a;
    body += '<xdr:' + kind + (r() < 0.3 ? ' editAs="oneCell"' : '') + '>' + a + '</xdr:' + kind + '>';
  }
  let xml = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<xdr:wsDr xmlns:xdr="' + XDR + '"' + DRAW_NS + ' xmlns:x="urn:x">' + body + '</xdr:wsDr>';
  if (browser && r() < 0.08) xml = xml.slice(0, ri(xml.length));   // 途中で切った文書 (根から壊れていれば知らせ)
  return xml;
}
