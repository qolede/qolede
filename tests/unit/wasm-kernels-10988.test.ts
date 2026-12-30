// @vitest-environment happy-dom
// 【追加 0.10988】Visio のページを描く物にする計算 (rust/kernels の vsd_layout.rs: vsd_layout) が、0.10987 の TypeScript
// (tests/unit/ref/visio-10988/model.ts の layoutPage と theme.ts の themeColor・themeStyle) と同じ描く物を作るかを比べる。
// 乱数の図面 (セルの値: 数・空・Themed・色の書き方 (#abc・#AABBCC・RGB(…)・番号)・壊れた字・-0・NaN・Infinity、形の行 (MoveTo〜NURBSTo・
// PolylineTo・楕円・Rel…・InfiniteLine・知らない種類・Del)、継承 (マスター・マスターの図形・スタイルの連なりと輪)、文字 (改行・U+2028・
// U+FFFC とフィールド・制御文字・空白だけ・Character と Paragraph の行)、レイヤーの非表示、背景のページの連なりと輪、テーマと変化、
// 貼った画像、入れ子、物の数の上限) を KERNELS_FUZZ 個 (既定 400、種 KERNELS_SEED)。
// 見本 (KERNELS_VSD = .vsd の置き場、KERNELS_VSDX = .vsdx の置き場、; 区切り) があれば、そのままと値を書き換えたものも比べる。
// KERNELS_BENCH=1 なら見本の時間も比べる (2 なら見本ごとにも)。同じ図面を繰り返す時間は前の TS が有利 (読み直した図面では、読み + 描く物で
// 前と同じか速い: 700 図形の .vsd で 54 → 48 ms)。
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, test } from 'vitest';
import { layoutPage, packDoc } from '../../src/office-core/visio/model';
import type { VDoc, VMaster, VPage, VRow, VSection, VShape, VStyle } from '../../src/office-core/visio/model';
import type { VTheme } from '../../src/office-core/visio/theme';
import { readVsd } from '../../src/office-core/visio/vsd';
import { readVsdx } from '../../src/office-core/visio/vsdx';
import { readCfb } from '../../src/office-core/common/cfb';
import { openZip } from '../../src/office-core/common/prelude';
import * as Ref from './ref/visio-10988/model';

// happy-dom の XML の読みの補い (visio-3502.test.ts と同じ)
{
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

const N = Number(process.env.KERNELS_FUZZ || 400);
let seed = Number(process.env.KERNELS_SEED || 10988) >>> 0;
const rnd = (n: number) => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return n <= 0 ? 0 : Math.floor((seed / 4294967296) * n); };
const pick = <T>(a: readonly T[]): T => a[rnd(a.length)];
// 【変更】描画の指定を足した分 (線の端・矢印の形・文字の背景と飾りなど) は前の版に無い
const ADDED = new Set(['cap', 'compound', 'shape', 'bg', 'bgOpacity', 'vertical', 'tabStep', 'tabs', 'indent', 'space', 'bullet', 'deco', 'pos', 'scale', 'spacing', 'asian']);
function fp(v: unknown): string {
  const walk = (x: unknown): unknown => {
    if (x instanceof Uint8Array) return 'B' + x.length + ':' + x[0];
    if (typeof x === 'number') return Object.is(x, -0) ? '-0' : Number.isFinite(x) ? x : String(x);
    if (Array.isArray(x)) return x.map(walk);
    if (x && typeof x === 'object') { const o: Record<string, unknown> = {}; for (const [k, y] of Object.entries(x)) if (k !== 'paint' && !ADDED.has(k)) o[k] = walk(y);   /* 【変更 0.12324】1 色でない塗りは前の版に無い */ return o; }
    return x;
  };
  return JSON.stringify(walk(v));
}
const run = (f: typeof layoutPage, d: VDoc, p: VPage, max: number) => { try { return fp(f(d, p, { maxItems: max })); } catch (e) { return 'E:' + (e as Error).constructor.name + ':' + (e as Error).message; } };

