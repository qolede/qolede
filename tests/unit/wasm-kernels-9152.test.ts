// @vitest-environment happy-dom
// 【追加 0.9152】JPGIS の XML の形 (inner・attrOf・nums・plain と正規表現)・ESRI ASCII グリッドの見出し・向きのそろえ (normalize)・形の見分け (sniff) を
// rust/kernels の grid.rs (grid_parse・grid_xyz_sniff の mode 2・3) に移したものが、0.9151 の TypeScript (tests/unit/ref/grid-read-9151-ts.ts に凍結) と
// 同じ結果を返すかを比べる。崩した XML・見出し (印の抜け・接頭辞・JS の空白・引用符・サロゲートの対・4000 字の窓の境目など) と、
// バイト列のまま読む道 (parseGridBytes: UTF-8 なら文字にしない、BOM 2 つまで、壊れた UTF-8 は文字にしてから) も比べる。
// 対になっていないサロゲートは入れない (ファイルを TextDecoder で読んだ文字には無い。部品へは U+FFFD として渡る)。
// 回数は KERNELS_FUZZ (既定 1500)、種は KERNELS_SEED。KERNELS_GRID=フォルダー (; 区切り) で実物も比べる (見本はリポジトリに入れない)。
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, test } from 'vitest';
import { GridRead } from '../../src/app/formats/geo/grid-read';
import type { GridKind } from '../../src/app/formats/geo/grid-read';
import { parseGridBytes } from '../../src/app/formats/geo/grid-view';
import { decodeMetaXmlBytes } from '../../src/app/delivery/file-kinds';
import * as Ref from './ref/grid-read-9151-ts';

const N = Number(process.env.KERNELS_FUZZ || 1500);
let seed = Number(process.env.KERNELS_SEED || 9152) >>> 0;
const rnd = (n: number) => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return n <= 0 ? 0 : Math.floor((seed / 4294967296) * n); };
const pick = <T>(a: readonly T[]): T => a[rnd(a.length)];
function run<T>(f: () => T): T | { error: string } {
  try { return f(); } catch (e) { return { error: (e as Error).name + ': ' + (e as Error).message }; }
}
const cmp = (a: unknown, b: unknown, what: string) => expect(a, what).toEqual(b);

