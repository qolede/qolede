// @vitest-environment happy-dom
// 0.18001 Word の簡易表示: 前の文字の見た目の控えが次の文字へ写り、文字の様式や直接の指定が出なかった (ECMA-376 17.7)
import { describe, expect, it } from 'vitest';
import { buildZip } from '../fixtures/zip-make.mjs';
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
    { name: 'word/document.xml', data: B('<document xmlns="' + W + '"><body>' + body + '<sectPr>' + (extra.header ? '<headerReference xmlns:r="' + REL + '" r:id="rheader" r:type="default" id="rheader" type="default"/>' : '') + '<pgSz w="11906" h="16838"/></sectPr></body></document>') },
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

describe('同じ段落の後ろの文字に、文字の様式と直接の指定が効く (17.3.2.29・17.7.2)', () => {
  const styles = `<styles xmlns="${W}"><style type="character" styleId="C"><name val="C"/><rPr><b/><i/><u val="single"/><strike/><caps/><color val="FF0000"/><sz val="40"/><highlight val="yellow"/><spacing val="40"/></rPr></style><style type="character" styleId="S"><name val="S"/><rPr><vertAlign val="superscript"/></rPr></style></styles>`;
  const numbering = `<numbering xmlns="${W}"><abstractNum abstractNumId="0"><lvl ilvl="0"><start val="1"/><numFmt val="decimal"/><lvlText val="%1."/></lvl></abstractNum><num numId="1"><abstractNumId val="0"/></num></numbering>`;
  const run = (t: string, rPr = '') => `<r>${rPr ? '<rPr>' + rPr + '</rPr>' : ''}<t>${t}</t></r>`;
  const css = (host: HTMLElement, t: string) => ([...host.querySelectorAll('span')].find(s => s.textContent === t)!.getAttribute('style') || '').replace(/:\s+/g, ':');
  it('様式なしの文字の後でも効く', async () => {
    const body = '<p>' + run('普通') + run('様式', '<rStyle val="C"/>') + run('上付き', '<rStyle val="S"/>') + run('直接', '<b/><color val="0000FF"/>') + '</p>';
    const { host } = await render(docx(body, { styles }));
    const c = css(host, '様式');
    for (const s of ['font-weight:bold', 'font-style:italic', 'underline', 'line-through', 'text-transform:uppercase', 'font-size:20pt', 'background-color', 'letter-spacing:2pt']) expect(c).toContain(s);
    expect(c).toMatch(/color:(#ff0000|rgb\(255, 0, 0\))/i);
    expect(css(host, '上付き')).toContain('vertical-align:super');
    expect(css(host, '直接')).toContain('font-weight:bold');
    expect(css(host, '直接')).not.toContain('font-style:italic');
    expect(css(host, '普通')).not.toContain('font-weight:bold');
  });
  it('段落記号の文字の様式は番号の字に効く (17.3.1.29)', async () => {
    const body = '<p><pPr><numPr><ilvl val="0"/><numId val="1"/></numPr><rPr><rStyle val="C"/></rPr></pPr>' + run('本文') + '</p>';
    const { host } = await render(docx(body, { styles, numbering }));
    expect(host.querySelector('.ofd-num')!.getAttribute('style')!.replace(/:\s+/g, ':')).toContain('font-weight:bold');
    expect(css(host, '本文')).not.toContain('font-weight:bold');
  });
});
