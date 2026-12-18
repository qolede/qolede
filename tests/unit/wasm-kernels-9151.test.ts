// @vitest-environment happy-dom
// 【追加 0.9151】グリッドデータの数の読み (ESRI ASCII の値・JPGIS の値の並び・X Y Z の行と格子づくり) と段彩・3D の網を rust/kernels の grid.rs に
// 移したもの (src/app/formats/geo/grid-read.ts・grid-view.ts) が、0.9150 までの TypeScript (tests/unit/ref/grid-read-ts.ts・grid-view-ts.ts に凍結) と
// 同じ結果を返すかを比べる。回数は KERNELS_FUZZ (既定 1500)、種は KERNELS_SEED。KERNELS_GRID=フォルダー (; 区切り) で実物 (.asc・.xml・.gml・
// .xyz・.txt・.csv) も比べる (見本はリポジトリに入れない)。
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, test } from 'vitest';
import { GridRead, XyzGrid } from '../../src/app/formats/geo/grid-read';
import type { GridData, GridKind } from '../../src/app/formats/geo/grid-read';
import { gridMesh, gridShade } from '../../src/app/formats/geo/grid-view';
import * as Ref from './ref/grid-read-ts';
import * as RefView from './ref/grid-view-ts';

const N = Number(process.env.KERNELS_FUZZ || 1500);
let seed = Number(process.env.KERNELS_SEED || 9151) >>> 0;
const rnd = (n: number) => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return n <= 0 ? 0 : Math.floor((seed / 4294967296) * n); };
const pick = <T>(a: readonly T[]): T => a[rnd(a.length)];

/** 読みの結果 (例外なら文) */
function run<T>(f: () => T): T | { error: string } {
  try { return f(); } catch (e) { return { error: (e as Error).name + ': ' + (e as Error).message }; }
}
const cmpGrid = (a: unknown, b: unknown, what: string) => expect(a, what).toEqual(b);

// ---- 値の字 ----
const NUMS = ['0', '1', '-1', '12.5', '-0.25', '.5', '5.', '1e3', '1E-3', '-9999', '-9999.0', '-9998.9', '3.4028234663852886e+38', '-3.4028234663852886e+38', '-3.402823466e+38', '1e39', '-1e39',
  '1.7976931348623157e308', '123456789012345678', '0.1234567890123456789', '+7', '00012', '1e', 'e1', '1.2.3', '--1', 'nan', 'NaN', '-nan', 'inf', 'Infinity', '-Infinity', '+Infinity',
  '0x10', '0X1f', '0o7', '0b101', '-0x10', '１２', '1２', 'abc', '1_000', '−5', '12\u00a0', '', '1e400', '-0', '4.9e-324', '1\u3000', '\u20282.5', '\ufeff7', '0x1fffffffffffff1', '0x20000000000001', '0x20000000000003', '0X' + 'f'.repeat(300), '0b', '0o79', '0x', 'Infinityx', '0x1.8'];
const rndNum = () => rnd(3) === 0 ? pick(NUMS) : rnd(2) ? String(rnd(2000) - 500) : ((rnd(200000) - 50000) / 100).toFixed(rnd(5));
const SEPS = [' ', ' ', '  ', '\t', ',', ', ', '\r\n', '\n', ' \n'];

function ascText(): string {
  const nx = 1 + rnd(7), ny = 1 + rnd(6);
  const h: string[] = [`ncols ${nx}`, `nrows ${ny}`, rnd(2) ? `xllcorner ${rnd(1000)}` : `xllcenter ${rnd(1000)}.5`, rnd(2) ? `yllcorner ${rnd(1000)}` : `yllcenter ${rnd(1000)}.5`, `cellsize ${pick(['1', '0.5', '10', '2.5'])}`];
  if (rnd(3)) h.push('NODATA_value ' + pick(['-9999', '-3.402823466e+38', 'nan', '-1', '0', '1e39', 'inf']));
  const n = nx * ny + pick([0, 0, 0, -1, 1, -3, 4]);
  const v: string[] = [];
  for (let i = 0; i < n; i++) v.push(rnd(6) === 0 ? pick(['-9999', '-3.4028234663852886e+38', 'nan', '1e39']) : rndNum());
  let body = '';
  for (const x of v) body += x + pick(SEPS);
  return h.join(pick(['\n', '\r\n'])) + '\n' + body;
}

