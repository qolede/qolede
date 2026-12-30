// @vitest-environment happy-dom
// 【追加 0.10986】Visio の .vsdx の XML の部品の読み (rust/kernels の vsdx_doc.rs: vsdx_part・vsdx_bytes) が、0.10985 の TypeScript
// (tests/unit/ref/visio-10986/vsdx.ts の readVsdx) と同じ模型・知らせ・例外を作るかを比べる。
// 乱数の図面 (スタイル・色・書体・マスター・ページ・シートのセルと Section・Row (Del・IX と N の鍵・同じ鍵の重なり・NURBS と POLYLINE の式・
// Inh・空の式)・入れ子の図形・文字の cp・pp・fld・CDATA・貼った画像 (関係・base64・壊れた base64)・整数でない ID・-0・上限を超える図形の数) を
// KERNELS_FUZZ 個 (既定 400、種 KERNELS_SEED)。見本 (KERNELS_VSDX = .vsdx の置き場、; 区切り) があれば、そのままと XML を書き換えたもの・切ったものも比べる。
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { describe, test, vi } from 'vitest';
import { openZip, parseXml } from '../../src/office-core/common/prelude';
import type { OfficeZip } from '../../src/office-core/common/prelude';

vi.mock('../../src/common/limits', async (orig) => ({ ...(await orig<object>()), VISIO_SHAPES: 60, VISIO_MASTERS: 3, VISIO_PAGES: 3 }));
const { readVsdx } = await import('../../src/office-core/visio/vsdx');
const Ref = await import('./ref/visio-10986/vsdx');

// happy-dom の XML の読みの補い (visio-3502.test.ts と同じ。接頭辞つきの属性の名前空間と localName、単引用符の XML 宣言)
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
let seed = Number(process.env.KERNELS_SEED || 10986) >>> 0;
const rnd = (n: number) => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return n <= 0 ? 0 : Math.floor((seed / 4294967296) * n); };
const pick = <T>(a: T[]): T => a[rnd(a.length)];
const hex = (a: ArrayBufferView) => crypto.createHash('sha256').update(new Uint8Array(a.buffer, a.byteOffset, a.byteLength)).digest('hex').slice(0, 16) + ':' + a.byteLength;
function fp(v: unknown): string {
  const walk = (x: unknown): unknown => {
    if (ArrayBuffer.isView(x)) return hex(x);
    if (typeof x === 'number') return Object.is(x, -0) ? '-0' : Number.isFinite(x) ? x : String(x);
    if (x instanceof Map) return ['M', [...x.entries()].map(([k, y]) => [walk(k), walk(y)])];
    if (Array.isArray(x)) return ['A', x.length, Object.entries(x).map(([k, y]) => [k, walk(y)])];   // 疎な配列 (色の表) も
    if (x && typeof x === 'object') { const o: Record<string, unknown> = {}; for (const [k, y] of Object.entries(x)) o[k] = walk(y); return o; }
    return x;
  };
  return JSON.stringify(walk(v));
}
async function run(f: (z: OfficeZip) => Promise<unknown>, z: OfficeZip): Promise<string> {
  try { return fp(await f(z)); } catch (e) { return 'E:' + (e as Error).constructor.name + ':' + (e as Error).message; }
}
/** 部品の名前 → 字・バイトの器 */
function memZip(parts: Map<string, string | Uint8Array>): OfficeZip {
  const norm = (n: string) => n.replace(/^\/+/, '').toLowerCase();
  const m = new Map([...parts].map(([k, v]) => [norm(k), v]));
  const z: OfficeZip = {
    has: n => m.has(norm(n)), names: () => [...parts.keys()], size: () => 0,
    async bytes(n) { const v = m.get(norm(n)); return v === undefined ? null : typeof v === 'string' ? new TextEncoder().encode(v) : v; },
    async text(n) { const v = m.get(norm(n)); return v === undefined ? null : typeof v === 'string' ? v : new TextDecoder().decode(v); },
    async xml(n) { const t = await z.text(n); return t === null ? null : parseXml(t, n); },
  };
  return z;
}
async function same(z: OfficeZip, label: string) {
  const a = await run(readVsdx, z), r = await run(Ref.readVsdx, z);
  if (a !== r) {
    let i = 0; while (i < a.length && a[i] === r[i]) i++;
    throw new Error(`${label}: 違い @${i}\n新: ${a.slice(Math.max(0, i - 300), i + 200)}\n前: ${r.slice(Math.max(0, i - 300), i + 200)}`);
  }
  return a;
}

