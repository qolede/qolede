// @vitest-environment happy-dom
// 0.964: 0.963 のコード全体のレビュー (4 回目) で直したところの試験。直す前のコードでは落ちる。
import { describe, expect, test } from 'vitest';
import { isManagementXml, parseDtd, specCheck } from '../../src/common/spec-check';
import { SPEC_FOLDER_NAMES } from '../../src/app/09-class-tree';
import { CadArc, CadDimension, CadLine, DmReader, JwwReader, SfcReader } from '../../src/cad-engine/index';
import { CadRenderer } from '../../src/app/01-cad-renderer';
import { GeoOverlay } from '../../src/app/52-geo-overlay';
import { Jpr } from '../../src/app/28-jpr';
import { dmYm } from '../../src/app/54-dm';
import { GridRead } from '../../src/app/55-grid-read';
import { loadGrid } from '../../src/app/55-grid-view';
import { listArchive } from '../../src/common/archive';
import { readDmlChart } from '../../src/office-core/25-dml-chart';
import { chartSvg } from '../../src/office-core/23-chart';
import { Jtd } from '../../src/office-core/10-jtd';
// @ts-ignore
import { SAMPLE_BAR, chartSpaceXml } from '../fixtures/dml-chart-make.mjs';

// ---- D: 要領の下見 -------------------------------------------------------------------------------
const x = (path: string, body: string, enc = 'Shift_JIS') => ({ path, encoding: enc, text: '<?xml version="1.0" encoding="' + enc + '"?>\n' + body });
const msgs = (r: { findings: { level: string; path: string; msg: string }[] }) => r.findings.filter(f => f.level !== 'info').map(f => f.level + ' ' + f.path + ' :: ' + f.msg);
const IDX = (extra = '') => x('K/INDEX_C.XML', '<!DOCTYPE constdata SYSTEM "INDE_C04.DTD"><constdata DTD_version="04"><基礎情報>' + extra + '<適用要領基準>土木201603-01</適用要領基準><完成図フォルダ名>DRAWINGF</完成図フォルダ名><打合せ簿フォルダ名>MEET</打合せ簿フォルダ名><写真フォルダ名>PHOTO</写真フォルダ名></基礎情報></constdata>');
const check = (files: string[], xmls: ReturnType<typeof x>[]) => msgs(specCheck({ files, xmls, dtds: new Map(), knownFolders: SPEC_FOLDER_NAMES }));

