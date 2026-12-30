// @vitest-environment happy-dom
// 0.13901 Word の簡易表示を ECMA-376 に合わせた直し (切り替えの性質・段区切り・ページ番号の形式・単位付きの長さ)
import { describe, expect, it } from 'vitest';
import { buildZip } from '../fixtures/zip-make.mjs';
import { OfficeCore } from '../../src/office-core/index';
import { readRPr, readSectPr } from '../../src/office-core/ooxml/docx';
import { fieldNumFmt } from '../../src/office-core/common/page-flow';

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

describe('切り替えの性質 (17.7.3)', () => {
  const st = (id: string, type: string, rPr: string, extra = '') => `<style type="${type}" styleId="${id}"${extra}><name val="${id}"/><rPr>${rPr}</rPr></style>`;
  const styles = `<styles xmlns="${W}">${st('H', 'paragraph', '<b/><i/>')}${st('C', 'character', '<b/><i val="0"/>')}</styles>`;
  const run = (t: string, rPr: string) => `<r><rPr>${rPr}</rPr><t>${t}</t></r>`;
  it('段落と文字のスタイルが両方太字なら太字でない。偽は変えない。直接の書式は勝つ', async () => {
    const body = '<p><pPr><pStyle val="H"/></pPr>' + run('両方', '<rStyle val="C"/>') + run('直接', '<rStyle val="C"/><b/>') + run('段落だけ', '') + '</p>';
    const { host } = await render(docx(body, { styles }));
    const css = (t: string) => ([...host.querySelectorAll('span')].find(s => s.textContent!.includes(t))!.getAttribute('style') || '').replace(/:\s+/g, ':');
    expect(css('両方')).not.toContain('font-weight:bold');
    expect(css('両方')).toContain('font-style:italic');
    expect(css('直接')).toContain('font-weight:bold');
    expect(css('段落だけ')).toContain('font-weight:bold');
  });
});
describe('ページ番号の形式 (17.16.4.3・17.6.12)', () => {
  it('\\* の指定を形式の名前にする', () => {
    expect(fieldNumFmt(' PAGE \\* roman ')).toBe('lowerRoman');
    expect(fieldNumFmt('PAGE \\* ROMAN \\* MERGEFORMAT')).toBe('upperRoman');
    expect(fieldNumFmt('PAGE \\* Arabic')).toBe('decimal');
    expect(fieldNumFmt('PAGE \\* MERGEFORMAT')).toBeUndefined();
  });
});
describe('単位の付いた長さ (22.9.2.15。Strict 形式の Word が書く)', () => {
  const el = (x: string) => new DOMParser().parseFromString(x, 'application/xml').documentElement;
  it('用紙と余白', () => {
    const s = readSectPr(el(`<sectPr xmlns="${W}"><pgSz w="595.30pt" h="841.90pt"/><pgMar top="2cm" left="1in" right="72pt"/><pgNumType fmt="lowerRoman"/></sectPr>`));
    expect(Math.round(s.pgW)).toBe(11906);
    expect(Math.round(s.pgH)).toBe(16838);
    expect(Math.round(s.mT)).toBe(1134);
    expect(s.mL).toBe(1440);
    expect(s.mR).toBe(1440);
    expect(s.pgFmt).toBe('lowerRoman');
  });
  it('文字の大きさと倍率', () => {
    const R = readRPr(el(`<rPr xmlns="${W}"><sz val="10.5pt"/><w val="80%"/></rPr>`), {});
    expect(R.sz).toBe(21);
    expect(R.w).toBe(80);
  });
});
describe('脚注・文末脚注の番号の形式 (17.11)', () => {
  it('settings と節の指定の numFmt・numStart', async () => {
    const settings = `<settings xmlns="${W}"><footnotePr><numFmt val="upperLetter"/><numStart val="3"/></footnotePr></settings>`;
    const body = '<p><r><t>本文</t></r><r><footnoteReference id="1"/></r><r><endnoteReference id="1"/></r></p>';
    const { host } = await render(docx(body, { settings }));
    expect([...host.querySelectorAll('.ofd-noteref')].map(s => s.textContent)).toEqual(['C', 'i']);
  });
});
describe('代わりの中身・簡単なフィールド (0.13911)', () => {
  it('読めない拡張の絵文字は Fallback の文字を出し、fldSimple の \\* を当てる', async () => {
    const body = '<p><r><mc:AlternateContent xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006" xmlns:w16se="http://schemas.microsoft.com/office/word/2015/wordml/symex">'
      + '<mc:Choice Requires="w16se"><w16se:symEx w16se:char="1F60A"/></mc:Choice><mc:Fallback><t>😊</t></mc:Fallback></mc:AlternateContent></r></p>'
      ;
    const header = `<hdr xmlns="${W}"><p><fldSimple instr=" PAGE \\* ROMAN "><r><t>1</t></r></fldSimple></p></hdr>`;
    const { host } = await render(docx(body, { header }));
    const text = [...host.querySelectorAll('p')].map(p => p.textContent);
    expect(text).toContain('😊');
    expect(text).toContain('I');
  });
});