// ---- 乱数の値 ----
const numS = () => pick(['0', '1', '-1', '0.5', '2', '3.25', '-0', '', ' 2 ', 'x', 'NaN', 'Infinity', '1e3', '0.0001', String(rnd(2000) / 100 - 5), String(rnd(20)), '1e-12', '100', '-2.5']);
const colorS = () => pick(['#abc', '#AABBCC', '#a1b2c3', '#12345', 'RGB(1, 300 ,3)', 'rgb( 10,20,30 )', 'RGB(1,2)', String(rnd(30)), '0', '7', ' 3 ', 'Themed', 'red', '', '#GGGGGG', '24', '1.5']);
const CELLS: [string, () => string][] = [
  ['Width', numS], ['Height', numS], ['PinX', numS], ['PinY', numS], ['LocPinX', numS], ['LocPinY', numS], ['Angle', numS],
  ['FlipX', () => pick(['0', '1', 'x'])], ['FlipY', () => pick(['0', '1'])],
  ['LineWeight', () => pick(['Themed', '0.01', '0.03', '', 'x', '-1', '0.002'])], ['LinePattern', () => pick(['0', '1', '2', '5', '9', '16', '17', '23', 'x', '1.5'])],
  ['LineColor', colorS], ['FillPattern', () => pick(['0', '1', '2', 'x'])], ['FillForegnd', colorS], ['FillForegndTrans', numS], ['LineColorTrans', numS],
  ['BeginArrow', () => pick(['0', '1', '4', ''])], ['EndArrow', () => pick(['0', '1', '13'])], ['BeginArrowSize', numS], ['EndArrowSize', numS],
  ['LayerMember', () => pick(['0', '1', '0;1', ' 1 , 2', '', ';', '3'])],
  ['ImgWidth', numS], ['ImgHeight', numS], ['ImgOffsetX', numS], ['ImgOffsetY', numS],
  ['QuickStyleLineColor', () => pick(['0', '2', '8', '9', '100', '103', '106', '107', '200', '204', '150', '-1', 'x', '1.5'])],
  ['QuickStyleLineMatrix', () => pick(['0', '1', '2', '3', '4', '100', '101', '103', '104', 'x', '1.5'])],
  ['QuickStyleFillColor', () => pick(['0', '1', '5', '100', '102', '206'])], ['QuickStyleFillMatrix', () => pick(['0', '1', '3', '100', '102'])],
  ['HideText', () => pick(['0', '1', ''])], ['TxtWidth', numS], ['TxtHeight', numS], ['TxtPinX', numS], ['TxtPinY', numS],
  ['TxtLocPinX', numS], ['TxtLocPinY', numS], ['TxtAngle', numS], ['VerticalAlign', numS],
  ['LeftMargin', numS], ['RightMargin', numS], ['TopMargin', numS], ['BottomMargin', numS],
];
function cells(n: number): Map<string, string> {
  const m = new Map<string, string>();
  for (let i = 0; i < n; i++) { const [k, f] = pick(CELLS); m.set(k, f()); }
  // 描く物に使わない名前 (詰めるときに落とす。似た名前も)
  if (!rnd(3)) m.set(pick(['User.Foo', 'Prop', 'LineWeightX', 'Txt', 'Width ', 'width', 'QuickStyleFillColorX', 'XY']), numS());
  return m;
}
const ROWS = ['MoveTo', 'LineTo', 'ArcTo', 'EllipticalArcTo', 'Ellipse', 'RelMoveTo', 'RelLineTo', 'RelEllipticalArcTo', 'RelCubBezTo', 'RelQuadBezTo',
  'PolylineTo', 'NURBSTo', 'SplineStart', 'SplineKnot', 'InfiniteLine', 'Junk', ''];