describe('D: 要領の下見', () => {
  test('D-1 地質の COREPIC・GRNDTST・OTHRFLS と測量の SURV_xxx を管理ファイルとして読む', () => {
    for (const p of ['G/BORING/PIC/COREPIC.XML', 'G/BORING/TEST/GRNDTST.XML', 'G/BORING/OTHRS/OTHRFLS.XML', 'S/SURVEY/KITEN/SURV_KTN.XML']) expect(isManagementXml(p)).toBe(true);
    const files = ['G/INDEX_D.XML', 'G/INDE_D04.DTD', 'G/BORING/BORING.XML', 'G/BORING/PIC/COREPIC.XML', 'G/BORING/PIC/C0001001.JPG'];
    const xmls = [x('G/INDEX_D.XML', '<gyomudata><基礎情報><地質データフォルダ名>BORING</地質データフォルダ名></基礎情報></gyomudata>'),
      x('G/BORING/BORING.XML', '<boringdata></boringdata>'),
      x('G/BORING/PIC/COREPIC.XML', '<corepicdata><コア写真情報><コア写真ファイル名>C0001001.JPG</コア写真ファイル名></コア写真情報></corepicdata>')];
    expect(check(files, xmls).filter(m => /書かれていない/.test(m))).toEqual([]);
  });
  test('D-1 フォルダと同じ名前の LandXML は管理ファイルとして見ない', () => {
    const files = ['K/INDEX_C.XML', 'K/ICON/LANDXML/LANDXML.XML'];
    const out = check(files, [IDX(), x('K/ICON/LANDXML/LANDXML.XML', '<LandXML xmlns="http://www.landxml.org/schema/LandXML-1.2"><Project name="a"/></LandXML>', 'UTF-8')]);
    expect(out.filter(m => /LANDXML\.XML ::/.test(m))).toEqual([]);
  });
  test('D-2 打合せ簿の関連資料 (図面ファイル名・シリアル番号) で誤りを出さない', () => {
    const meet = (n: number) => '<打合せ簿情報><シリアル番号>' + n + '</シリアル番号><関連資料><図面ファイル名>C0PL001Z.P21</図面ファイル名><シリアル番号>12</シリアル番号></関連資料></打合せ簿情報>';
    const files = ['K/INDEX_C.XML', 'K/MEET/MEET.XML', 'K/DRAWINGF/DRAWINGF.XML', 'K/DRAWINGF/C0PL001Z.P21'];
    const out = check(files, [IDX(), x('K/MEET/MEET.XML', '<meetdata>' + meet(1) + meet(2) + '</meetdata>'),
      x('K/DRAWINGF/DRAWINGF.XML', '<drawingdata><図面情報><図面ファイル名>C0PL001Z.P21</図面ファイル名></図面情報></drawingdata>')]);
    expect(out.filter(m => /MEET\.XML/.test(m) && /書かれたファイル|重なって|抜け/.test(m))).toEqual([]);
  });
  test('D-3 測量・地質・BIM/CIM のフォルダ、追加サブフォルダ、特記仕様書のオリジナルファイル', () => {
    const files = ['K/INDEX_C.XML', 'K/SURVEY/KITEN/WORK/A.TXT', 'K/BORING/TEST/BRG0001/T.PDF', 'K/BIMCIM/CIM_MODEL/BRIDGE_A1.IFC',
      'K/DRAWINGF/DRAWINGF.XML', 'K/DRAWINGF/BRIDGE/C0PL001Z.P21', 'K/DRAWINGS/SPEC/SPEC01.DOCX'];
    const out = check(files, [x('K/INDEX_C.XML', '<constdata><基礎情報><特記仕様書オリジナルファイルフォルダ名>DRAWINGS/SPEC</特記仕様書オリジナルファイルフォルダ名></基礎情報></constdata>'),
      x('K/DRAWINGF/DRAWINGF.XML', '<drawingdata><共通情報><追加サブフォルダ名称>BRIDGE</追加サブフォルダ名称></共通情報><図面情報><図面ファイル名>C0PL001Z.P21</図面ファイル名></図面情報></drawingdata>')]);
    expect(out.filter(m => /要領に無く|8 文字|拡張子が 3 文字/.test(m))).toEqual([]);
  });
  test('D-4 オンライン電子納品の chkres.pdf に指摘を出さない', () => {
    expect(check(['K/INDEX_C.XML', 'K/chkres.pdf'], [IDX()]).filter(m => /chkres/.test(m))).toEqual([]);
  });
  test('D-5 名前の指摘は、同じフォルダの同じ種類を 20 件までにまとめる', () => {
    const files = ['K/INDEX_C.XML'];
    for (let i = 0; i < 500; i++) files.push('K/OTHRS/ORG001/f' + i + '.pdf');
    const r = specCheck({ files, xmls: [IDX()], dtds: new Map(), knownFolders: SPEC_FOLDER_NAMES });
    const chars = r.findings.filter(f => /半角英大文字/.test(f.msg));
    expect(chars.length).toBe(20);
    expect(r.findings.some(f => f.path === 'K/OTHRS/ORG001/' && /ほかに 480 件/.test(f.msg))).toBe(true);
  });
  test('D-6 分けて納めた成果品では、ほかのメディアのファイルを誤りにしない', () => {
    const out = check(['K/INDEX_C.XML', 'K/PHOTO/PHOTO.XML', 'K/PHOTO/PIC/P0000001.JPG'], [IDX('<メディア番号>1</メディア番号><メディア総枚数>2</メディア総枚数>'),
      x('K/PHOTO/PHOTO.XML', '<photodata><写真情報><写真ファイル名>P0000001.JPG</写真ファイル名></写真情報><写真情報><写真ファイル名>P0000002.JPG</写真ファイル名></写真情報></photodata>')]);
    expect(out.some(m => /^error .*P0000002/.test(m))).toBe(false);
    expect(out.some(m => /^warn .*P0000002.*ほかのメディア/.test(m))).toBe(true);
  });
  test('D-7 並び全体に ? * の付く要素、パラメーター実体', () => {
    expect(parseDtd('<!ELEMENT a (b,c)*>').get('a')!.required).toEqual([]);
    expect(parseDtd('<!ELEMENT a (b)?>').get('a')!.required).toEqual([]);
    expect(parseDtd('<!ENTITY % x "b,c"><!ELEMENT a (%x;,d)>').get('a')!.required).toEqual(['d']);
    expect(parseDtd('<!ELEMENT a (b, (c|d)+, e?, f+)>').get('a')!.required).toEqual(['b', 'f']);
  });
});

