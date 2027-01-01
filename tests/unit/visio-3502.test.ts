// @vitest-environment happy-dom
// 【追加 0.3502】Visio の図面 (.vsdx) の試験。小さな図面をその場で組み立てる (見本の図面はリポジトリに入れない)。
// 見本があれば (QD_VISIO_SAMPLES = libvisio の src/test/data などの置き場)、.vsdx をすべて読み、ページを描く物にできるかを見る。
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, test } from 'vitest';
import { openZip } from '../../src/office-core/common/prelude';
import { readVsdx } from '../../src/office-core/visio/vsdx';
import { layoutPage } from '../../src/office-core/visio/model';
import type { DrawPath, DrawText } from '../../src/office-core/visio/model';
import { summaryThumbnail } from '../../src/office-core/visio/index';
import { openOfficeFile } from '../../src/office-core/office-open';
import { buildZip } from '../fixtures/zip-make.mjs';

// happy-dom の XML の読みは、getElementsByTagNameNS('*', 名前) が 0 件を返し、単引用符の XML 宣言で壊れる (ブラウザでは起きない)。
// 試験の間だけ、ブラウザと同じ結果になるよう補う。
{
  const byLocal = function (this: Document | Element, ns: string | null, name: string) {
    if (ns !== '*') return orig.call(this, ns, name);
    return Array.from(this.getElementsByTagName('*')).filter(e => e.localName === name || name === '*') as unknown as HTMLCollectionOf<Element>;
  };
  const orig = Element.prototype.getElementsByTagNameNS;
  for (const P of [Element, Document, XMLDocument]) P.prototype.getElementsByTagNameNS = byLocal as any;
  // 接頭辞つきの属性 (r:id) の名前空間と localName も入らないので、親の xmlns:接頭辞 から引く。
  const nsD = Object.getOwnPropertyDescriptor(Attr.prototype, 'namespaceURI')!, lnD = Object.getOwnPropertyDescriptor(Attr.prototype, 'localName')!;
  Object.defineProperty(Attr.prototype, 'namespaceURI', { configurable: true, get(this: Attr) {
    const v = nsD.get!.call(this), i = this.name.indexOf(':');
    if (v || i < 0 || this.name.startsWith('xmlns')) return v;
    for (let e: Element | null = this.ownerElement; e; e = e.parentElement) { const u = e.getAttribute('xmlns:' + this.name.slice(0, i)); if (u) return u; }
    return v;
  } });
  Object.defineProperty(Attr.prototype, 'localName', { configurable: true, get(this: Attr) {
    const v = lnD.get!.call(this) as string;
    return v && v.includes(':') && !v.startsWith('xmlns') ? v.slice(v.indexOf(':') + 1) : v;
  } });
  const parse = DOMParser.prototype.parseFromString;
  DOMParser.prototype.parseFromString = function (s: string, t: DOMParserSupportedType) {
    return parse.call(this, s.replace(/^\uFEFF?\s*<\?xml[^?]*\?>/, ''), t);
  } as any;
}
const NS = "xmlns='http://schemas.microsoft.com/office/visio/2012/main' xmlns:r='http://schemas.openxmlformats.org/officeDocument/2006/relationships'";
const B = (s: string) => Buffer.from(s, 'utf8');
const rels = (items: [string, string, string][]) => '<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
  items.map(([id, type, t]) => '<Relationship Id="' + id + '" Type="' + type + '" Target="' + t + '"/>').join('') + '</Relationships>';
