// @vitest-environment happy-dom
// 【追加 0.824】OpenDocument のプレゼンテーション (odp・fodp) の読み取りと、スライドの描画 (要素の数と位置) の試験
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, test } from 'vitest';
import { OfficeCore } from '../../src/office-core/index';
import { readOdp, renderOdp } from '../../src/office-core/22-odp';
// @ts-ignore 試験用の書庫を作る道具 (.mjs)
import { buildZip } from '../fixtures/zip-make.mjs';

const NS = 'xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0" ' +
  'xmlns:style="urn:oasis:names:tc:opendocument:xmlns:style:1.0" xmlns:fo="urn:oasis:names:tc:opendocument:xmlns:xsl-fo-compatible:1.0" ' +
  'xmlns:draw="urn:oasis:names:tc:opendocument:xmlns:drawing:1.0" xmlns:svg="urn:oasis:names:tc:opendocument:xmlns:svg-compatible:1.0" ' +
  'xmlns:presentation="urn:oasis:names:tc:opendocument:xmlns:presentation:1.0" xmlns:xlink="http://www.w3.org/1999/xlink" xmlns:table="urn:oasis:names:tc:opendocument:xmlns:table:1.0"';
const STYLES = '<office:styles>' +
  '<draw:gradient draw:name="G1" draw:style="linear" draw:start-color="#3e7fcc" draw:end-color="#a4c1ff" draw:angle="180deg"/>' +
  '<style:default-style style:family="graphic"><style:graphic-properties svg:stroke-color="#3465a4" draw:fill-color="#729fcf"/><style:text-properties fo:font-size="24pt"/></style:default-style>' +
  '<style:style style:name="L-outline" style:family="presentation"><style:graphic-properties draw:stroke="none" draw:fill="none"/><style:text-properties fo:font-size="32pt" fo:color="#000000"/>' +
  '<text:list-style style:name="L-outline"><text:list-level-style-bullet text:level="1" text:bullet-char="●"><style:list-level-properties text:min-label-width="0.9cm"/></text:list-level-style-bullet></text:list-style></style:style>' +
  '</office:styles>' +
  '<office:automatic-styles><style:page-layout style:name="PM1"><style:page-layout-properties fo:page-width="25.4cm" fo:page-height="19.05cm"/></style:page-layout>' +
  '<style:style style:name="Mdp1" style:family="drawing-page"><style:drawing-page-properties draw:fill="solid" draw:fill-color="#fffff0"/></style:style></office:automatic-styles>' +
  '<office:master-styles><style:master-page style:name="M1" style:page-layout-name="PM1" draw:style-name="Mdp1">' +
  '<draw:frame presentation:class="title" svg:x="1cm" svg:y="1cm" svg:width="10cm" svg:height="2cm"><draw:text-box><text:p>マスターの見出し</text:p></draw:text-box></draw:frame>' +
  '<draw:rect svg:x="0cm" svg:y="18cm" svg:width="25.4cm" svg:height="1.05cm"/>' +
  '</style:master-page></office:master-styles>';
const AUTO = '<office:automatic-styles>' +
  '<style:style style:name="gr1" style:family="graphic"><style:graphic-properties draw:stroke="solid" svg:stroke-color="#4a7ebb" svg:stroke-width="0.026cm" draw:fill="gradient" draw:fill-gradient-name="G1" draw:textarea-vertical-align="middle"/></style:style>' +
  '<style:style style:name="gr2" style:family="graphic"><style:graphic-properties draw:stroke="dash" draw:fill="none"/></style:style>' +
  '<style:style style:name="pr2" style:family="presentation" style:parent-style-name="L-outline"/>' +
  '<style:style style:name="T1" style:family="text"><style:text-properties fo:font-weight="bold" fo:color="#c00000"/></style:style>' +
  '</office:automatic-styles>';