// ---- C: CAD -----------------------------------------------------------------------------------
const enc = (s: string) => { const u = new TextEncoder().encode(s); return u.buffer.slice(u.byteOffset, u.byteOffset + u.byteLength) as ArrayBuffer; };
const F = (n: number, s: string) => `/*SXF\n#${n} = ${s}\nSXF*/\n`;
const sfc = (body: string) => SfcReader.parse(enc("﻿ISO-10303-21;\nHEADER;\nFILE_DESCRIPTION(('SCADEC level2 feature_mode'),'2;1');\nENDSEC;\nDATA;\n" + body + "\nENDSEC;\nEND-ISO-10303-21;\n"), 'x.sfc');
const SHEET = (n: number) => F(n, "drawing_sheet_feature(\\'s\\','3','1','420','297')") + F(n + 10, "layer_feature(\\'L\\','1')");
const q = (v: number | string) => typeof v === 'number' ? `'${v.toFixed(6)}'` : `'${v}'`;
const dim = (n: number, sun: number[], f2: number, ho1: number[], f3: number, ho2: number[], txt: number[], ang: number) =>
  F(n, 'linear_dim_feature(' + ["'1'", "'1'", "'1'", "'1'", ...sun.map(q), q(String(f2)), ...ho1.map(q), q(String(f3)), ...ho2.map(q),
    "'1'", "'2'", q(sun[0]), q(sun[1]), q(1), "'1'", "'2'", q(sun[2]), q(sun[3]), q(1), "'1'", "'1'", "\\'100\\'", q(txt[0]), q(txt[1]), q(3), q(9), q(0), `'${ang}'`, "'0'", "'2'", "'1'"].join(',') + ')');