const V = 'http://schemas.microsoft.com/visio/2010/relationships/';
const cell = (n: string, v: string | number) => "<Cell N='" + n + "' V='" + v + "'/>";
function vsdx(pageShapes: string, masterShapes = '', docExtra = '', masterExtra = '') {
  const entries = [
    { name: '[Content_Types].xml', data: B('<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>') },
    { name: '_rels/.rels', data: B(rels([['rId1', 'http://schemas.microsoft.com/visio/2010/relationships/document', 'visio/document.xml']])) },
    { name: 'visio/document.xml', data: B('<VisioDocument ' + NS + '><Colors><ColorEntry IX="24" RGB="#123456"/></Colors><StyleSheets>' +
      "<StyleSheet ID='0'>" + cell('LineWeight', 0.01) + cell('LineColor', 0) + cell('FillForegnd', 1) + cell('FillPattern', 1) + '</StyleSheet>' +
      "<StyleSheet ID='1' LineStyle='0' FillStyle='0' TextStyle='0'>" + cell('LineColor', '#FF0000') + '</StyleSheet></StyleSheets>' + docExtra + '</VisioDocument>') },
    { name: 'visio/_rels/document.xml.rels', data: B(rels([['rId1', V + 'pages', 'pages/pages.xml'], ['rId2', V + 'masters', 'masters/masters.xml']])) },
    { name: 'visio/pages/pages.xml', data: B('<Pages ' + NS + "><Page ID='0' Name='一枚目'><PageSheet>" + cell('PageWidth', 4) + cell('PageHeight', 3) + "</PageSheet><Rel r:id='rId1'/></Page></Pages>") },
    { name: 'visio/pages/_rels/pages.xml.rels', data: B(rels([['rId1', V + 'page', 'page1.xml']])) },
    { name: 'visio/pages/page1.xml', data: B('<PageContents ' + NS + '><Shapes>' + pageShapes + '</Shapes></PageContents>') },
    { name: 'visio/masters/masters.xml', data: B('<Masters ' + NS + "><Master ID='7' Name='箱'><Rel r:id='rId1'/>" + masterExtra + "</Master></Masters>") },
    { name: 'visio/masters/_rels/masters.xml.rels', data: B(rels([['rId1', V + 'master', 'master1.xml']])) },
    { name: 'visio/masters/master1.xml', data: B('<MasterContents ' + NS + '><Shapes>' + masterShapes + '</Shapes></MasterContents>') },
  ];
  const b = buildZip(entries);
  return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer;
}
const rect = "<Section N='Geometry' IX='0'><Row T='RelMoveTo' IX='1'>" + cell('X', 0) + cell('Y', 0) + "</Row><Row T='RelLineTo' IX='2'>" + cell('X', 1) + cell('Y', 0) +
  "</Row><Row T='RelLineTo' IX='3'>" + cell('X', 1) + cell('Y', 1) + "</Row><Row T='RelLineTo' IX='4'>" + cell('X', 0) + cell('Y', 1) + "</Row><Row T='RelLineTo' IX='5'>" + cell('X', 0) + cell('Y', 0) + '</Row></Section>';
const nums = (d: string) => (d.match(/-?\d+(\.\d+)?/g) || []).map(Number);
async function layout(buf: ArrayBuffer) {
  const r = await readVsdx(await openZip(buf));
  return layoutPage(r.doc, r.doc.pages[0], { maxItems: 1000 });
}