function jpgisText(): string {
  const nx = 1 + rnd(6), ny = 1 + rnd(6);
  const lo = [rnd(3), rnd(3)];
  const order = pick(['+x-y', '+x+y', '-x+y', '-x-y', '+y+x', '+y-x', '-y-x']);
  const cs = pick([',', ',', ':', ';;', ' ', 'あ']);
  const ts = pick(['', '', ' ', '|', ';', '\n', '　']);
  const n = nx * ny + pick([0, 0, 0, -1, 2, -5]);
  const start = rnd(4) === 0 ? `<gml:startPoint>${lo[0] + rnd(nx)} ${lo[1] + rnd(ny)}</gml:startPoint>` : rnd(10) === 0 ? '<gml:startPoint>0.5 1</gml:startPoint>' : '';
  const labels = ['地表面', '地表面', '表層面', 'データなし', 'NoData', 'MISSING', 'その他', '', 'x'];
  const sep = ts ? ts : pick(['\n', ' ', '\r\n']);
  const tups: string[] = [];
  for (let i = 0; i < n; i++) {
    const l = rnd(3) ? pick(labels) : '';
    const v = rnd(5) === 0 ? pick(['-9999.', '-9999', 'NaN', '0x1A', '']) : rndNum();
    tups.push(l || rnd(2) ? l + cs + v : v);
  }
  const rect = rnd(3) === 0;
  const dom = rect
    ? `<gml:RectifiedGrid dimension="2" srsName="${pick(['fguuid:jgd2011.bl', 'EPSG:6677', ''])}"><gml:limits><gml:GridEnvelope><gml:low>${lo[0]} ${lo[1]}</gml:low><gml:high>${lo[0] + nx - 1} ${lo[1] + ny - 1}</gml:high></gml:GridEnvelope></gml:limits><gml:origin><gml:Point><gml:pos>${-1000 + rnd(50)} ${2000 + rnd(50)}</gml:pos></gml:Point></gml:origin><gml:offsetVector>0 5</gml:offsetVector><gml:offsetVector>-5 0</gml:offsetVector></gml:RectifiedGrid>`
    : `<gml:boundedBy><gml:Envelope srsName="${pick(['fguuid:jgd2011.bl', 'EPSG:6668', ''])}"><gml:lowerCorner>36.0 138.0</gml:lowerCorner><gml:upperCorner>36.1 138.1</gml:upperCorner></gml:Envelope></gml:boundedBy><gml:gridDomain><gml:Grid dimension="2"><gml:limits><gml:GridEnvelope><gml:low>${lo[0]} ${lo[1]}</gml:low><gml:high>${lo[0] + nx - 1} ${lo[1] + ny - 1}</gml:high></gml:GridEnvelope></gml:limits></gml:Grid></gml:gridDomain>`;
  const csA = cs === ',' && rnd(2) ? '' : ` cs="${cs}"`;
  const tsA = ts ? ` ts="${ts === '\n' ? '&#10;' : ts}"` : '';
  const tag = pick(['gml:tupleList', 'gml:tupleList', 'gml:doubleOrNilReasonTupleList']);
  return `<?xml version="1.0" encoding="UTF-8"?><Dataset xmlns:gml="http://www.opengis.net/gml/3.2"><DEM><type>${pick(['5mメッシュ（数値標高モデル）', '10m'])}</type><mesh>53394611</mesh>` +
    `<coverage gml:id="c"><gml:${rect ? 'RectifiedGridCoverage' : 'GridCoverage'}>${dom}<gml:rangeSet><gml:DataBlock><gml:rangeParameters/><${tag}${csA}${tsA}>${sep}${tups.join(sep)}${sep}</${tag}></gml:DataBlock></gml:rangeSet>` +
    `<gml:coverageFunction><gml:GridFunction><gml:sequenceRule order="${order}">Linear</gml:sequenceRule>${start}</gml:GridFunction></gml:coverageFunction></gml:${rect ? 'RectifiedGridCoverage' : 'GridCoverage'}></coverage></DEM></Dataset>`;
}

function xyzText(): string {
  const nx = 2 + rnd(6), ny = 2 + rnd(6);
  const dx = pick([1, 0.5, 2.5, 10, 0.001, 12.03125, 0.001953125, 1 / 3, 5e-5]), dy = rnd(3) ? dx : pick([1, 0.25, 7]);
  const x0 = pick([0, 100, -50.5, 138.1, 1e6]), y0 = pick([0, 200, 35.5, -3e5]);
  const id = rnd(4) === 0;
  const sep = pick([' ', ',', '\t', ';', ', ', '  ']);
  const rows: string[] = [];
  if (rnd(3) === 0) rows.push(pick(['# x y z', 'X,Y,Z', '"x","y","z"', 'ｘ ｙ ｚ', '点番号 X Y Z']));
  let k = 1;
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    if (rnd(25) === 0) continue;
    const x = x0 + i * dx + (rnd(30) === 0 ? dx * 0.3 : 0), y = y0 + j * dy;
    const z = rnd(12) === 0 ? pick(['-9999', '-3.4e38', '1e39', 'abc', '１']) : ((rnd(20000) - 5000) / 100).toFixed(rnd(4));
    let row = (id ? (k++) + sep : '') + x + sep + y + sep + z;
    if (rnd(15) === 0) row = pick(['', ' ', ',,', '#c', '1 2', row + ' 99 extra', '\u3000' + row, row + '\u00a0', '"' + x + '"' + sep + y + sep + z, '\ufeff' + row, '1\v2 3 4']);
    rows.push(row);
  }
  if (rnd(10) === 0) rows.push('99999 99999 1');
  const nl = pick(['\n', '\r\n', '\n']);
  return (rnd(8) === 0 ? '\ufeff' : '') + rows.join(nl) + pick(['', nl, nl + nl]);
}