const drawn = (d: CadDimension) => {
  const lines: number[][] = [];
  const P = CadRenderer.prototype as any;
  const fake: any = { view: { scale: 1, tx: 0, ty: 0 }, drawDimLine: (a: number, b: number, c: number, e: number) => lines.push([a, b, c, e].map(v => Math.round(v * 1000) / 1000)), drawArrowhead: () => {},
    renderLinearDimFromPoints: P.renderLinearDimFromPoints, renderRadialDimFromPoints: P.renderRadialDimFromPoints, renderSimpleDimFromPoints: P.renderSimpleDimFromPoints };
  P.renderDimensionFromPoints.call(fake, d);
  return lines.filter(l => l[0] !== l[2] || l[1] !== l[3]);
};
// JWW の見出し (レイヤの状態) と線 1 本ずつ
const w16 = (v: number) => [v & 255, (v >> 8) & 255];
const dbl = (v: number) => Array.from(new Uint8Array(new Float64Array([v]).buffer));
const dw = (v: number) => [v & 255, (v >> 8) & 255, (v >> 16) & 255, (v >>> 24) & 255];
const jwwBase = (lay: number, glay: number) => [...dw(0), 1, ...w16(2), ...w16(0), ...w16(lay), ...w16(glay), ...w16(0)];
function jww(states: (g: number, l: number) => number, gstate: (g: number) => number, ents: number[][]) {
  const out: number[] = [...Array.from(new TextEncoder().encode('JwwData.')), ...dw(700), 0, ...dw(3), ...dw(0)];
  for (let g = 0; g < 16; g++) {
    out.push(...dw(gstate(g)), ...dw(0), ...dbl(100), ...dw(0));
    for (let l = 0; l < 16; l++) out.push(...dw(states(g, l)), ...dw(0));
  }
  for (let i = 0; i < 64; i++) out.push(0);
  out.push(...w16(ents.length));
  ents.forEach((e, i) => {
    if (i === 0) out.push(0xff, 0xff, ...w16(0), ...w16(8), ...Array.from(new TextEncoder().encode('CDataSen')));
    else out.push(...w16(0x8001));
    out.push(...e);
  });
  out.push(...w16(0));
  return new Uint8Array(out).buffer;
}
const sen = (lay: number, glay: number, xx: number) => [...jwwBase(lay, glay), ...dbl(xx), ...dbl(0), ...dbl(xx), ...dbl(100)];

describe('C: CAD', () => {
  test('C-1 SXF の縦の寸法は、寸法線の位置に描く', async () => {
    const doc = await sfc(dim(10, [100, 50, 100, 150], 1, [90, 50, 98, 50, 102, 50], 1, [90, 150, 98, 150, 102, 150], [99, 100], 90) + SHEET(20));
    const ls = drawn(doc.entities()[0] as CadDimension);
    expect(ls.some(l => l[0] === 100 && l[2] === 100 && Math.abs(l[1] - l[3]) === 100)).toBe(true);
  });
  test('C-1 補助線の無い寸法は、原点へ線を引かない', async () => {
    const doc = await sfc(dim(10, [100, 50, 200, 50], 0, [0, 0, 0, 0, 0, 0], 0, [0, 0, 0, 0, 0, 0], [150, 51], 0) + SHEET(20));
    const d = doc.entities()[0] as CadDimension;
    const ls = drawn(d);
    expect(ls.some(l => (l[0] === 0 && l[1] === 0) || (l[2] === 0 && l[3] === 0))).toBe(false);
    expect(ls).toContainEqual([100, 50, 200, 50]);
    expect(d.meas).toBeCloseTo(100, 6);
  });
  test('C-1 水平の寸法はこれまでどおり', async () => {
    const doc = await sfc(dim(10, [100, 50, 200, 50], 1, [100, 40, 100, 48, 100, 52], 1, [200, 40, 200, 48, 200, 52], [150, 51], 0) + SHEET(20));
    expect(drawn(doc.entities()[0] as CadDimension)).toContainEqual([100, 50, 200, 50]);
  });
  test('C-2 JWW の非表示のレイヤ・レイヤグループは、非表示のレイヤで開く (書込みレイヤは表示)', async () => {
    const buf = jww((g, l) => (g === 0 && l === 1 ? 0 : 2), g => (g === 1 ? 0 : 2), [sen(0, 0, 10), sen(1, 0, 20), sen(0, 1, 30)]);
    const doc: any = await JwwReader.parse(buf, 'x.jww');
    expect(doc.entities().concat(...doc.paperLayouts().map((l: any) => l.entitiesArr)).filter((e: any) => e instanceof CadLine).length).toBe(3);
    const L = doc.layers();
    expect(L['G0-L0'].visible).toBe(true);
    expect(L['G0-L1'].visible).toBe(false);
    expect(L['G1-L0'].visible).toBe(false);
  });
});