function nurbsS(): string {
  const a: string[] = [String(rnd(5)), String(rnd(5)), String(rnd(2)), String(rnd(2))];
  for (let i = rnd(6); i > 0; i--) a.push(numS() || '1', numS() || '0', String(rnd(4)), pick(['1', '0.5', '0', '-1']));
  return pick(['NURBS(' + a.join(', ') + ')', 'nurbs (' + a.join(';') + ') ', 'NURBS()', 'NURBS(1,2,x)', 'POLYLINE(1,2)']);
}
function polyS(): string {
  const a: string[] = [String(rnd(2)), String(rnd(2))];
  for (let i = rnd(8); i > 0; i--) a.push(String(rnd(100) / 10 - 2));
  return pick(['POLYLINE(' + a.join(',') + ')', 'polyline( ' + a.join(' ') + ' )', 'POLYLINE(', 'NURBS(1)']);
}
function geomRow(): VRow {
  const t = pick(ROWS);
  const c = new Map<string, string>();
  for (const k of ['X', 'Y', 'A', 'B', 'C', 'D']) if (rnd(6)) c.set(k, rnd(5) ? String(rnd(200) / 20 - 2) : numS());
  if (t === 'NURBSTo' && rnd(6)) c.set('E', nurbsS());
  if (t === 'PolylineTo' && rnd(6)) c.set('A', polyS());
  if (t === 'EllipticalArcTo' && rnd(2)) c.set('D', pick(['1', '0.5', '2', '0', 'x']));
  return { t, del: !rnd(15), cells: c };
}
function geomSec(ix: string): VSection {
  const rows = new Map<string, VRow>();
  for (let i = rnd(8); i > 0; i--) rows.set(pick(['1', '2', '3', '4', '5', '6', '7', '8', '10', '1.5', 'x']), geomRow());
  const c = new Map<string, string>();
  for (const k of ['NoFill', 'NoLine', 'NoShow']) if (!rnd(4)) c.set(k, pick(['0', '1', '']));
  return { n: 'Geometry', ix, del: !rnd(20), cells: c, rows };
}
function charSecs(m: Map<string, VSection>) {
  const one = rnd(2);
  const rowsOf = (kind: string) => {
    const c = new Map<string, string>();
    if (kind === 'Character') {
      if (rnd(2)) c.set('Size', pick(['0.1', '0.2', '', 'x', '0']));
      if (rnd(2)) c.set('Color', colorS());
      if (rnd(2)) c.set('Style', pick(['0', '1', '3', '7', '17', '-1', 'x', '2.9', '4294967297']));
      if (rnd(2)) c.set('Font', pick(['0', '1', '3', 'Arial', 'Themed', '', ' 1']));
    } else if (rnd(2)) c.set('HorzAlign', pick(['0', '1', '2', 'x']));
    return c;
  };
  for (const kind of ['Character', 'Paragraph']) {
    if (!rnd(3)) continue;
    if (one) {
      const rows = new Map<string, VRow>();
      for (let i = rnd(3); i >= 0; i--) rows.set(String(rnd(3)), { t: '', del: !rnd(10), cells: rowsOf(kind) });
      m.set(kind + ':', { n: kind, ix: '', del: false, cells: new Map(), rows });
    } else {
      for (let i = rnd(3); i >= 0; i--) { const ix = String(rnd(3)); m.set(kind + ':' + ix, { n: kind, ix, del: !rnd(10), cells: rowsOf(kind), rows: new Map() }); }
    }
  }
}
function textRuns() {
  if (!rnd(3)) return null;
  const out = [];
  for (let i = rnd(4); i >= 0; i--) out.push({
    text: pick(['abc', 'Hello\r\nWorld', 'a\rb\nc', '\u2028x\u2029', ' ', '', '\uFFFC', 'x\uFFFCy\uFFFC', '\u0001\u0007ab\u000Bc\u001F', 'タブ\tあり', '\uD800', '\n\n', '日本語']),
    cp: String(rnd(3)), pp: String(rnd(3)),
  });
  return out;
}
function mkShape(depth: number, masters: number[]): VShape {
  const sections = new Map<string, VSection>();
  for (let i = rnd(3); i > 0; i--) { const ix = pick(['0', '1', '2', '10', '1.5', 'a']); sections.set('Geometry:' + ix, geomSec(ix)); }
  // 描く物に使わない区画・鍵と名前の食い違う区画
  if (!rnd(4)) sections.set(pick(['User:', 'Connection:', 'Geo:1', 'Character', 'Prop:x']), { ...geomSec('1'), n: pick(['User', 'Geometry', 'Connection', 'Character']) });
  if (rnd(2)) charSecs(sections);
  const children: VShape[] = [];
  if (depth < 3 && !rnd(4)) for (let i = rnd(4); i > 0; i--) children.push(mkShape(depth + 1, masters));
  const s: VShape = {
    id: rnd(20), type: pick(['Shape', 'Shape', 'Group', 'Guide', 'Foreign']),
    master: rnd(3) ? null : (masters.length && rnd(4) ? pick(masters) : rnd(10)),
    masterShape: rnd(3) ? null : rnd(6),
    lineStyle: rnd(2) ? null : rnd(6), fillStyle: rnd(2) ? null : rnd(6), textStyle: rnd(2) ? null : rnd(6),
    cells: cells(rnd(14)), sections, text: textRuns(), children,
    foreign: rnd(8) ? null : { bytes: new Uint8Array([rnd(256), 1, 2]), kind: pick(['png', 'emf']) },
  };
  if (!rnd(5)) s.geomOwn = !!rnd(2);
  if (!rnd(4)) s.fields = Array.from({ length: rnd(3) }, () => pick(['F1', '', '値', '12']));
  return s;
}
function mkTheme(): VTheme | null {
  if (rnd(3)) return null;
  const col = () => rnd(8) ? '#' + rnd(0x1000000).toString(16).padStart(6, '0').toUpperCase() : pick(['#abc', '', 'zz']);
  return {
    colors: Array.from({ length: pick([9, 9, 3, 0]) }, () => rnd(10) ? col() : null),
    variations: Array.from({ length: rnd(4) }, () => Array.from({ length: pick([7, 7, 3]) }, col)),
    fills: Array.from({ length: rnd(4) }, () => ({ color: rnd(4) ? col() : null, ph: !!rnd(2), tint: pick([1, 1, 0.5, 1.2, 0]), shade: pick([1, 0.75, 1.5, NaN]) })),
    lines: Array.from({ length: rnd(4) }, () => ({ color: rnd(4) ? col() : null, ph: !!rnd(2), tint: pick([1, 0.4]), shade: pick([1, 0.9]), w: pick([9525, 12700, 0, 38100]) })),
    varStyles: Array.from({ length: rnd(3) }, () => Array.from({ length: rnd(5) }, () => ({ fill: rnd(5), line: rnd(5) }))),
  };
}
function mkDoc(): VDoc {
  const masters = new Map<number, VMaster>();
  const mids = Array.from({ length: rnd(4) }, () => rnd(8));
  for (const id of mids) {
    const shapes = Array.from({ length: rnd(3) + (rnd(2) ? 0 : 1) }, () => mkShape(1, []));
    const byId = new Map<number, VShape>();
    shapes.forEach((s, i) => byId.set(rnd(3) ? i : s.id, s));
    masters.set(id, { id: rnd(5) ? id : id + 1, name: 'M', shapes, byId });
  }
  const styles = new Map<number, VStyle>();
  for (let i = rnd(6); i > 0; i--) {
    const id = rnd(6);
    const sections = new Map<string, VSection>();
    if (rnd(2)) charSecs(sections);
    styles.set(id, { id, lineStyle: rnd(2) ? null : rnd(6), fillStyle: rnd(2) ? null : rnd(6), textStyle: rnd(2) ? null : rnd(6), cells: cells(rnd(6)), sections });
  }
  const pages: VPage[] = [];
  for (let i = rnd(3) + 1; i > 0; i--) {
    const sections = new Map<string, VSection>();
    if (rnd(2)) {
      const rows = new Map<string, VRow>();
      for (let j = rnd(4); j > 0; j--) rows.set(String(rnd(4)), { t: '', del: false, cells: new Map([['Visible', pick(['0', '1', ''])]]) });
      sections.set('Layer:', { n: 'Layer', ix: '', del: false, cells: new Map(), rows });
    }
    const pc = new Map<string, string>();
    for (const k of ['PageScale', 'DrawingScale', 'PageWidth', 'PageHeight', 'VariationColorIndex', 'VariationStyleIndex']) if (rnd(2)) pc.set(k, pick(['1', '0', '2', '0.5', '-1', 'x', '3', '64', '1.5', '']));
    pages.push({ id: rnd(5), name: 'P' + i, background: !rnd(3), backPage: rnd(2) ? null : rnd(5), cells: pc, sections, shapes: Array.from({ length: rnd(6) }, () => mkShape(0, mids)) });
  }
  // 同じ図形を 2 か所から指す (物の同一)
  if (pages[0].shapes.length && !rnd(4)) pages[pages.length - 1].shapes.push(pages[0].shapes[0]);
  const colors: string[] = [];
  for (let i = rnd(30); i > 0; i--) colors[rnd(30)] = rnd(5) ? '#' + rnd(0x1000000).toString(16).padStart(6, '0') : '';
  const fonts = new Map<number, string>();
  for (let i = rnd(4); i > 0; i--) fonts.set(rnd(4), pick(['Arial', 'ＭＳ ゴシック', '', 'Themed']));
  return { pages, masters, styles, colors, fonts, theme: mkTheme() };
}

