// 【追加 0.10881】Word の VML の図形 (w:pict・w:object) を乱数で作り、0.10832 の TypeScript (tests/unit/ref/docx-vml-ts.ts) と、
// 0.10881 の vml_json から作る要素を比べる (wasm-kernels-10881 と Chromium での突き合わせの道具が使う)
import { DocxDoc } from '../../src/office-core/ooxml/docx';
import '../../src/office-core/common/page-flow';
import { RefVml } from './ref/docx-vml-ts';
const NS = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:v="urn:schemas-microsoft-com:vml" xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:w10="urn:schemas-microsoft-com:office:word" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';
export function vmlGen(seed: number, browser = false): string {
  let s = (seed * 2654435761 + 10881) >>> 0;
  const r = () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296; };
  const ri = (n: number) => Math.floor(r() * n);
  const pick = <T>(a: T[]): T => a[ri(a.length)];
  const esc = (v: string) => v.replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;');
  const len = () => pick(['10pt', '1in', '2.5cm', '30mm', '12px', '2em', '1pc', '15', ' 7.5 PT', '-3pt', '.5in', '1.2.3pt', 'x', '', '0', '-0pt', '1e3pt', '100 ', '5Pt', '3 ex', '99999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999pt']);
  const color = () => pick(['#f00', '#00FF00', '#ABCDEF', 'red', 'Black', 'windowText', 'windowtext', 'navy [3]', 'teal\tx', '#12', 'zz', '', '#ff000080', 'blacK', ' white', 'fuchsia']);
  const style = () => Array.from({ length: ri(9) }, () => {
    const k = pick(['width', 'height', 'left', 'top', 'margin-left', 'margin-top', 'position', 'rotation', 'z-index', 'mso-position-horizontal', 'mso-position-vertical', 'mso-position-horizontal-relative', 'mso-position-vertical-relative', ' WIDTH ', 'Position', 'x']);
    const v = /position$/i.test(k.trim()) ? pick(['absolute', 'relative', '', 'absolute ']) : /relative$/.test(k) ? pick(['page', 'margin', 'text', 'char', 'line', 'left-margin-area', 'bottom-margin-area', '', 'x'])
      : /horizontal$|vertical$/.test(k) ? pick(['center', 'right', 'absolute', '', 'inside']) : k === 'rotation' ? pick(['90', '45.5', '-30', 'x', '', '5fd']) : k === 'z-index' ? pick(['-1', '5', ' -251658240 ', 'x', '']) : len();
    return k + (r() < 0.95 ? ':' : '') + v;
  }).join(pick([';', '; ', ';;']));
  const at = (pairs: [string, () => string][], p = 0.5) => pairs.filter(() => r() < p).map(([k, f]) => ' ' + k + '="' + esc(f()) + '"').join('');
  const common = (): [string, () => string][] => [['style', style], ['fillcolor', color], ['strokecolor', color], ['filled', () => pick(['f', 'false', 'FALSE', 't', 'true', ''])], ['stroked', () => pick(['f', 'False', 't', ''])],
    ['strokeweight', () => pick(['1pt', '2', '0.5pt', '', 'x', '3mm'])], ['type', () => pick(['#_x0000_t202', '#_x0000_t75', '', '#t2020'])], ['path', () => pick(['m0,0l10,10e', ''])], ['arcsize', () => pick(['10923f', '0.3', '', 'x', '50%'])]];
  const inner = (): string => {
    const out: string[] = [];
    for (let i = ri(4); i > 0; i--) {
      switch (ri(7)) {
        case 0: out.push('<v:fill' + at([['color', color], ['opacity', () => pick(['.5', '32768f', '0', '', 'x', '50%'])]]) + '/>'); break;
        case 1: out.push('<v:stroke' + at([['color', color]]) + '/>'); break;
        case 2: out.push('<v:imagedata' + at([['r:id', () => pick(['rId1', 'rId2', 'rId3', '', 'rId9'])], ['o:relid', () => pick(['rId1', 'rId3'])]]) + '/>'); break;
        case 3: out.push('<v:textbox' + at([['inset', () => pick(['1pt,2pt,3pt,4pt', '0,0,0,0', '5mm', ',,,', 'x,1pt', '1.2.3pt,4pt'])], ['style', () => pick(['layout-flow:vertical', 'layout-flow: vertical-ideographic', 'mso-fit:t', ''])]]) + '>' + (r() < 0.8 ? '<w:txbxContent><w:p/></w:txbxContent>' : '') + '</v:textbox>'); break;
        case 4: out.push('<w10:wrap' + at([['type', () => pick(['square', 'topAndBottom', 'tight', 'through', 'none', ''])]], 0.8) + '/>'); break;
        default: out.push('<o:lock/>');
      }
    }
    return out.join('');
  };
  const shape = (depth: number): string => {
    const ln = pick(['shape', 'rect', 'roundrect', 'oval', 'line', 'image', 'polyline', 'arc', 'group', 'group', 'shapetype']);
    if (ln === 'group' && depth < 3) {
      return '<v:group' + at([['style', style], ['coordsize', () => pick(['1000,1000', '21600,21600', '0,0', 'x,5', '100', '', ' 50 , 50 '])], ['coordorigin', () => pick(['0,0', '-100,50', '10', '', 'x'])]], 0.7) + '>'
        + Array.from({ length: ri(4) }, () => shape(depth + 1)).join('') + inner() + '</v:group>';
    }
    const ex: [string, () => string][] = ln === 'line' ? [['from', () => pick(['0,0', '10pt,20pt', '1in', '', '5,x', ' 3pt , 4pt'])], ['to', () => pick(['100,50', '72pt,0', '', '1cm,1cm'])]] : [];
    return '<v:' + (ln === 'group' ? 'rect' : ln) + at([...common(), ...ex]) + '>' + inner() + '</v:' + (ln === 'group' ? 'rect' : ln) + '>';
  };
  const pict = () => '<w:' + pick(['pict', 'pict', 'object']) + '>' + Array.from({ length: 1 + ri(3) }, () => shape(0)).join('') + (r() < 0.2 ? '<w:control/>' : '') + '</w:' + 'X>';
  const body = Array.from({ length: 1 + ri(3) }, () => { const p = pict(); const tag = p.slice(3, p.indexOf('>')); return p.replace('</w:X>', '</w:' + tag + '>'); }).join('');
  void browser;
  return '<w:root ' + NS + '>' + body + '</w:root>';
}
const media = { get: async (t: string) => t === 'media/a.png' ? { url: 'blob:a', kind: 'png' } : { kind: 'emf' } };
const rels = new Map<string, any>([['rId1', { target: 'media/a.png' }], ['rId2', { target: 'http://x/', external: true }], ['rId3', { target: 'media/b.emf' }]]);
const canon = (x: unknown) => JSON.stringify(x, (_k, v) => (typeof v === 'number' && !Number.isFinite(v)) || Object.is(v, -0) ? String(Object.is(v, -0) ? '-0' : v) : v);
async function run(self: any, vml: (c: Element, pb: any, ctx: any) => Promise<void>, c: Element) {
  const log: string[] = [];
  self.media = media;
  self.placeFloat = (spec: any, el: HTMLElement, w: number, hh: number) => { log.push('F ' + canon(spec) + ' ' + canon([w, hh]) + ' ' + el.outerHTML); };
  self.renderTxbx = async (t: HTMLElement, content: Element) => { t.appendChild(document.createTextNode('[' + content.childElementCount + ']')); };
  const pb = { add: (el: HTMLElement) => { log.push('A ' + el.outerHTML); } };
  await vml.call(self, c, pb, { rels });
  return log.join('\n');
}
export async function compareVml(i: number, parseDoc: (t: string) => Document): Promise<string | null> {
  const xml = vmlGen(i);
  const doc = parseDoc(xml);
  const out: string[] = [];
  for (const c of Array.from(doc.documentElement.children)) {
    const a = await run({}, RefVml.vml as any, c);
    const d = Object.create(DocxDoc.prototype);
    const b = await run(d, d.vml, c);
    if (a !== b) out.push(a + '\n≠\n' + b);
  }
  return out.length ? 'i=' + i + '\n' + out.slice(0, 2).join('\n') + '\n' + xml : null;
}