// ---- G: 地図・測量 -------------------------------------------------------------------------------
const rec = (...parts: [number, string][]) => { const r = new Array(84).fill(0x20); for (const [at, s] of parts) for (let k = 0; k < s.length; k++) r[at + k] = s.charCodeAt(k); return r; };
const I = (v: number | string, w: number) => String(v).padStart(w, ' ');
const E = (t: string, code: number, id: number, dk: number, n: number, nrec: number) =>
  rec([0, t], [2, I(code, 4)], [12, I(id, 4)], [16, ' 2'], [18, ' 0'], [20, String(dk)], [21, '36'], [23, '0'], [24, ' 0'], [26, '0'], [27, I(n, 4)], [31, I(nrec, 4)], [65, '1103'], [69, '0000'], [73, '0000'], [83, '1']);
const XY = (...ps: [number, number][]) => rec(...ps.flatMap(([a, b], k) => [[k * 14, I(a, 7)], [k * 14 + 7, I(b, 7)]] as [number, string][]));
const LLX = -40000, LLY = -20000;
const dmFile = (body: number[][]) => {
  const lines = [
    rec([0, 'M '], [2, '09LD123 '], [10, 'TEST'], [30, ' 2500'], [35, 'TEST'], [65, ' 1'], [67, '1'], [68, '0']),
    rec([0, I(LLX, 7)], [7, I(LLY, 7)], [14, I(LLX + 1500, 7)], [21, I(LLY + 2000, 7)], [31, I(9, 6)], [37, I(20, 7)], [44, ' 10']),
    rec([0, 'H '], [2, '2100'], [16, ' 1'], [18, I(1, 5)]),
    ...body];
  const out: number[] = []; for (const l of lines) out.push(...l, 13, 10);
  return new Uint8Array(out);
};
const stubMap = () => { const added: any[] = []; const map: any = { added, addLayer(l: any) { added.push(l); return map; }, removeLayer(l: any) { const k = added.indexOf(l); if (k >= 0) added.splice(k, 1); } }; return map; };