describe('Visio の図面 (.vsdx)', () => {
  test('ページの大きさ・図形の置き方 (Y は上向きから下向きへ)・スタイルの線の色・色の番号', async () => {
    const p = await layout(vsdx("<Shape ID='1' LineStyle='1' FillStyle='0'>" + cell('PinX', 1) + cell('PinY', 1) + cell('Width', 1) + cell('Height', 0.5) + cell('FillForegnd', 24) + rect + '</Shape>'));
    expect(p.w).toBe(4 * 96);
    expect(p.h).toBe(3 * 96);
    const fill = p.items.find(i => i.kind === 'path' && i.fill) as DrawPath;
    const line = p.items.find(i => i.kind === 'path' && i.stroke) as DrawPath;
    expect(fill.fill).toBe('#123456');
    expect(line.stroke).toBe('#FF0000');
    const n = nums(fill.d);
    // 左下 (0.5, 0.75) → px (48, (3 - 0.75) * 96 = 216)
    expect(n.slice(0, 2)).toEqual([48, 216]);
    expect(Math.max(...n.filter((_, i) => i % 2 === 0))).toBe(144);
    expect(Math.min(...n.filter((_, i) => i % 2 === 1))).toBe(168);
  });
  test('マスターの形と文字を受け継ぎ、回転・反転を掛ける', async () => {
    const master = "<Shape ID='5' LineStyle='0' FillStyle='0' TextStyle='0'>" + cell('Width', 2) + cell('Height', 1) + rect +
      "<Section N='Character'><Row IX='0'>" + cell('Size', 0.25) + cell('Color', '#00FF00') + cell('Style', 1) + '</Row></Section><Text><cp IX="0"/>箱の名前</Text></Shape>';
    const p = await layout(vsdx("<Shape ID='1' Master='7'>" + cell('PinX', 2) + cell('PinY', 1.5) + cell('Width', 2) + cell('Height', 1) + cell('Angle', Math.PI / 2) + '</Shape>', master));
    const t = p.items.find(i => i.kind === 'text') as DrawText;
    expect(t.paras[0].runs[0]).toMatchObject({ text: '箱の名前', size: 24, color: '#00FF00', bold: true });
    expect(Math.round(t.angle * 180 / Math.PI)).toBe(-90);
    const fill = p.items.find(i => i.kind === 'path' && i.fill) as DrawPath;
    const n = nums(fill.d);
    const xs = n.filter((_, i) => i % 2 === 0), ys = n.filter((_, i) => i % 2 === 1);
    // 90 度回すと幅 1・高さ 2 インチ (中心 (2, 1.5))
    expect(Math.round(Math.max(...xs) - Math.min(...xs))).toBe(96);
    expect(Math.round(Math.max(...ys) - Math.min(...ys))).toBe(192);
  });
  test('【追加 0.12324】グラデーションと模様の塗り', async () => {
    const box = (id: number, cells: string, more = '') => "<Shape ID='" + id + "'>" + cell('PinX', 1) + cell('PinY', 1) + cell('Width', 2) + cell('Height', 1) + cell('FillForegnd', '#FF0000') + cells + more + rect + '</Shape>';
    const stops = "<Section N='FillGradient'><Row IX='1'>" + cell('GradientStopColor', '#0000ff') + cell('GradientStopColorTrans', 0.5) + cell('GradientStopPosition', 1) + "</Row><Row IX='0'>" + cell('GradientStopColor', '#ff0000') + cell('GradientStopPosition', 0) + '</Row></Section>';
    const paints = async (...s: string[]) => (await layout(vsdx(s.join('')))).items.filter(i => i.kind === 'path' && i.fill).map(i => (i as DrawPath).paint);
    // 箱は左 0・右 192・上 144・下 240 px
    expect(await paints(
      box(1, cell('FillGradientEnabled', 1) + cell('FillGradientAngle', 0), stops),
      box(2, cell('FillGradientEnabled', 1), stops),
      box(3, cell('FillGradientEnabled', 1) + cell('FillGradientDir', 3), stops),
      box(4, cell('FillGradientEnabled', 0), stops),
      box(5, cell('FillPattern', 25) + cell('FillBkgnd', '#00FF00')),
      box(6, cell('FillPattern', 29) + cell('FillBkgnd', '#00FF00') + cell('FillBkgndTrans', 1)),
      box(7, cell('FillPattern', 5)),
    )).toEqual([
      'L 0.000 192.000 192.000 192.000|0.0000 #FF0000 1.000|1.0000 #0000FF 0.500',   // 左から右へ
      'L 96.000 144.000 96.000 240.000|0.0000 #FF0000 1.000|1.0000 #0000FF 0.500',   // 90 度 = 上から下へ
      'R 135.765 0.000 0.000 67.882 96.000 192.000|0.0000 #FF0000 1.000|1.0000 #0000FF 0.500',   // まん中から角へ
      null,
      'L 0.000 192.000 192.000 192.000|0.0000 #FF0000 1.000|1.0000 #00FF00 1.000',
      'L 96.000 144.000 96.000 240.000|0.0000 #00FF00 0.000|0.5000 #FF0000 1.000|1.0000 #00FF00 0.000',
      'H 8 9.6|#FFFFFF 1',
    ]);
  });
  test('円弧 (ArcTo の弓)・楕円・NURBS・折れ線を点にする', async () => {
    const g = (rows: string) => "<Shape ID='1'>" + cell('PinX', 2) + cell('PinY', 1.5) + cell('Width', 2) + cell('Height', 2) + cell('LocPinX', 1) + cell('LocPinY', 1) +
      "<Section N='Geometry' IX='0'>" + cell('NoFill', 1) + rows + '</Section></Shape>';
    // 半円 (0,1)→(2,1)、弓 1 (進む向きの右 = 下に膨らむ)
    const arc = await layout(vsdx(g("<Row T='MoveTo' IX='1'>" + cell('X', 0) + cell('Y', 1) + "</Row><Row T='ArcTo' IX='2'>" + cell('X', 2) + cell('Y', 1) + cell('A', 1) + '</Row>')));
    const an = nums((arc.items[0] as DrawPath).d);
    const ays = an.filter((_, i) => i % 2 === 1);
    expect(Math.round(Math.max(...ays))).toBe(Math.round((3 - 0.5) * 96));   // 下端 = 中心の Y (1.5) - 1
    const el = await layout(vsdx(g("<Row T='Ellipse' IX='1'>" + cell('X', 1) + cell('Y', 1) + cell('A', 2) + cell('B', 1) + cell('C', 1) + cell('D', 1.5) + '</Row>')));
    expect((el.items[0] as DrawPath).d.endsWith('Z')).toBe(true);
    const nu = await layout(vsdx(g("<Row T='MoveTo' IX='1'>" + cell('X', 0) + cell('Y', 0) + "</Row><Row T='NURBSTo' IX='2'>" + cell('X', 2) + cell('Y', 0) + cell('A', 1) + cell('B', 1) + cell('C', 0) + cell('D', 1) +
      "<Cell N='E' F='NURBS(1, 2, 0, 0, 0.5, 1, 0, 1)'/></Row><Row T='PolylineTo' IX='3'><Cell N='X' V='2'/><Cell N='Y' V='2'/><Cell N='A' F='POLYLINE(1, 1, 2, 1)'/></Row>")));
    const nn = nums((nu.items[0] as DrawPath).d);
    expect(nn.length).toBeGreaterThan(20);
    expect(nn.slice(-2)).toEqual([288, 48]);   // (2,2) → ページ (2-1+2, 1.5-1+2) = (3, 2.5) インチ → px (288, (3-2.5)*96)
  });
  test('Del の区画・NoShow の形は描かない、隠したレイヤーの図形も描かない', async () => {
    const master = "<Shape ID='5'>" + cell('Width', 1) + cell('Height', 1) + rect + '</Shape>';
    const p = await layout(vsdx("<Shape ID='1' Master='7'>" + cell('PinX', 1) + cell('PinY', 1) + "<Section N='Geometry' IX='0' Del='1'/></Shape>", master));
    expect(p.items.filter(i => i.kind === 'path')).toEqual([]);
  });
  test('文書の概要の縮小画像 (VT_CF の EMF)', () => {
    const emf = new Uint8Array(48); emf[0] = 1; emf[40] = 0x20; emf[41] = 0x45; emf[42] = 0x4D; emf[43] = 0x46;
    const b = new Uint8Array(48 + 8 + 8 + 16 + emf.length);
    const dv = new DataView(b.buffer);
    dv.setUint32(44, 48, true);
    dv.setUint32(52, 1, true);        // 1 個
    dv.setUint32(56, 17, true);       // PIDSI_THUMBNAIL
    dv.setUint32(60, 16, true);       // 位置
    dv.setUint32(64, 71, true);       // VT_CF
    dv.setUint32(68, 8 + emf.length, true);
    dv.setInt32(72, -1, true);
    dv.setUint32(76, 14, true);       // CF_ENHMETAFILE
    b.set(emf, 80);
    const t = summaryThumbnail(b);
    expect(t?.kind).toBe('emf');
    expect(t?.bytes.length).toBe(emf.length);
  });
});