// ---- 見本 ----
async function samples(): Promise<[string, VDoc][]> {
  const out: [string, VDoc][] = [];
  for (const d of (process.env.KERNELS_VSD || '').split(';').filter(Boolean)) for (const n of fs.readdirSync(d).filter(n => /\.vs[dst]$/i.test(n)).sort()) {
    const b = fs.readFileSync(path.join(d, n));
    try {
      const vd = readCfb(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength)).stream('VisioDocument');
      if (vd) out.push([n, readVsd(vd).doc]);
    } catch { /* 読めない */ }
  }
  for (const d of (process.env.KERNELS_VSDX || '').split(';').filter(Boolean)) for (const n of fs.readdirSync(d).filter(n => /\.vs[dst]x$/i.test(n)).sort()) {
    const b = fs.readFileSync(path.join(d, n));
    try {
      const z = await openZip(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer);
      out.push([n, (await readVsdx(z)).doc]);
    } catch { /* 読めない */ }
  }
  return out;
}
/** 見本の値を少し書き換える */
function mutate(doc: VDoc) {
  const all: VShape[] = [];
  const walk = (s: VShape) => { all.push(s); s.children.forEach(walk); };
  doc.pages.forEach(p => p.shapes.forEach(walk));
  for (const m of doc.masters.values()) m.shapes.forEach(walk);
  for (let i = rnd(20) + 1; i > 0 && all.length; i--) {
    const s = pick(all);
    switch (rnd(4)) {
      case 0: { const [k, f] = pick(CELLS); s.cells.set(k, f()); break; }
      case 1: { const g = [...s.sections.values()].filter(x => x.n === 'Geometry'); if (g.length) { const sec = pick(g); sec.rows.set(pick(['1', '2', '3', '9']), geomRow()); } break; }
      case 2: s.text = textRuns(); break;
      default: s.sections.set('Geometry:7', geomSec('7'));
    }
  }
}