const BODY = '<office:body><office:presentation>' +
  '<draw:page draw:name="一枚目" draw:master-page-name="M1">' +
  '<draw:frame presentation:style-name="pr2" presentation:class="outline" svg:x="1.27cm" svg:y="4.445cm" svg:width="22.859cm" svg:height="12.571cm"><draw:text-box>' +
  '<text:list><text:list-item><text:p>項目<text:span text:style-name="T1">一</text:span></text:p></text:list-item><text:list-item><text:p>項目二</text:p></text:list-item></text:list></draw:text-box></draw:frame>' +
  '<draw:custom-shape draw:style-name="gr1" svg:x="15.24cm" svg:y="10.16cm" svg:width="5.079cm" svg:height="3.809cm"><text:p>楕円</text:p><draw:enhanced-geometry draw:type="ooxml-ellipse"/></draw:custom-shape>' +
  '<draw:line draw:style-name="gr2" svg:x1="1cm" svg:y1="1cm" svg:x2="5cm" svg:y2="3cm"/>' +
  '<draw:frame svg:width="2cm" svg:height="1cm" draw:transform="rotate (1.5707963267949) translate (3cm 6cm)"><draw:image xlink:href="Pictures/p.png"/></draw:frame>' +
  '<draw:frame presentation:class="subtitle" presentation:placeholder="true" svg:x="1cm" svg:y="1cm" svg:width="1cm" svg:height="1cm"><draw:text-box/></draw:frame>' +
  '<presentation:notes><draw:frame svg:x="0cm" svg:y="0cm" svg:width="1cm" svg:height="1cm"><draw:text-box><text:p>ノート</text:p></draw:text-box></draw:frame></presentation:notes>' +
  '</draw:page>' +
  '<draw:page draw:name="二枚目" draw:master-page-name="M1"><draw:frame svg:x="1cm" svg:y="1cm" svg:width="10cm" svg:height="5cm"><table:table><table:table-row><table:table-cell><text:p>A</text:p></table:table-cell><table:table-cell><text:p>B</text:p></table:table-cell></table:table-row></table:table></draw:frame></draw:page>' +
  '</office:presentation></office:body>';
const CONTENT = '<?xml version="1.0" encoding="UTF-8"?><office:document-content ' + NS + '>' + AUTO + BODY + '</office:document-content>';
const STYLES_XML = '<?xml version="1.0" encoding="UTF-8"?><office:document-styles ' + NS + '>' + STYLES + '</office:document-styles>';
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
const B = (s: string) => Buffer.from(s, 'utf8');
const CM = 96 / 2.54;

describe('odp を読む', () => {
  test('スライドの大きさ・背景・図形・文字・箇条書き・回転・プレースホルダーとノートを除く', async () => {
    const parse = (x: string) => new DOMParser().parseFromString(x, 'application/xml');
    const m = await readOdp({ content: parse(CONTENT), styles: parse(STYLES_XML), media: null, urls: [] });
    expect(m.w).toBeCloseTo(25.4 * CM, 3);
    expect(m.h).toBeCloseTo(19.05 * CM, 3);
    expect(m.slides.length).toBe(2);
    const s = m.slides[0];
    expect(s.bg).toEqual({ kind: 'solid', color: '#FFFFF0' });
    // マスターの飾りの四角 1 (見出しのプレースホルダーは描かない) + 文字の枠・楕円・線・画像 (空のプレースホルダーとノートは除く)
    expect(s.shapes.map(x => x.kind)).toEqual(['box', 'box', 'ellipse', 'line', 'image']);
    const outline = s.shapes[1];
    expect(outline.paras.map(p => p.runs.map(r => r.text).join(''))).toEqual(['● 項目一', '● 項目二']);
    expect(outline.paras[0].runs[0].R).toMatchObject({ sz: 64, color: '#000000' });
    expect(outline.paras[0].runs[2].R).toMatchObject({ b: true, color: '#C00000' });
    expect(outline.paras[0].indL).toBeCloseTo(0.9 * CM, 1);
    const el = s.shapes[2];
    expect(el.fill).toEqual({ kind: 'gradient', from: '#3E7FCC', to: '#A4C1FF', angle: 180 });
    expect(el.stroke).toMatchObject({ color: '#4A7EBB', dash: false });
    expect(el.vAlign).toBe('middle');
    expect(s.shapes[3]).toMatchObject({ stroke: { dash: true } });
    (s.shapes[3].line || []).forEach((v, i) => expect(v).toBeCloseTo([CM, CM, 5 * CM, 3 * CM][i], 6));
    expect(s.shapes[4].rot).toBeCloseTo(-90, 6);
    expect(s.shapes[4].x).toBeCloseTo(3 * CM, 3);
    expect(m.slides[1].shapes[1].kind).toBe('table');
    expect(m.stats).toMatchObject({ slides: 2, images: 1 });
  });
  test('ZIP の odp を開いて描く (スライドの枠・図形の数)', async () => {
    const z = buildZip([{ name: 'mimetype', data: B('application/vnd.oasis.opendocument.presentation'), method: 0 },
      { name: 'content.xml', data: B(CONTENT) }, { name: 'styles.xml', data: B(STYLES_XML) }, { name: 'Pictures/p.png', data: PNG }]);
    const ab = z.buffer.slice(z.byteOffset, z.byteOffset + z.byteLength) as ArrayBuffer;
    const sn: any = await OfficeCore.sniff(ab);
    expect(sn.odf).toBe('odp');
    const doc: any = await OfficeCore.open(new File([ab], 'a.odp'), ab);
    try {
      expect([doc.kind, doc.format]).toEqual(['word', 'odp']);
      const host = document.createElement('div');
      const pages = await doc.render(host);
      expect(pages.length).toBe(2);
      expect(doc.pages).toBe(2);
      const first = host.querySelectorAll('section.ofd-page')[0] as HTMLElement;
      expect(parseFloat(first.style.width)).toBeCloseTo(25.4 * CM, 3);
      expect(first.querySelectorAll('ellipse').length).toBe(1);
      expect(first.querySelectorAll('linearGradient').length).toBe(1);
      expect(first.querySelectorAll('img').length).toBe(1);
      expect(first.textContent).toContain('楕円');
      expect(first.textContent).not.toContain('ノート');
      expect(first.textContent).not.toContain('マスターの見出し');
    } finally { doc.destroy(); }
  });
  test('fodp (1 つの XML) も同じ読みで開く', async () => {
    const flat = '<?xml version="1.0" encoding="UTF-8"?><office:document ' + NS + ' office:mimetype="application/vnd.oasis.opendocument.presentation">' + STYLES + AUTO + BODY + '</office:document>';
    const u8 = B(flat);
    const ab = u8.buffer.slice(u8.byteOffset, u8.byteOffset + u8.byteLength) as ArrayBuffer;
    const doc: any = await OfficeCore.open(new File([ab], 'a.fodp'), ab);
    try {
      expect([doc.kind, doc.format]).toEqual(['word', 'fodp']);
      expect(doc.stats.slides).toBe(2);
    } finally { doc.destroy(); }
  });
});