describe('G: 地図・測量', () => {
  test('G-1 DM を地図に重ねる位置 (北と東を取り違えない)', async () => {
    const u8 = dmFile([E('E2', 2101, 1, 2, 2, 1), XY([0, 0], [100000, 0])]);
    GeoOverlay.map = stubMap();
    const item: any = { rec: { name: 'a.dm', file: new Blob([u8]) }, kind: 'dm', world: null, prj: null, tiff: null, on: true, layer: null, bounds: null, state: '', warn: false, url: null, crs: null };
    GeoOverlay.items = [item];
    await GeoOverlay.drawDm(item);
    const sw = Jpr.toLatLon(9, LLX, LLY), ne = Jpr.toLatLon(9, LLX + 1500, LLY + 2000);
    expect(item.bounds.getSouth()).toBeCloseTo(sw[0], 3);
    expect(item.bounds.getWest()).toBeCloseTo(sw[1], 3);
    expect(item.bounds.getNorth()).toBeCloseTo(ne[0], 3);
    expect(item.bounds.getEast()).toBeCloseTo(ne[1], 3);
    GeoOverlay.map = null; GeoOverlay.items = [];
  });
  test('G-4 DM の円弧は中間点を通る側', () => {
    const C = 5000, R = 1000;
    const on = (deg: number): [number, number] => [Math.round(C + R * Math.sin(deg * Math.PI / 180)), Math.round(C + R * Math.cos(deg * Math.PI / 180))];
    const cases = [[0, 90, 180], [180, 90, 0], [0, 45, 90], [90, 45, 0], [10, 180, 350], [350, 180, 10]];
    const { ents } = DmReader.read(dmFile(cases.flatMap((c, k) => [E('E4', 2101, k + 1, 2, 3, 1), XY(...c.map(on))])));
    const arcs = ents.filter(e => e instanceof CadArc) as CadArc[];
    expect(arcs.length).toBe(cases.length);
    arcs.forEach((a, k) => {
      const sa = a.startAngle(); let ea = a.endAngle(); if (ea <= sa) ea += 360;
      let m = cases[k][1]; while (m < sa) m += 360;
      expect(m <= ea).toBe(true);
    });
  });
  test('G-5 .prj で決まった系を、欄で選んだ系より先に使う', () => {
    GeoOverlay.zone = 8;
    expect(GeoOverlay.zoneFor({ kind: 'plane', zone: 9, label: '' } as any)).toBe(9);
    expect(GeoOverlay.zoneFor({ kind: 'plane', zone: null, label: '' } as any)).toBe(8);
    GeoOverlay.zone = null;
  });
  test('G-11 時刻・番号と値の CSV は段彩から始めない (両方の向きに並ぶ格子は段彩から)', () => {
    let b = 'time,ch,level\n'; for (let t = 0; t < 400; t++) b += (t * 10) + ',1,' + (3 + t / 100).toFixed(2) + '\n';
    expect(GridRead.xyzTwoAxes(b)).toBe(false);
    let g = ''; for (let n = 0; n < 5; n++) for (let e = 0; e < 3; e++) g += n * 5 + ' ' + e * 5 + ' ' + (n + e) + '\n';
    expect(GridRead.xyzTwoAxes(g)).toBe(true);
  });
  test('G-12 NODATA_value の無い ESRI ASCII グリッドは -9999 を値なしに', () => {
    const g = GridRead.parse('ncols 3\nnrows 2\nxllcorner 0\nyllcorner 0\ncellsize 5\n1 2 -9999\n3 4 5\n', 'asc');
    expect(g.zmin).toBe(1);
  });
  test('G-13 DM の年月の 1990 年代', () => {
    expect(dmYm('9603')).toMatch(/^1996 年 3 月/);
    expect(dmYm('1103')).toMatch(/^2011 年 3 月/);
  });
  test('G-14 先に頼んだ側がやめた読み取りを、後から頼んだ側に返さない', async () => {
    let s = '';
    for (let n = 0; n < 200; n++) for (let e = 0; e < 200; e++) s += (n * 5) + ' ' + (e * 5) + ' ' + (10 + n + e) + '\n';
    const parts: string[] = []; for (let k = 0; k < 20; k++) parts.push(s.slice(Math.floor(s.length * k / 20), Math.floor(s.length * (k + 1) / 20)));
    const f = new File(parts, 'g.xyz');
    let alive1 = true;
    const p1 = loadGrid(f, 'xyz', { alive: () => alive1 });
    alive1 = false;
    const p2 = loadGrid(f, 'xyz', { alive: () => true });
    await p1.catch(() => null);
    await expect(p2).resolves.toBeTruthy();
  });
});

// ---- A: 書庫 ------------------------------------------------------------------------------------
describe('A: 書庫', () => {
  test('A-8 古い GNU の tar ("ustar  ") の 345 バイト目を名前の前半にしない', async () => {
    const h = new Uint8Array(512);
    const put = (at: number, s: string) => { for (let i = 0; i < s.length; i++) h[at + i] = s.charCodeAt(i); };
    put(0, 'src/a.txt'); put(100, '0000644\0'); put(124, '00000000003\0'); put(136, '14000000000\0'); h[156] = 0x30;
    put(257, 'ustar  \0'); put(345, '15304424421\0');   // GNU の atime
    let sum = 0; for (let i = 0; i < 512; i++) sum += (i >= 148 && i < 156) ? 32 : h[i];
    put(148, sum.toString(8).padStart(6, '0') + '\0 ');
    const data = new Uint8Array(512); data.set([0x61, 0x62, 0x63]);
    const list = await listArchive(new File([h, data, new Uint8Array(1024)], 't.tar'), 'tar');
    expect(list.map(e => e.name)).toEqual(['src/a.txt']);
  });
});