describe('Visio のページを描く物に (vsd_layout.rs と 0.10987 の TypeScript)', () => {
  test('乱数の図面', { timeout: 600000 }, () => {
    let pages = 0, items = 0;
    for (let i = 0; i < N; i++) {
      const d = mkDoc();
      for (const p of d.pages) {
        const max = pick([100000, 100000, 3, 1, 0]);
        const a = run(layoutPage, d, p, max), r = run(Ref.layoutPage as typeof layoutPage, d, p, max);
        if (a !== r) { console.log('違い', i, '\n新', a.slice(0, 3000), '\n前', r.slice(0, 3000)); expect(a).toBe(r); }
        pages++; if (a.startsWith('{')) items += (JSON.parse(a).items as unknown[]).length;
      }
      // 図面に無いページ (前の TS と同じく描ける)
      if (!rnd(8)) { const p = mkDoc().pages[0]; const a = run(layoutPage, d, p, 1000), r = run(Ref.layoutPage as typeof layoutPage, d, p, 1000); expect(a).toBe(r); }
    }
    console.log(`visio layout fuzz: 図面 ${N} 個、ページ ${pages}、描く物 ${items}`);
  });
  test('見本と書き換えたもの', { timeout: 600000 }, async () => {
    const list = await samples();
    if (!list.length) return;
    let pages = 0, tA = Infinity, tR = Infinity;
    for (const [n, d] of list) {
      for (const p of d.pages) {
        const a = run(layoutPage, d, p, 100000), r = run(Ref.layoutPage as typeof layoutPage, d, p, 100000);
        if (a !== r) console.log('違い', n, p.name);
        expect(a).toBe(r);
        pages++;
      }
    }
    if (process.env.KERNELS_BENCH) {
      for (let k = 0; k < 5; k++) {
        let t = performance.now();
        for (const [, d] of list) for (const p of d.pages) Ref.layoutPage(d, p, { maxItems: 100000 });
        tR = Math.min(tR, performance.now() - t);
        t = performance.now();
        for (const [, d0] of list) { const d = { ...d0 }; for (const p of d.pages) layoutPage(d, p, { maxItems: 100000 }); }
        tA = Math.min(tA, performance.now() - t);
      }
      let tC = Infinity;
      for (let k = 0; k < 5; k++) {
        const t = performance.now();
        for (const [, d] of list) for (const p of d.pages) layoutPage(d, p, { maxItems: 100000 });
        tC = Math.min(tC, performance.now() - t);
      }
      let tP = Infinity;
      for (let k = 0; k < 5; k++) { const t = performance.now(); for (const [, d] of list) packDoc(d, d.pages[0]); tP = Math.min(tP, performance.now() - t); }
      console.log(`visio layout 詰める時間 ${tP.toFixed(1)} ms`);
      if (process.env.KERNELS_BENCH === '2') for (const [n, d] of list) {
        const tm = (f: () => void) => { let b = Infinity; for (let k = 0; k < 5; k++) { const t = performance.now(); f(); b = Math.min(b, performance.now() - t); } return b; };
        const pk = packDoc(d, d.pages[0]);
        console.log(n, 'nums', pk.nums.length, 'chars', pk.strs.length, '詰め', tm(() => packDoc(d, d.pages[0])).toFixed(2), '前', tm(() => { for (const p of d.pages) Ref.layoutPage(d, p, { maxItems: 100000 }); }).toFixed(2), '今', tm(() => { const e = { ...d }; for (const p of e.pages) layoutPage(e, p, { maxItems: 100000 }); }).toFixed(2), 'ページ', d.pages.length);
      }
      console.log(`visio layout 時間: 前 ${tR.toFixed(1)} ms、今 ${tA.toFixed(1)} ms (詰め直しを含む)、${tC.toFixed(1)} ms (詰めた物を使い回す)`);
    }
    let muts = 0;
    for (let k = 0; k < 3; k++) for (const [n, d0] of await samples()) {
      mutate(d0);
      for (const p of d0.pages) {
        const a = run(layoutPage, d0, p, 100000), r = run(Ref.layoutPage as typeof layoutPage, d0, p, 100000);
        if (a !== r) console.log('違い (書き換え)', n, p.name);
        expect(a).toBe(r);
        muts++;
      }
    }
    console.log(`visio layout 見本: ${list.length} 個、ページ ${pages}、書き換え ${muts}`);
  });
});