describe('odg (図形描画) も同じ描き方', () => {
  test('office:drawing の draw:page をページとして出す', async () => {
    const content = CONTENT.replace('<office:presentation>', '<office:drawing>').replace('</office:presentation>', '</office:drawing>');
    const z = buildZip([{ name: 'mimetype', data: B('application/vnd.oasis.opendocument.graphics'), method: 0 },
      { name: 'content.xml', data: B(content) }, { name: 'styles.xml', data: B(STYLES_XML) }]);
    const ab = z.buffer.slice(z.byteOffset, z.byteOffset + z.byteLength) as ArrayBuffer;
    const doc: any = await OfficeCore.open(new File([ab], 'a.odg'), ab);
    try {
      expect([doc.kind, doc.format]).toEqual(['word', 'odg']);
      expect(doc.stats.slides).toBe(2);
    } finally { doc.destroy(); }
  });
});

describe('odi (画像文書) は 1 ページ', () => {
  test('office:image の枠の画像を、枠の大きさのページに出す', async () => {
    const content = '<?xml version="1.0" encoding="UTF-8"?><office:document-content ' + NS + '><office:body><office:image>' +
      '<draw:frame svg:x="0cm" svg:y="0cm" svg:width="4cm" svg:height="3cm"><draw:image xlink:href="Pictures/p.png"/></draw:frame></office:image></office:body></office:document-content>';
    const z = buildZip([{ name: 'mimetype', data: B('application/vnd.oasis.opendocument.image'), method: 0 },
      { name: 'content.xml', data: B(content) }, { name: 'Pictures/p.png', data: PNG }]);
    const ab = z.buffer.slice(z.byteOffset, z.byteOffset + z.byteLength) as ArrayBuffer;
    const doc: any = await OfficeCore.open(new File([ab], 'a.odi'), ab);
    try {
      expect([doc.kind, doc.format]).toEqual(['word', 'odi']);
      expect(doc.stats).toMatchObject({ slides: 1, images: 1 });
      const host = document.createElement('div');
      await doc.render(host);
      expect(parseFloat((host.querySelector('section.ofd-page') as HTMLElement).style.width)).toBeCloseTo(4 * CM, 3);
    } finally { doc.destroy(); }
  });
});

const SAMPLE = path.resolve(__dirname, '../../../ODF見本/a.odp');
describe.skipIf(!fs.existsSync(SAMPLE))('外の見本 (ODF見本/a.odp)', () => {
  test('1 枚のスライドに見出し・箇条書き・楕円・画像', async () => {
    const u8 = fs.readFileSync(SAMPLE);
    const ab = u8.buffer.slice(u8.byteOffset, u8.byteOffset + u8.byteLength) as ArrayBuffer;
    const doc: any = await OfficeCore.open(new File([ab], 'a.odp'), ab);
    try {
      expect(doc.stats).toMatchObject({ slides: 1, images: 1 });
      const host = document.createElement('div');
      await doc.render(host);
      expect(host.textContent).toContain('工程説明');
      expect(host.textContent).toContain('項目二');
      expect(host.querySelectorAll('ellipse').length).toBe(1);
    } finally { doc.destroy(); }
  });
});
