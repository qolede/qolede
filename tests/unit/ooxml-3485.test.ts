// @vitest-environment happy-dom
// 0.3485 Word の簡易表示 (OOXML を OSS と比べた結果_20261212 の E5・E6・I6・I9)
import { describe, expect, it } from 'vitest';
import { buildZip } from '../fixtures/zip-make.mjs';
import { OfficeCore } from '../../src/office-core/index';
import { ommlToMath } from '../../src/office-core/dml/omml';
import { mathString } from '../../src/office-core/odf/math';
import { readRPr } from '../../src/office-core/ooxml/docx';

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
const M = 'http://schemas.openxmlformats.org/officeDocument/2006/math';
const B = (s: string) => Buffer.from(s, 'utf8');
const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
function docx(body: string, extra: { numbering?: string; settings?: string; styles?: string } = {}) {
  const rels = ['<Relationship Id="rId1" Type="' + REL + '/officeDocument" Target="word/document.xml"/>'];
  const drels: string[] = [];
  const files = [
    { name: '[Content_Types].xml', data: B('<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>') },
    { name: '_rels/.rels', data: B('<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' + rels.join('') + '</Relationships>') },
    { name: 'word/document.xml', data: B('<document xmlns="' + W + '"><body>' + body + '<sectPr><pgSz w="11906" h="16838"/></sectPr></body></document>') },
  ];
  for (const [k, type] of [['numbering', 'numbering'], ['settings', 'settings'], ['styles', 'styles']] as const) {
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

describe('E5 法令の番号 (isLgl)', () => {
  it('その段の番号も算用数字', async () => {
    const lvl = (i: number, fmt: string, text: string, lgl = false) => `<lvl ilvl="${i}"><start val="1"/><numFmt val="${fmt}"/>${lgl ? '<isLgl/>' : ''}<lvlText val="${text}"/></lvl>`;
    const numbering = `<numbering xmlns="${W}"><abstractNum abstractNumId="0">${lvl(0, 'upperRoman', '%1.')}${lvl(1, 'upperLetter', '%1.%2', true)}</abstractNum><num numId="1"><abstractNumId val="0"/></num></numbering>`;
    const np = (ilvl: number) => `<numPr><ilvl val="${ilvl}"/><numId val="1"/></numPr>`;
    const { host, doc } = await render(docx(p('一', np(0)) + p('二', np(1)) + p('三', np(1)), { numbering }));
    const text = host.textContent || '';
    expect(text).toContain('I.');
    expect(text).toContain('1.1');
    expect(text).toContain('1.2');
    expect(text).not.toContain('1.A');
    doc.destroy();
  });
});

describe('E6 大型演算子の上下の位置の既定', () => {
  const parse = (x: string) => new DOMParser().parseFromString('<m:oMath xmlns:m="' + M + '">' + x + '</m:oMath>', 'application/xml').documentElement;
  const r = (t: string) => '<m:r><m:t>' + t + '</m:t></m:r>';
  const nary = (chr: string) => parse('<m:nary><m:naryPr>' + (chr ? '<m:chr m:val="' + chr + '"/>' : '') + '</m:naryPr><m:sub>' + r('i') + '</m:sub><m:sup>' + r('n') + '</m:sup><m:e>' + r('x') + '</m:e></m:nary>');
  it('limLoc の無い Σ は上下、∫ は右肩', () => {
    expect(mathString(ommlToMath(nary('∑'), false))).toContain('<munderover>');
    expect(mathString(ommlToMath(nary(''), false))).toContain('<msubsup>');
  });
  it('文書の intLim・naryLim に従う', () => {
    expect(mathString(ommlToMath(nary(''), false, { int: 'undOvr', nary: 'undOvr' }))).toContain('<munderover>');
    expect(mathString(ommlToMath(nary('∑'), false, { int: 'subSup', nary: 'subSup' }))).toContain('<msubsup>');
  });
  it('settings.xml の m:mathPr を読む', async () => {
    const settings = `<settings xmlns="${W}"><mathPr xmlns="${M}"><intLim val="undOvr"/></mathPr></settings>`;
    const mr = (t: string) => '<r><t>' + t + '</t></r>';
    const { host, doc } = await render(docx('<p><oMath xmlns="' + M + '"><nary><naryPr/><sub>' + mr('0') + '</sub><sup>' + mr('1') + '</sup><e>' + mr('x') + '</e></nary></oMath></p>', { settings }));
    expect(host.innerHTML).toContain('munderover');
    doc.destroy();
  });
});

describe('I6 東アジアの組み方', () => {
  const rp = (x: string) => new DOMParser().parseFromString('<rPr xmlns="' + W + '">' + x + '</rPr>', 'application/xml').documentElement;
  it('readRPr', () => {
    const R = readRPr(rp('<rFonts hint="eastAsia"/><fitText val="1440" id="5"/><eastAsianLayout combine="1" combineBrackets="round" vert="true"/>'), {});
    expect([R.hintEa, R.fitW, R.fitId, R.eaCombine, R.eaVert]).toEqual([true, 1440, '5', 'round', true]);
  });
  it('割注・文字の幅を合わせる・縦中横', async () => {
    const body = p('工事名称', '', '<eastAsianLayout combine="1" combineBrackets="round"/>') + p('氏名', '', '<fitText val="1440" id="9"/>') + p('12', '', '<eastAsianLayout vert="1"/>');
    const { host, doc } = await render(docx(body));
    const wari = host.querySelector('.ofd-warichu')!;
    expect(wari.children.length).toBe(2);
    expect(wari.parentElement!.textContent).toBe('(工事名称)');
    const fit = host.querySelector('.ofd-fit') as HTMLElement;
    expect(fit.style.width).toBe('72pt');
    expect(fit.textContent).toBe('氏名');
    expect(Array.from(host.querySelectorAll('span')).some(s => (s as HTMLElement).style.textCombineUpright === 'all')).toBe(true);
    doc.destroy();
  });
});

describe('I9 表', () => {
  const tbl = (rows: string, tblPr = '') => '<tbl><tblPr>' + tblPr + '</tblPr><tblGrid><gridCol w="2000"/><gridCol w="2000"/></tblGrid>' + rows + '</tbl>';
  const tr = (a: string, b: string, trPr = '') => '<tr>' + (trPr ? '<trPr>' + trPr + '</trPr>' : '') + '<tc>' + p(a) + '</tc><tc>' + p(b) + '</tc></tr>';
  it('削除した行は出さない', async () => {
    const { host, doc } = await render(docx(tbl(tr('残す', 'A') + tr('消した', 'B', '<del id="1" author="x"/>'))));
    expect(host.querySelectorAll('tr').length).toBe(1);
    expect(host.textContent).not.toContain('消した');
    doc.destroy();
  });
  it('割合の幅 "50%"', async () => {
    const t = '<tbl><tblPr><tblW w="50%" type="pct"/></tblPr><tr><tc>' + p('x') + '</tc></tr></tbl>';
    const { host, doc } = await render(docx(t));
    expect((host.querySelector('table') as HTMLElement).style.width).toBe('50%');
    doc.destroy();
  });
  it('四隅のセルと縞模様の行の数', async () => {
    const styles = `<styles xmlns="${W}"><style type="table" styleId="T"><tblPr><tblStyleRowBandSize val="2"/></tblPr>`
      + '<tblStylePr type="band1Horz"><tcPr><shd val="clear" fill="00FF00"/></tcPr></tblStylePr>'
      + '<tblStylePr type="nwCell"><tcPr><shd val="clear" fill="FF0000"/></tcPr></tblStylePr></style></styles>';
    const rows = tr('a', 'b') + tr('c', 'd') + tr('e', 'f') + tr('g', 'h');
    const { host, doc } = await render(docx(tbl(rows, '<tblStyle val="T"/><tblLook firstRow="1" firstColumn="1" lastRow="0" lastColumn="0" noHBand="0" noVBand="1"/>'), { styles }));
    const tds = Array.from(host.querySelectorAll('td')) as HTMLElement[];
    const bg = (i: number) => tds[i].style.backgroundColor.replace(/\s/g, '').toLowerCase();
    expect(bg(0)).toMatch(/ff0000|rgb\(255,0,0\)/);   // 左上
    expect(bg(2)).toMatch(/00ff00|rgb\(0,255,0\)/);   // 本文の 1・2 行目が band1
    expect(bg(4)).toMatch(/00ff00|rgb\(0,255,0\)/);
    expect(bg(6)).not.toMatch(/00ff00|rgb\(0,255,0\)/);   // 3 行目は band2
    doc.destroy();
  });
});