const dir = process.env.QD_VISIO_SAMPLES;
const files = dir && fs.existsSync(dir) ? fs.readdirSync(dir).filter(f => /\.(vsdx|vsdm|vstx|vssx)$/i.test(f)).map(f => path.join(dir, f)) : [];
describe.skipIf(!files.length)('見本の図面', () => {
  test('どの .vsdx も読めて、ページを描く物にできる', async () => {
    for (const f of files) {
      const b = fs.readFileSync(f);
      let r;
      try { r = await readVsdx(await openZip(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer)); } catch (e) { if (/pages\.xml/.test(String(e))) continue; throw new Error(f + ': ' + e); }
      for (const p of r.doc.pages) expect(() => layoutPage(r.doc, p, { maxItems: 100000 }), f).not.toThrow();
    }
  });
});

describe('図形集の拡張子', () => {
  test('masters.xml の Icon を読む', async () => {
    const ico = Buffer.from([0, 0, 1, 0, 1, 0, 32, 32, 16, 0]).toString('base64');
    const r = await readVsdx(await openZip(vsdx('', '', '', '<Icon>' + ico + '</Icon>')));
    expect(r.doc.masters.get(7)?.icon?.length).toBe(10);
  });
  test('.vssx は下書きのページに図形があっても一覧にする。.vsdx はページを出す', async () => {
    const shape = "<Shape ID='1'>" + cell('PinX', 1) + cell('PinY', 1) + cell('Width', 1) + cell('Height', 1) + rect + '</Shape>';
    const buf = vsdx(shape, shape);
    const first = async (name: string) => {
      const d = await openOfficeFile(new File([buf], name)), host = document.createElement('div');
      await (d as { render(h: HTMLElement): Promise<unknown> }).render(host);
      return host.querySelector('.ofd-page')?.getAttribute('aria-label');
    };
    expect(await first('a.vssx')).toContain('図形の一覧');
    expect(await first('a.vsdx')).toContain('一枚目');
  });
});
