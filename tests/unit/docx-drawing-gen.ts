// 【追加 0.11034】Word の図 (w:drawing) を乱数で作り、0.11033 の TypeScript (tests/unit/ref/docx-drawing-ts.ts) と今の drawing を、
// 描く側 (Dml・placeFloat) を記録に差し替えて比べる (wasm-kernels-11034 と Chromium での突き合わせの道具が使う)
import { DocxDoc } from '../../src/office-core/ooxml/docx';
import '../../src/office-core/common/page-flow';
import { Dml } from '../../src/office-core/dml/render';
import { refDrawing } from './ref/docx-drawing-ts';
import { W_NS } from './docx-props-gen';
const R_NS = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const WP = 'http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing';
const A = 'http://schemas.openxmlformats.org/drawingml/2006/main';
export function drawingGen(seed: number): string {
  let s = (seed * 2654435761 + 11034) >>> 0;
  const r = () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296; };
  const ri = (n: number) => Math.floor(r() * n);
  const pick = <T>(a: T[]): T => a[ri(a.length)];
  const opt = (p: number, f: () => string) => r() < p ? f() : '';
  const node = () => pick([
    '<c:chart xmlns:c="urn:c" r:id="' + pick(['rId1', 'rId2', '']) + '"/>',
    '<c:chart xmlns:c="urn:c" id="rId9"/>',
    '<dgm:relIds xmlns:dgm="urn:dgm" r:dm="' + pick(['rId3', 'rId4']) + '" r:lo="rId5" id="x"/>',
    '<dgm:relIds xmlns:dgm="urn:dgm"/>',
    '<wps:wsp xmlns:wps="urn:wps"><wps:spPr/></wps:wsp>', '<pic:pic xmlns:pic="urn:pic"/>', '<x/>',
  ]);
  const gd = () => '<a:graphic><a:graphicData' + opt(0.7, () => ' uri="u"') + '>' + opt(0.9, () => node() + opt(0.2, node)) + '</a:graphicData></a:graphic>';
  const ext = () => opt(0.9, () => '<wp:extent cx="' + pick(['914400', '9525', 'x', '-300000', '0']) + '" cy="' + pick(['457200', '19050', '']) + '"/>');
  const anchor = () => '<wp:anchor' + opt(0.5, () => ' behindDoc="' + pick(['1', 'true', '0']) + '"') + opt(0.3, () => ' simplePos="1"') + opt(0.4, () => ' distL="9525" distT="19050"') + '>'
    + opt(0.4, () => '<wp:simplePos x="9525" y="19050"/>') + opt(0.8, () => '<wp:positionH relativeFrom="' + pick(['page', 'margin', 'column', '']) + '">' + opt(0.6, () => '<wp:posOffset>' + pick(['9525', ' 19050 ', 'x', '']) + '</wp:posOffset>') + opt(0.4, () => '<wp:align>' + pick(['center', 'right', ' left ', '']) + '</wp:align>') + '</wp:positionH>')
    + opt(0.8, () => '<wp:positionV relativeFrom="' + pick(['page', 'paragraph', 'topMargin']) + '">' + opt(0.6, () => '<wp:posOffset>-9525</wp:posOffset>') + opt(0.4, () => '<wp:align>bottom</wp:align>') + '</wp:positionV>')
    + ext() + opt(0.6, () => '<wp:' + pick(['wrapSquare', 'wrapNone', 'wrapTopAndBottom', 'wrapTight', 'wrapThrough']) + '/>') + opt(0.9, gd) + '</wp:anchor>';
  const inline = () => '<wp:inline>' + ext() + opt(0.9, gd) + '</wp:inline>';
  const drawing = () => '<w:drawing>' + pick([inline, anchor, inline, anchor, () => inline() + anchor(), () => anchor() + inline(), () => '<wp:x/>', () => ''])() + '</w:drawing>';
  return '<w:root xmlns:w="' + W_NS + '" xmlns:r="' + R_NS + '" xmlns:wp="' + WP + '" xmlns:a="' + A + '">' + Array.from({ length: 1 + ri(4) }, drawing).join('') + '</w:root>';
}
async function events(doc: Document, now: boolean, seed: number): Promise<string> {
  const all = Array.from(doc.getElementsByTagName('*'));
  const ev: unknown[] = [];
  const self: any = Object.create(DocxDoc.prototype);
  self.dctx = () => ({ tag: 'dctx' });
  self.placeFloat = (spec: unknown, shape: HTMLElement, w: number, hh: number) => { ev.push(['float', spec, shape.outerHTML, w, hh]); };
  const D: any = Dml;
  const keep = { chartBox: D.chartBox, diagramBox: D.diagramBox, render: D.render };
  const mk = (tag: string) => (...a: any[]) => { ev.push([tag, ...a.map(x => x instanceof Element ? 'E' + all.indexOf(x) : x)]); const e = document.createElement('i'); return seed % 5 === 0 && tag === 'render' ? null : e; };
  D.chartBox = mk('chart'); D.diagramBox = mk('diagram'); D.render = mk('render');
  try {
    const pb = { add(n: Element) { ev.push(['add', (n as HTMLElement).outerHTML]); } };
    for (const dr of Array.from(doc.documentElement.children)) {
      if (dr.localName !== 'drawing') continue;
      if (now) await self.drawing(dr, pb, {});
      else await refDrawing(self, dr, pb, {});
    }
  } finally { Object.assign(D, keep); }
  return JSON.stringify(ev);
}
export async function compareDrawings(i: number, parseDoc: (t: string) => Document): Promise<string | null> {
  const xml = drawingGen(i);
  const a = await events(parseDoc(xml), false, i), b = await events(parseDoc(xml), true, i);
  return a === b ? null : 'i=' + i + '\n' + a + '\n≠\n' + b + '\n' + xml;
}
