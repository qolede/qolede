// @vitest-environment happy-dom
// 0.18101 Word の簡易表示: 番号の形式・ページの罫線・上下中央のページ・描けない拡張の代わりの中身 (ECMA-376)
import { describe, expect, it } from 'vitest';
import { buildZip } from '../fixtures/zip-make.mjs';
import { fmtListNum } from '../../src/office-core/ooxml/docx';
import { OfficeCore } from '../../src/office-core/index';

// happy-dom は getElementsByTagNameNS('*', 名前) を返さず、接頭辞の付いた属性の localName が「w:val」になる。
// 文書は既定の名前空間 (接頭辞なし) で書き、'*' は localName で探す代わりを入れる
const sample = new DOMParser().parseFromString('<a><b/></a>', 'application/xml');
for (const proto of [Object.getPrototypeOf(sample), Object.getPrototypeOf(sample.documentElement), Document.prototype, Element.prototype] as any[]) {
  const orig = proto.getElementsByTagNameNS;
  proto.getElementsByTagNameNS = function (ns: string, name: string) {
    if (ns !== '*') return orig.call(this, ns, name);
    const out: Element[] = [];
    const walk = (n: Element) => { for (let c = n.firstElementChild; c; c = c.nextElementSibling) { if (c.localName === name) out.push(c); walk(c); } };
    walk(this.documentElement ? this.documentElement.parentNode : this);
    return out;
  };
}
const W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
const B = (s: string) => Buffer.from(s, 'utf8');
const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
function docx(body: string, extra: { numbering?: string; settings?: string; styles?: string; header?: string } = {}) {
  const rels = ['<Relationship Id="rId1" Type="' + REL + '/officeDocument" Target="word/document.xml"/>'];
  const drels: string[] = [];
  const files = [
    { name: '[Content_Types].xml', data: B('<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>') },
    { name: '_rels/.rels', data: B('<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' + rels.join('') + '</Relationships>') },
    { name: 'word/document.xml', data: B('<document xmlns="' + W + '"><body>' + body + '<sectPr>' + (extra.header ? '<headerReference xmlns:r="' + REL + '" r:id="rheader" r:type="default" id="rheader" type="default"/>' : '') + '<pgSz w="11906" h="16838"/>' + ((extra as any).sect || '') + '</sectPr></body></document>') },
  ];
  for (const [k, type] of [['numbering', 'numbering'], ['settings', 'settings'], ['styles', 'styles'], ['header', 'header']] as const) {
    const x = extra[k];
    if (!x) continue;
    drels.push('<Relationship Id="r' + k + '" Type="' + REL + '/' + type + '" Target="' + k + '.xml"/>');
    files.push({ name: 'word/' + k + '.xml', data: B(x) });
  }
  files.push({ name: 'word/_rels/document.xml.rels', data: B('<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' + drels.join('') + '</Relationships>') });
  const z = buildZip(files);
  return z.buffer.slice(z.byteOffset, z.byteOffset + z.byteLength) as ArrayBuffer;
}
async function render(buf: ArrayBuffer) {
  const doc: any = await OfficeCore.open(new File([buf], 'a.docx'), buf);
  const host = document.createElement('div');
  document.body.appendChild(host);
  await doc.render(host, { lrpb: false });
  return { host, doc };
}
const p = (t: string, pPr = '', rPr = '') => '<p>' + (pPr ? '<pPr>' + pPr + '</pPr>' : '') + '<r>' + (rPr ? '<rPr>' + rPr + '</rPr>' : '') + '<t>' + t + '</t></r></p>';

describe('番号の形式 (17.18.59)', () => {
  it('数字のまま出していた形式', () => {
    expect(fmtListNum(3, 'numberInDash')).toBe('- 3 -');
    expect(fmtListNum(255, 'hex')).toBe('FF');
    expect(fmtListNum(2, 'chicago')).toBe('†');
    expect(fmtListNum(5, 'chicago')).toBe('**');
    expect(fmtListNum(1, 'ideographEnclosedCircle')).toBe('㊀');
    expect(fmtListNum(2, 'ganada')).toBe('나');
  });
});
describe('節の指定 (17.6.10・17.6.23) と代わりの中身 (Part 3)', () => {
  const sect = (s: string) => ({ sect: s } as any);
  it('上下中央と下寄せ', async () => {
    const c = await render(docx(p('表紙'), sect('<vAlign val="center"/>')));
    const b = c.host.querySelector<HTMLElement>('.ofd-body')!;
    expect([b.style.marginTop, b.style.marginBottom]).toEqual(['auto', 'auto']);
    const d = await render(docx(p('下'), sect('<vAlign val="bottom"/>')));
    const e = d.host.querySelector<HTMLElement>('.ofd-body')!;
    expect([e.style.marginTop, e.style.marginBottom]).toEqual(['auto', '']);
  });
  it('ページの罫線は用紙の端から', async () => {
    const side = (n: string) => `<${n} val="single" sz="8" space="24" color="FF0000"/>`;
    const { host } = await render(docx(p('罫線'), sect('<pgBorders offsetFrom="page">' + side('top') + side('left') + side('bottom') + side('right') + '</pgBorders>')));
    const s = host.querySelector<HTMLElement>('.ofd-pgb')!.style;
    expect([s.top, s.left, s.bottom, s.right]).toEqual(['32px', '32px', '32px', '32px']);
    expect(s.getPropertyValue('border-top')).toContain('solid');
  });
  it('指定が無ければ何も足さない', async () => {
    const { host } = await render(docx(p('普通')));
    expect(host.querySelector('.ofd-pgb')).toBeNull();
    expect(host.querySelector<HTMLElement>('.ofd-body')!.style.marginTop).toBe('');
  });
  it('新しいグラフ (cx) の Choice は使わず Fallback を出す', async () => {
    const ac = (req: string) => `<p><r><AlternateContent><Choice Requires="${req}"><drawing/></Choice><Fallback><t>代わり${req}</t></Fallback></AlternateContent></r></p>`;
    const { host } = await render(docx(ac('cx1') + ac('wps')));
    expect(host.textContent).toContain('代わりcx1');
    expect(host.textContent).not.toContain('代わりwps');
  });
});