// ---- F: Office・グラフ・一太郎 ----------------------------------------------------------------------
const parse = (s: string) => new DOMParser().parseFromString(s, 'application/xml');
describe('F: グラフ', () => {
  test('F-4 項目の軸の反転 (maxMin) と、値の軸の最小・最大', () => {
    const a = readDmlChart(parse(chartSpaceXml({ ...SAMPLE_BAR, barDir: 'bar' })), null)!;
    const rx = chartSpaceXml({ ...SAMPLE_BAR, barDir: 'bar' }).replace('<c:catAx><c:axId val="111"/><c:scaling><c:orientation val="minMax"/>', '<c:catAx><c:axId val="111"/><c:scaling><c:orientation val="maxMin"/>');
    const b = readDmlChart(parse(rx), null)!;
    expect(b.categories).toEqual(a.categories.slice().reverse());
    expect(b.series[0].values).toEqual(a.series[0].values.slice().reverse());
    const mx = chartSpaceXml({ kind: 'line', cats: ['a', 'b'], series: [{ name: 'A', values: [95, 96] }] }).replace('<c:valAx><c:axId val="222"/><c:scaling><c:orientation val="minMax"/>', '<c:valAx><c:axId val="222"/><c:scaling><c:orientation val="minMax"/><c:max val="200"/><c:min val="0"/>');
    const c = readDmlChart(parse(mx), null)!;
    expect([c.yMin, c.yMax]).toEqual([0, 200]);
    const svg = chartSvg(c, 400, 300);
    expect(svg).toContain('>200<');
    expect(svg).toContain('>0<');
  });
  test('F-5 積み上げの棒 + 折れ線: 折れ線は積み上げない', () => {
    const xml = chartSpaceXml({ kind: 'combo', grouping: 'stacked', cats: ['a', 'b'], series: [{ name: 'b1', values: [10, 10] }, { name: 'L1', values: [5, 5] }, { name: 'L2', values: [7, 7] }] })
      .replace('<c:lineChart><c:grouping val="stacked"/>', '<c:lineChart><c:grouping val="standard"/>');
    const c = readDmlChart(parse(xml), null)!;
    const svg = chartSvg(c, 400, 300);
    const ys = [...svg.matchAll(/polyline points="([^"]*)"/g)].map(m => Number(m[1].split(' ')[0].split(',')[1]));
    expect(ys.length).toBe(2);
    expect(ys[1]).toBeLessThan(ys[0]);   // 7 の線が 5 の線の少し上 (12 の高さではない)
    const ticks = [...svg.matchAll(/text-anchor="end" >([^<]*)</g)].map(m => m[1]);
    expect(ticks[ticks.length - 1]).toBe('10');
  });
  test('F-6 横の棒: 項目の中で系列 1 が下', () => {
    const c = readDmlChart(parse(chartSpaceXml({ ...SAMPLE_BAR, barDir: 'bar' })), null)!;
    const svg = chartSvg(c, 400, 300);
    const rects = [...svg.matchAll(/<rect x="[^"]*" y="([^"]*)" width="([^"]*)" height="[^"]*" fill="([^"]*)"\/>/g)].filter(m => m[2] !== '10').map(m => [m[0], m[1], m[3]]);
    const col0 = c.series[0].color, col1 = c.series[1].color;
    const y0 = rects.filter(m => m[2] === col0).map(m => Number(m[1]))[0], y1 = rects.filter(m => m[2] === col1).map(m => Number(m[1]))[0];
    expect(y0).toBeGreaterThan(y1);
  });
  test('F-7 散布図の X が文字なら 1, 2, 3…', () => {
    let s = chartSpaceXml({ kind: 'scatter', series: [{ name: 'S', xs: [1, 2, 3], values: [5, 6, 7] }] });
    s = s.replace(/<c:xVal>.*?<\/c:xVal>/, '<c:xVal><c:strRef><c:f>Sheet1!$A$2:$A$4</c:f><c:strCache><c:ptCount val="3"/><c:pt idx="0"><c:v>No.1</c:v></c:pt><c:pt idx="1"><c:v>No.2</c:v></c:pt><c:pt idx="2"><c:v>No.3</c:v></c:pt></c:strCache></c:strRef></c:xVal>');
    const c = readDmlChart(parse(s), null)!;
    expect(c.series[0].xs).toBeNull();
    expect((chartSvg(c, 400, 300).match(/width="6" height="6"/g) || []).length).toBe(3);
  });
  test('F-8 控えの値の無いグラフは「描けません」に回す', () => {
    const s = chartSpaceXml(SAMPLE_BAR).replace(/<c:numCache>.*?<\/c:numCache>/g, '').replace(/<c:strCache>.*?<\/c:strCache>/g, '');
    expect(readDmlChart(parse(s), null)).toBeNull();
  });
});