/** text を n 個に切る (サロゲートの対・UTF-8 の途中でも切る) */
function splits(len: number): number[] {
  const c = [0];
  const n = rnd(5);
  for (let i = 0; i < n; i++) c.push(rnd(len + 1));
  c.push(len);
  return c.sort((a, b) => a - b);
}

describe('0.9151 グリッドデータの読みを部品 (grid.rs) で', () => {
  test('ESRI ASCII グリッド (乱数)', () => {
    for (let t = 0; t < N; t++) {
      const s = ascText();
      cmpGrid(run(() => GridRead.parse(s, 'asc')), run(() => Ref.GridRead.parse(s, 'asc')), s);
    }
  });
  test('JPGIS の格子 (乱数)', () => {
    for (let t = 0; t < N; t++) {
      const s = jpgisText();
      cmpGrid(run(() => GridRead.parse(s, 'jpgis')), run(() => Ref.GridRead.parse(s, 'jpgis')), s);
    }
  });
  test('X・Y・Z の文字 (乱数、文字・バイトで切って足す、X↔Y)', () => {
    for (let t = 0; t < N; t++) {
      const s = xyzText();
      const swap = rnd(4) === 0;
      // 前の読み方 (0.9150 の readXyz と同じ: バイトを TextDecoder で流し読み)
      const bytes = new TextEncoder().encode(s);
      const ref = new Ref.XyzGrid(); ref.swap = swap;
      const dec = new TextDecoder('utf-8');
      const cb = splits(bytes.length);
      for (let i = 1; i < cb.length; i++) ref.push(dec.decode(bytes.subarray(cb[i - 1], cb[i]), { stream: true }), false);
      ref.push(dec.decode(), true);
      const want = run(() => ref.finish());
      const wantInfo = { n: ref.n, lines: ref.lines, skipped: ref.skipped, why: ref.why };
      // バイトで
      const a = new XyzGrid(); a.swap = swap;
      for (let i = 1; i < cb.length; i++) a.pushBytes(bytes.subarray(cb[i - 1], cb[i]), false);
      a.pushBytes(new Uint8Array(0), true);
      cmpGrid(run(() => a.finish()), want, JSON.stringify(s));
      expect({ n: a.n, lines: a.lines, skipped: a.skipped, why: a.why }, s).toEqual(wantInfo);
      // 文字で (GridRead.parse と同じ。BOM は先に除く)
      const s2 = s.charCodeAt(0) === 0xFEFF ? s.slice(1) : s;
      const r2 = new Ref.XyzGrid(); r2.swap = swap;
      const b2 = new XyzGrid(); b2.swap = swap;
      const cs = splits(s2.length);
      for (let i = 1; i < cs.length; i++) { r2.push(s2.slice(cs[i - 1], cs[i]), false); b2.push(s2.slice(cs[i - 1], cs[i]), false); }
      cmpGrid(run(() => b2.finish()), run(() => r2.finish()), JSON.stringify(s2));
      expect([b2.n, b2.lines, b2.skipped, b2.why]).toEqual([r2.n, r2.lines, r2.skipped, r2.why]);
    }
  });
  test('頭が格子に並んだ X Y Z か (乱数)', () => {
    for (let t = 0; t < N; t++) {
      let s = xyzText();
      if (rnd(2)) s = s.slice(0, rnd(s.length + 1));
      const ext = pick(['xyz', 'txt', 'csv']);
      expect(GridRead.sniff(ext, s), s).toBe(Ref.GridRead.sniff(ext, s));
      expect(GridRead.xyzTwoAxes(s), s).toBe(Ref.GridRead.xyzTwoAxes(s));
    }
  });
  test('升の幅の丸め (toPrecision(6) のちょうど半分・近く)', () => {
    for (const d of [12.03125, 0.001953125, 1.0000005, 0.1, 1 / 3, 2.5e-7 * 3, 99999.95, 999999.5, 12345650, 1.234565, 0.0078125, 1e-9 * 3, 3.0517578125e-5]) {
      const rows: string[] = [];
      for (let j = 0; j < 3; j++) for (let i = 0; i < 4; i++) rows.push(`${i * d} ${j * d} ${i + j}`);
      const s = rows.join('\n');
      const a = new XyzGrid(); a.push(s);
      const b = new Ref.XyzGrid(); b.push(s);
      cmpGrid(run(() => a.finish()), run(() => b.finish()), String(d));
    }
  });
  test('段彩と 3D の網 (乱数)', () => {
    for (let t = 0; t < N; t++) {
      const nx = 1 + rnd(12), ny = 1 + rnd(12);
      const z = new Float32Array(nx * ny);
      const base = pick([0, 100, -50, 3000, 1e-3]);
      for (let i = 0; i < z.length; i++) z[i] = rnd(7) === 0 ? NaN : base + (rnd(2000) - 1000) / pick([1, 10, 100, 7]);
      let lo = Infinity, hi = -Infinity, valid = 0;
      for (const v of z) if (v === v) { valid++; lo = Math.min(lo, v); hi = Math.max(hi, v); }
      if (!valid) { lo = NaN; hi = NaN; }
      const geo = rnd(3) === 0;
      const g: GridData = { nx, ny, z, aff: geo ? { a: 0.0001, b: 0, c: 138, d: 0, e: -0.0001, f: 36 } : { a: pick([1, 5, 0.5]), b: 0, c: 0, d: 0, e: -pick([1, 5, 2]), f: 100 }, crs: geo ? { kind: 'geo', label: '' } : { kind: 'unknown', label: '' }, zmin: lo, zmax: hi, valid, format: '', notes: [], meta: [] };
      const o = { lo: rnd(5) ? lo : pick([0, lo - 10, NaN]), hi: rnd(5) ? hi : pick([lo, hi + 5]), shade: rnd(4) > 0, contour: pick([0, 0, 1, 5, 0.5, 100, -1]), stride: pick([1, 1, 2, 3, 1.5, 7]) };
      const a = gridShade(g, o), b = RefView.gridShade(g as never, o);
      expect([a.w, a.h]).toEqual([b.w, b.h]);
      expect(Buffer.from(a.rgba).equals(Buffer.from(b.rgba)), JSON.stringify({ nx, ny, o })).toBe(true);
      const s = pick([1, 2, 3, 1.7]);
      const m = gridMesh(g, s), r = RefView.gridMesh(g as never, s);
      expect([m.w, m.h, m.tin.nPts, m.tin.nTri, m.tin.zmin, m.tin.zmax]).toEqual([r.w, r.h, r.tin.nPts, r.tin.nTri, r.tin.zmin, r.tin.zmax]);
      expect(Buffer.from(m.tin.pos.buffer, m.tin.pos.byteOffset, m.tin.pos.byteLength).equals(Buffer.from(r.tin.pos.buffer, r.tin.pos.byteOffset, r.tin.pos.byteLength))).toBe(true);
      expect(Array.from(m.tin.idx)).toEqual(Array.from(r.tin.idx));
    }
  });
  test('実物 (KERNELS_GRID)', () => {
    const dirs = (process.env.KERNELS_GRID || '').split(';').filter(Boolean);
    let n = 0;
    const walk = (d: string): string[] => fs.readdirSync(d, { withFileTypes: true }).flatMap(e => e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]);
    for (const d of dirs) for (const f of walk(d)) {
      const ext = (/\.([^.]+)$/.exec(f) || ['', ''])[1].toLowerCase();
      if (!['asc', 'grd', 'xml', 'gml', 'xyz', 'txt', 'csv', 'dat', 'tsv', 'tab'].includes(ext)) continue;
      const buf = fs.readFileSync(f);
      const kind = GridRead.sniff(ext, new TextDecoder().decode(buf.subarray(0, 65536))) as GridKind | null;
      if (!kind) continue;
      const text = new TextDecoder().decode(buf);
      const a = run(() => GridRead.parse(text, kind)), b = run(() => Ref.GridRead.parse(text, kind));
      cmpGrid(a, b, f);
      if (!('error' in a)) {
        const o = { lo: a.zmin, hi: a.zmax, shade: true, contour: 5, stride: Math.max(1, Math.ceil(Math.max(a.nx, a.ny) / 4096)) };
        expect(Buffer.from(gridShade(a, o).rgba).equals(Buffer.from(RefView.gridShade(a as never, o).rgba)), f).toBe(true);
      }
      n++;
    }
    if (dirs.length) console.log('実物 ' + n + ' 個');
  });
});