const WS = [' ', ' ', '\t', '\n', '\r\n', '\u3000', '\u00a0', '\u2028', '\ufeff', '\u000b', '\u200b'];
const PFX = ['gml:', 'gml:', 'gml:', '', 'a.b-c:', 'x_1:', ':', 'g ml:', 'gml::'];
const NUMV = ['0', '1', '2', '-1', '0.5', '1e1', '0x2', ' 3 ', '', 'a', '１', '2,3', '1 2 3', '4<b/>5', 'NaN', 'Infinity', '9007199254740993', '1e300'];
const ORDERS = ['+x-y', '+x+y', '-x+y', '-x-y', '+y+x', '+y-x', '-y-x', '+X-Y', ' +x -y ', '+x\u3000-y', 'x+y', '+x+x', '+x-y+', '', '+x−y', '+ｘ-y'];
const EMOJI = '\u{2000B}';
/** 崩すときに切れたサロゲートの対は U+FFFD に (TextDecoder で読んだ文字と同じく、対になっていないサロゲートは無い) */
const wellFormed = (s: string) => s.replace(/[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g, '\ufffd');

/** 印・属性・空白を揺らした JPGIS の格子 */
function jpgisText(): string {
  const nx = 1 + rnd(5), ny = 1 + rnd(5);
  const lo = [rnd(3), rnd(3)];
  const p = () => rnd(10) ? 'gml:' : pick(PFX);
  const sp = () => rnd(8) ? ' ' : pick(WS);
  const q = () => rnd(5) ? '"' : "'";
  const num = (v: number) => rnd(30) ? String(v) : pick(NUMV);
  const el = (name: string, body: string, attrs = '') => { const pf = p(); return rnd(80) === 0 ? `<${pf}${name}${attrs}/>` : `<${pf}${name}${attrs}>${body}</${rnd(40) ? pf : p()}${name}${rnd(10) ? '' : sp()}>`; };
  const attr = (n: string, v: string) => `${sp()}${rnd(6) ? '' : pick(['xlink:', 'gml:', 'a:'])}${n}${rnd(6) ? '' : sp()}=${rnd(6) ? '' : sp()}${q()}${v}${q()}`;
  const srs = pick(['fguuid:jgd2011.bl', 'EPSG:6677', 'EPSG:6668', '', 'JGD2011 / (X,Y)', 'urn:ogc:def:crs:EPSG::4612', 'TOKYO']);
  const low = el('low', `${num(lo[0])}${sp()}${num(lo[1])}`), high = el('high', `${num(lo[0] + nx - 1)}${sp()}${num(lo[1] + ny - 1)}`);
  const env = el('GridEnvelope', (rnd(8) ? low + high : high + low));
  const rect = rnd(3) === 0;
  const pad = rnd(6) === 0 ? pick(['x'.repeat(3990 + rnd(20)), EMOJI.repeat(1990 + rnd(20)), 'gridDomain', '<!-- rangeSet -->']) : '';
  const vec = (a: string) => el('offsetVector', a, rnd(4) ? '' : attr('srsName', srs));
  const dom = rect
    ? el('RectifiedGrid', el('limits', env) + el('origin', el('Point', el('pos', `${num(-1000 + rnd(50))} ${num(2000 + rnd(50))}`), rnd(3) ? '' : attr('srsName', srs))) + vec('0 5') + vec(pick(['-5 0', '5 0', '0 -5', '-5 1', '3'])) + (rnd(6) ? '' : vec('1 1')), (rnd(3) ? attr('dimension', '2') : '') + (rnd(3) ? attr('srsName', srs) : ''))
    : el('boundedBy', el('Envelope', el('lowerCorner', `${num(36)} 138.0`) + el('upperCorner', `36.1${sp()}${pick(['138.1', '137.9', '138.1 5'])}`), rnd(4) ? attr('srsName', srs) : '')) + el('gridDomain', el('Grid', el('limits', env), attr('dimension', '2')));
  const cs = pick([',', ',', ':', ';;', ' ', 'あ']), ts = pick(['', '', ' ', '|', ';', '　', '\ufffd', '\ufffd　']);
  const n = nx * ny + pick([0, 0, 0, -1, 2]);
  const tups: string[] = [];
  for (let i = 0; i < n; i++) tups.push(pick(['地表面', '表層面', 'データなし', '']) + cs + (rnd(6) ? String(rnd(900) - 100) : pick(['-9999', 'NaN', ''])));
  const sep = ts || pick(['\n', ' ']);
  const tag = pick(['tupleList', 'tupleList', 'doubleOrNilReasonTupleList', 'QuantityList']);
  const tl = el(tag, sep + tups.join(sep) + sep, (cs === ',' && rnd(2) ? '' : attr('cs', cs)) + (ts ? attr('ts', ts) : ''));
  const fn = rnd(6) === 0 ? '' : el('coverageFunction', el('GridFunction', el('sequenceRule', 'Linear', rnd(10) ? attr(rnd(5) ? 'order' : 'axisOrder', pick(ORDERS)) : '') + (rnd(4) === 0 ? el('startPoint', `${num(lo[0] + rnd(nx))} ${num(lo[1] + rnd(ny))}`) : '')));
  const cov = rect ? 'RectifiedGridCoverage' : 'GridCoverage';
  const type = rnd(4) ? `<type>${pick(['5mメッシュ（数値標高モデル）', '10m', ' ' + 'あ'.repeat(79), 'あ'.repeat(81), EMOJI.repeat(40), EMOJI.repeat(41), ''])}</type>` : '';
  const mesh = rnd(4) ? `<${p()}mesh>${pick(['53394611', ' 5339 ', '1'.repeat(20), '1'.repeat(21)])}</${p()}mesh>` : '';
  const second = rnd(8) === 0 ? pick(['<coverage><gml:rangeSet/></coverage>', '<gml:GridCoverage>x</gml:GridCoverage>', '<coverage>nothing</coverage>']) : '';
  let s = `<?xml version="1.0" encoding="UTF-8"?><Dataset xmlns:gml="http://www.opengis.net/gml/3.2"${rnd(5) ? '' : ' srsName="EPSG:6669"'}><DEM>${type}${mesh}` +
    `<coverage gml:id="c">${pad}<gml:${cov}>${dom}${el('rangeSet', el('DataBlock', '<gml:rangeParameters/>' + tl))}${fn}</gml:${cov}></coverage>${second}</DEM></Dataset>`;
  // 崩す (印の抜け・余分な字)
  for (let m = rnd(5) === 0 ? 1 + rnd(2) : 0; m > 0; m--) {
    const at = rnd(s.length + 1);
    if (rnd(2)) s = s.slice(0, at) + s.slice(at + 1 + rnd(12));
    else s = s.slice(0, at) + pick(['<', '>', '/>', '/', ' ', '\u3000', '"', "'", '=', ':', '</gml:low>', '<gml:Grid>', '<coverage>', 'srsName="EPSG:6677"', EMOJI, '<!--', ',']) + s.slice(at);
  }
  return wellFormed(s);
}

/** 見出しを揺らした ESRI ASCII グリッド */
function ascText(): string {
  const nx = 1 + rnd(6), ny = 1 + rnd(5);
  const key = (k: string) => rnd(15) ? k : pick([k.toUpperCase(), k[0].toUpperCase() + k.slice(1), k + '_', k + '1']);
  const sp = () => rnd(4) ? ' ' : pick([' ', '\t', '   ', '\u3000', '\u00a0', '\u000b']);
  const val = (v: string) => rnd(25) ? v : pick(['nan', 'NaN', '-NAN', 'inf', '-Inf', '+infinity', 'Infinity', 'infin', '1e3', '0x10', '1.5', '-', '.', '', '1 2', '１']);
  const lines: string[] = [];
  const add = (k: string, v: string) => lines.push((rnd(15) ? '' : pick([' ', '\t', '\u3000'])) + key(k) + sp() + val(v) + (rnd(15) ? '' : pick([' ', '\r', '\u3000'])));
  add('ncols', String(nx)); add('nrows', String(ny));
  if (rnd(2)) { add('xllcorner', String(rnd(1000))); add('yllcorner', String(rnd(1000))); } else { add('xllcenter', rnd(1000) + '.5'); if (rnd(8)) add('yllcenter', rnd(1000) + '.5'); }
  if (rnd(6)) add('cellsize', pick(['1', '0.5', '1', '2.5', '1', '0.5', '0', '-1'])); else { add('dx', pick(['1', '0', '2'])); add('dy', pick(['1', '0.5'])); }
  if (rnd(3)) add('NODATA_value', pick(['-9999', '-3.402823466e+38', 'nan', '0', '1e39', 'inf']));
  if (rnd(6) === 0) add(pick(['__proto__', 'constructor', 'toString', 'dx', 'ncols', 'extra_key']), pick(['5', '7', 'nan']));
  for (let i = lines.length - 1; i > 0 && rnd(6) === 0; i--) { const j = rnd(i + 1); [lines[i], lines[j]] = [lines[j], lines[i]]; }
  const v: string[] = [];
  for (let i = 0, n = nx * ny + pick([0, 0, -1, 2]); i < n; i++) v.push(rnd(6) ? String(rnd(500)) : pick(['-9999', 'nan', '1e39', '1,5']));
  let s = lines.join(pick(['\n', '\r\n'])) + pick(['\n', '\n', '\n\n', ' \n']) + v.join(pick([' ', '\n', ', ']));
  if (rnd(4) === 0) { const at = rnd(s.length + 1); s = s.slice(0, at) + pick(['\n', ' ', 'x', '\u2028', EMOJI, '-']) + s.slice(at + rnd(3)); }
  return wellFormed(s);
}

/** 見分けの頭 (ASCII グリッドらしいもの・JPGIS らしいもの・紛らわしいもの) */
function sniffHead(): string {
  const parts = ['ncols 5', 'NCOLS\t12', ' nrows 3', 'nrows\u3000 4', 'xllcorner 1', 'XLLCENTER\t2', 'xllcorner', 'xllcorner1', 'ncols x', 'ncols  ７', '  \n ncols 9', 'nrows\n9',
    '<gml:GridCoverage>', '<RectifiedGrid ', '<a:gridDomain\n', '<gml:RectifiedGridCoverageX', '<gml:Grid>', '<x:y:GridCoverage>', '<gml:GridCoverage/>', 'K', 'İ', '\u2028', '\u2029', '\r', EMOJI, 'x'.repeat(2040 + rnd(10))];
  let s = '';
  for (let i = 1 + rnd(8); i > 0; i--) s += pick(parts) + pick(['\n', '\r\n', '\r', ' ', '', '\u2028']);
  return s;
}

describe('0.9152 JPGIS の XML の形・ASCII グリッドの見出し・向き・見分けを部品 (grid.rs) で', () => {
  test('JPGIS の格子 (崩した XML、乱数)', () => {
    for (let t = 0; t < N; t++) {
      const s = jpgisText();
      cmp(run(() => GridRead.parseJpgis(s)), run(() => Ref.GridRead.parseJpgis(s)), JSON.stringify(s));
    }
  });
  test('ESRI ASCII グリッド (揺らした見出し、乱数)', () => {
    for (let t = 0; t < N; t++) {
      const s = ascText();
      cmp(run(() => GridRead.parseAsc(s)), run(() => Ref.GridRead.parseAsc(s)), JSON.stringify(s));
    }
  });
  test('見分け (sniff の xml・asc)', () => {
    for (let t = 0; t < N * 2; t++) {
      const h = rnd(3) ? sniffHead() : rnd(2) ? jpgisText() : ascText();
      for (const ext of ['xml', 'gml', 'asc', 'GRD']) expect(GridRead.sniff(ext, h), ext + ' ' + JSON.stringify(h)).toBe(Ref.GridRead.sniff(ext, h));
    }
  });
  test('バイト列のまま読む (BOM・壊れた UTF-8・文字コードの宣言)', () => {
    for (let t = 0; t < N; t++) {
      const kind: GridKind = rnd(2) ? 'jpgis' : 'asc';
      let s = kind === 'jpgis' ? jpgisText() : ascText();
      s = pick(['', '', '\ufeff', '\ufeff\ufeff', '\ufeff\ufeff\ufeff']) + s;
      let u8 = new TextEncoder().encode(s);
      if (rnd(8) === 0) { const at = rnd(u8.length); u8 = new Uint8Array([...u8.subarray(0, at), pick([0xFF, 0xC3, 0xE3, 0x80]), ...u8.subarray(at)]); }
      if (rnd(10) === 0 && kind === 'jpgis') u8 = new TextEncoder().encode(s.replace('encoding="UTF-8"', 'encoding="Shift_JIS"'));
      const want = run(() => Ref.GridRead.parse(decodeMetaXmlBytes(u8), kind));
      cmp(run(() => parseGridBytes(u8, kind)), want, JSON.stringify(s));
      cmp(run(() => GridRead.parse(decodeMetaXmlBytes(u8), kind)), want, JSON.stringify(s));
    }
  });
  test('実物 (KERNELS_GRID)', () => {
    const dirs = (process.env.KERNELS_GRID || '').split(';').filter(Boolean);
    let n = 0;
    const walk = (d: string): string[] => fs.readdirSync(d, { withFileTypes: true }).flatMap(e => e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]);
    for (const d of dirs) for (const f of walk(d)) {
      const ext = (/\.([^.]+)$/.exec(f) || ['', ''])[1].toLowerCase();
      if (!['asc', 'grd', 'xml', 'gml'].includes(ext)) continue;
      const u8 = new Uint8Array(fs.readFileSync(f));
      const head = new TextDecoder().decode(u8.subarray(0, 65536));
      const kind = GridRead.sniff(ext, head);
      expect(kind, f).toBe(Ref.GridRead.sniff(ext, head));
      if (!kind) continue;
      cmp(run(() => parseGridBytes(u8, kind)), run(() => Ref.GridRead.parse(decodeMetaXmlBytes(u8), kind)), f);
      n++;
    }
    if (dirs.length) console.log('実物 ' + n + ' 個');
  });
});