function wmf(records: number[][]) {
  const body: number[] = [];
  for (const r of records) { const size = 3 + (r.length - 1); body.push(size & 0xffff, size >>> 16, r[0], ...r.slice(1)); }
  const words = 9 + body.length;
  const b = new Uint8Array(48 + words * 2), v = new DataView(b.buffer);
  'METAFILE'.split('').forEach((c, i) => b[i] = c.charCodeAt(0));
  v.setUint32(32, 8, true); v.setUint32(36, 10000, true); v.setUint32(40, 10000, true);
  v.setUint16(48, 1, true); v.setUint16(50, 9, true); v.setUint16(52, 0x300, true); v.setUint32(54, words, true); v.setUint16(58, 2, true); v.setUint32(60, 8, true);
  body.forEach((w, i) => v.setUint16(66 + i * 2, w & 0xffff, true));
  return b;
}
const wbase = [[0x020b, 0, 0], [0x020c, 100, 100]];
describe('F: 一太郎', () => {
  test('F-11 CreatePalette は物の表の欄を使う', () => {
    const r = Jtd.wmfSvg(wmf([...wbase, [0x00f7, 0x0300, 1, 0, 0], [0x02fa, 0, 1, 0, 0x00ff, 0x0000], [0x012d, 1], [0x0214, 10, 10], [0x0213, 50, 50], [0]]))!;
    expect(r.svg.match(/<line[^>]*>/)![0]).toContain('#ff0000');
  });
  test('F-12 DEFAULT_CHARSET・字体なしの文字は Shift_JIS', () => {
    const str = [0xfa93, 0x7b96];   // 「日本」
    const font = (cs: number) => [0x02fb, 0xfff0, 0, 0, 0, 400, 0, (cs << 8) | 0, 0, 0, 0x0041, 0];
    for (const cs of [128, 1]) expect(Jtd.wmfSvg(wmf([...wbase, font(cs), [0x012d, 0], [0x0521, 4, ...str, 20, 10], [0]]))!.texts.join('')).toContain('日本');
    expect(Jtd.wmfSvg(wmf([...wbase, [0x0521, 4, ...str, 20, 10], [0]]))!.texts.join('')).toContain('日本');
  });
  test('F-13 入れ子の段落の頭のレコードで止まらない', () => {
    const m = 15000, per = 7 * m;
    const u = new Uint16Array(16 + per);
    for (let k = 0; k < m; k++) {
      const s = 16 + 3 * k, i = 16 + 3 * m + 4 * k + 3, T = i + 1 - s;
      u[s] = 28; u[s + 1] = 16; u[s + 2] = T;
      u[i - 3] = T; u[i - 2] = 0; u[i - 1] = 16; u[i] = 31;
    }
    const b = new Uint8Array(u.length * 2);
    for (let i = 0; i < u.length; i++) { b[i * 2] = u[i] >> 8; b[i * 2 + 1] = u[i] & 255; }
    'SsmgV.01'.split('').forEach((ch, i) => b[i] = ch.charCodeAt(0));
    'TextV.01'.split('').forEach((ch, i) => b[20 + i] = ch.charCodeAt(0));
    new DataView(b.buffer).setUint32(28, u.length - 16, false);
    const t0 = performance.now();
    Jtd.parse(b);
    expect(performance.now() - t0).toBeLessThan(1500);
  });
});