const NS = "xmlns='http://schemas.microsoft.com/office/visio/2012/main' xmlns:r='http://schemas.openxmlformats.org/officeDocument/2006/relationships'";
const V = 'http://schemas.microsoft.com/visio/2010/relationships/';
const rels = (items: [string, string, string][]) => '<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
  items.map(([id, type, t]) => '<Relationship Id="' + id + '" Type="' + type + '" Target="' + t + '"/>').join('') + '</Relationships>';
const esc = (s: string) => s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('\'', '&apos;');
const num = () => pick(['1', '0', '-0', '2.5', ' 3 ', '', 'x', '1e3', '0x10', '-7', '4294967296', '1.0', 'Infinity']);
const attr = (n: string, v = num()) => rnd(3) ? ` ${n}='${esc(v)}'` : '';
const NAMES = ['PinX', 'PinY', 'Width', 'Height', 'LineColor', 'X', 'Y', 'A', 'E', 'NoFill', ''];
function cellXml(): string {
  const n = rnd(12) ? ` N='${pick(NAMES)}'` : '';
  const v = rnd(4) ? ` V='${esc(pick(['1', '0.5', '#FF0000', 'THEMEVAL()', '', 'a<b']))}'` : '';
  const f = rnd(3) === 0 ? ` F='${esc(pick(['Inh', 'No Formula', '', 'NURBS(1,2,3)', ' polyline (0, 1)', '\u3000NURBS (1)', 'NURBSX(1)', 'Sum(1)', 'ＮURBS(1)']))}'` : '';
  return `<Cell${n}${v}${f}/>`;
}
function sheetXml(): string {
  let s = '';
  for (let i = rnd(4); i > 0; i--) s += cellXml();
  for (let i = rnd(3); i > 0; i--) {
    s += `<Section${rnd(5) ? ` N='${pick(['Geometry', 'Character', 'Paragraph', ''])}'` : ''}${attr('IX', pick(['0', '1', '']))}${rnd(4) === 0 ? ` Del='${pick(['1', '0', 'true'])}'` : ''}>`;
    for (let j = rnd(5); j > 0; j--) {
      if (rnd(4) === 0) { s += cellXml(); continue; }
      if (rnd(10) === 0) { s += '<Other/>'; continue; }
      s += `<Row${rnd(3) ? ` T='${pick(['MoveTo', 'LineTo', 'NURBSTo', ''])}'` : ''}${attr('IX', pick(['1', '2', '1']))}${attr('N', pick(['a', 'b']))}${rnd(6) === 0 ? " Del='1'" : ''}>`;
      for (let k = rnd(4); k > 0; k--) s += rnd(8) ? cellXml() : '<X/>';
      s += '</Row>';
    }
    s += '</Section>';
  }
  return s;
}
function textXml(): string {
  const parts = ['a', 'b c', '', '<cp IX=\'1\'/>', '<pp IX=\'2\'/>', '<cp/>', '<fld>F1</fld>', '<fld></fld>', '<![CDATA[cd]]>', '<x>in<cp IX=\'3\'/>ner</x>', '&amp;'];
  let s = '<Text>';
  for (let i = rnd(6); i > 0; i--) s += pick(parts);
  return s + '</Text>';
}
function shapeXml(depth: number): string {
  let s = `<Shape${attr('ID', pick(['1', '2', '-0', '3.5', '', '7', '1e2']))}${attr('Type', pick(['Group', 'Shape', '', 'Foreign']))}${attr('Master')}${attr('MasterShape')}${attr('LineStyle')}${attr('FillStyle')}${attr('TextStyle')}>`;
  s += sheetXml();
  if (rnd(3) === 0) s += textXml();
  if (rnd(5) === 0) {
    s += `<ForeignData${rnd(2) ? ` ForeignType='${pick(['EnhMetaFile', 'MetaFile', 'Bitmap'])}'` : ''}>`;
    s += pick([`<Rel r:id='rImg'/>`, `<Rel r:id='rMissing'/>`, '<Rel/>', '', '']);
    s += pick(['iVBORw0KGgoAAAANSUhEUg==', ' AQID BA== ', 'A', 'AB=C', 'AQ', '***', '', '\n  AQIDBAU=\n', 'AQIDBA==', 'AQIDBA=']);
    s += '</ForeignData>';
  }
  if (depth < 3 && rnd(3) === 0) { s += '<Shapes>'; for (let i = 1 + rnd(3); i > 0; i--) s += shapeXml(depth + 1); s += '</Shapes>'; }
  return s + '</Shape>';
}
function shapesXml(root: string): string {
  let s = `<${root} ${NS}>`;
  if (rnd(8)) { s += '<Shapes>'; for (let i = rnd(6); i > 0; i--) s += rnd(10) ? shapeXml(0) : '<NotShape/>'; s += '</Shapes>'; }
  return s + `</${root}>`;
}
function synth(): Map<string, string | Uint8Array> {
  const p = new Map<string, string | Uint8Array>();
  p.set('_rels/.rels', rels([['rId1', V + 'document', 'visio/document.xml']]));
  let doc = `<VisioDocument ${NS}>`;
  if (rnd(4)) { doc += '<Colors>'; for (let i = rnd(5); i > 0; i--) doc += `<ColorEntry${attr('IX', pick(['0', '24', '-1', '4096', '4095', '2', '1.5']))}${attr('RGB', pick(['#123456', '', '#FF0000']))}/>`; doc += '</Colors>'; }
  if (rnd(4)) { doc += '<FaceNames>'; for (let i = rnd(4); i > 0; i--) doc += `<FaceName${attr('ID', pick(['1', '', 'x', '3']))}${attr('NameU', pick(['Arial', '', 'ＭＳ ゴシック']))}${attr('Name', pick(['Meiryo', '']))}/>`; doc += '</FaceNames>'; }
  if (rnd(4)) { doc += '<StyleSheets>'; for (let i = rnd(4); i > 0; i--) doc += `<StyleSheet${attr('ID', pick(['0', '1', '1', 'x', '']))}${attr('LineStyle')}${attr('FillStyle')}${attr('TextStyle')}>${sheetXml()}</StyleSheet>`; doc += '</StyleSheets>'; }
  p.set('visio/document.xml', doc + '</VisioDocument>');
  const dr: [string, string, string][] = [];
  if (rnd(10)) dr.push(['rP', V + 'pages', 'pages/pages.xml']);
  if (rnd(3)) dr.push(['rM', V + 'masters', 'masters/masters.xml']);
  p.set('visio/_rels/document.xml.rels', rels(dr));
  let ms = `<Masters ${NS}>`;
  const mr: [string, string, string][] = [];
  for (let i = rnd(6); i > 0; i--) {
    ms += `<Master${attr('ID', pick([String(i), 'x', '', '-0']))}${attr('NameU', pick(['箱', '']))}${attr('Name', pick(['Box', '']))}>${rnd(6) ? `<Rel r:id='m${i}'/>` : ''}</Master>`;
    mr.push(['m' + i, V + 'master', 'master' + i + '.xml']);
    p.set('visio/masters/master' + i + '.xml', shapesXml('MasterContents'));
  }
  p.set('visio/masters/masters.xml', ms + '</Masters>');
  p.set('visio/masters/_rels/masters.xml.rels', rels(mr));
  let ps = `<Pages ${NS}>`;
  const pr: [string, string, string][] = [];
  for (let i = rnd(6); i > 0; i--) {
    ps += `<Page${attr('ID', pick([String(i), 'x', '', '0']))}${attr('Name', pick(['一枚目', '']))}${attr('NameU', pick(['P', '']))}${attr('Background', pick(['1', '0', 'true']))}${attr('BackPage')}>`;
    if (rnd(2)) ps += `<PageSheet>${sheetXml()}</PageSheet>`;
    if (rnd(6)) ps += `<Rel r:id='p${i}'/>`;
    ps += '</Page>';
    pr.push(['p' + i, V + 'page', 'page' + i + '.xml']);
    const prt = 'visio/pages/page' + i + '.xml';
    p.set(prt, shapesXml('PageContents'));
    p.set('visio/pages/_rels/page' + i + '.xml.rels', rels(rnd(2) ? [['rImg', V + 'image', '../media/image1.png']] : [['rImg', V + 'image', '../media/x.emf']]));
  }
  p.set('visio/pages/pages.xml', ps + '</Pages>');
  p.set('visio/pages/_rels/pages.xml.rels', rels(pr));
  p.set('visio/media/image1.png', Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3));
  if (rnd(2)) p.set('visio/media/x.emf', Uint8Array.of(1, 0, 0, 0));
  return p;
}
/** 見本の XML の部品を書き換える (数字・属性の値・切り詰め) */
function mutate(t: string): string {
  let s = t;
  for (let k = 1 + rnd(4); k > 0; k--) {
    const at = rnd(s.length);
    const op = rnd(5);
    if (op === 0) s = s.slice(0, at) + String(rnd(10)) + s.slice(at + 1);
    else if (op === 1) { const i = s.indexOf('>', at); if (i >= 0) s = s.slice(0, i + 1) + pick(['<Cell N="PinX" V="-0"/>', '<Shape ID="5"><Text>t<cp IX="1"/>u</Text></Shape>', '<Row T="NURBSTo"><Cell N="E" F="NURBS(1,2)"/></Row>', '<ForeignData>AQID</ForeignData>']) + s.slice(i + 1); }
    else if (op === 2) s = s.slice(0, at) + s.slice(at + 1 + rnd(20));
    else if (op === 3) s = s.replace(pick([/ID='?"?\d+/, /NameU=/, /IX="\d+"/, /V="[^"]*"/]), pick(['ID="x', 'Name=', 'IX=""', 'V=""']));
    else s = s.slice(0, at);
  }
  return s;
}
async function samples(): Promise<[string, Map<string, string | Uint8Array>][]> {
  const dirs = (process.env.KERNELS_VSDX || '').split(';').filter(Boolean), out: [string, Map<string, string | Uint8Array>][] = [];
  for (const d of dirs) for (const n of fs.readdirSync(d).filter(n => /\.vs[dst]x$/i.test(n)).sort()) {
    const b = fs.readFileSync(path.join(d, n));
    try {
      const z = await openZip(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer);
      const m = new Map<string, string | Uint8Array>();
      for (const nm of z.names()) { const v = await z.bytes(nm); if (v) m.set(nm, /\.(xml|rels)$/i.test(nm) ? new TextDecoder().decode(v) : v); }
      out.push([n, m]);
    } catch { /* ZIP でない */ }
  }
  return out;
}

describe('Visio の .vsdx の読み: 部品と 0.10985 の TS', () => {
  test('乱数の図面', { timeout: 600000 }, async () => {
    const kinds: Record<string, number> = {};
    for (let i = 0; i < N; i++) {
      const s = await same(memZip(synth()), `#${i}`);
      const k = s.startsWith('E:') ? s.slice(0, 40) : 'ok'; kinds[k] = (kinds[k] || 0) + 1;
    }
    console.log('乱数', N, kinds);
  });
  test('見本と書き換えたもの', { timeout: 600000 }, async () => {
    const all = await samples();
    if (!all.length) return;
    const kinds: Record<string, number> = {};
    for (const [n, m] of all) {
      const s = await same(memZip(m), n); const k = s.startsWith('E:') ? s.slice(0, 40) : 'ok'; kinds[k] = (kinds[k] || 0) + 1;
      for (let j = 0; j < 8; j++) {
        const c = new Map(m);
        const xs = [...c.keys()].filter(k2 => /\.xml$/i.test(k2));
        for (let q = 1 + rnd(2); q > 0 && xs.length; q--) { const k2 = pick(xs); c.set(k2, mutate(c.get(k2) as string)); }
        const t = await same(memZip(c), `${n} 書き換え ${j}`); const kk = t.startsWith('E:') ? t.slice(0, 40) : 'ok'; kinds[kk] = (kinds[kk] || 0) + 1;
      }
    }
    console.log('見本', all.length, kinds);
  });
});
