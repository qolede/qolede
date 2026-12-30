// 【追加 0.6941】DynaCAD の読み取りのうち rust/kernels (dcz_doc.rs) に移した所 (候補・本体を戻す・壊れの直し・表・画像探し・縮小画像・
// 用紙の見比べ) が、0.6940 までの TypeScript (tests/unit/ref/dcz-ts.ts・dcz-paper-ts.ts・dcz-thumb-ts.ts に凍結) と同じ結果を返すかを比べる。
// 図面全体 (DczReader.parse) は、図形・レイヤ・線種・画像・用紙・読み取りの情報 (_dcz)・知らせを全部比べる。回数は KERNELS_FUZZ (既定 1500)、
// 種は KERNELS_SEED。KERNELS_DCZ=フォルダー (; 区切り) で実物の .dcz・.pzd も比べる (見本はリポジトリに入れない)。
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import { DczReader, dczRepair } from '../../src/cad-engine/dcz/reader';
import { dczPaperScore, dilate, rasterize, thumbMask, type ThumbSeg } from '../../src/cad-engine/dcz/paper';
import { dczPaper, dczThumbnail } from '../../src/cad-engine/dcz/thumb';
import { Bounds2D, CadCircle, CadLine, EntityProperties, ParseWarn, Point2D } from '../../src/cad-engine/common/model';
import * as Ref from './ref/dcz-ts';
// 【追加 0.10942】図形の数の上限 (CAD_EXPAND_DOC_ENTITIES) を試験の中で小さくする (上限で止める所を両方で比べる)
const budget = vi.hoisted(() => ({ n: 0 }));
vi.mock('../../src/common/limits', async orig => {
  const m = await orig<typeof import('../../src/common/limits')>();
  return { ...m, get CAD_EXPAND_DOC_ENTITIES() { return budget.n || m.CAD_EXPAND_DOC_ENTITIES; } };
});
import * as RefPaper from './ref/dcz-paper-ts';
import * as RefThumb from './ref/dcz-thumb-ts';

const N = Number(process.env.KERNELS_FUZZ || 1500);
// 【変更 0.13221】乱数は種だけで決まるようにした (Math.random を使わない)。試験ごとに種から始め直し、不合格の文に種を出す
const SEED = Number(process.env.KERNELS_SEED || 6611) >>> 0;
let seed = SEED;
const rnd = (n: number) => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return n <= 0 ? 0 : Math.floor((seed / 4294967296) * n); };
const pick = <T>(a: T[]): T => a[rnd(a.length)];
const frac = () => rnd(0x40000000) / 0x40000000;
const sha = (s: string | Uint8Array) => crypto.createHash('sha256').update(s).digest('hex');

// ---- 図面の指紋 (数は -0・NaN・Infinity も区別して文字にする) ----
function fingerprint(doc: object): string {
  const h = crypto.createHash('sha256');
  const seen = new WeakSet<object>();
  const rep = (_k: string, v: unknown) => {
    if (typeof v === 'number') return Object.is(v, -0) ? '-0' : String(v);
    if (typeof v === 'bigint') return String(v);
    if (v instanceof Uint8Array || v instanceof Uint8ClampedArray) return 'bytes:' + sha(new Uint8Array(v.buffer, v.byteOffset, v.byteLength));
    if (v && typeof v === 'object') {
      if (seen.has(v)) return '[seen]';
      seen.add(v);
      if (v instanceof Map) return { map: [...v] };
      if (v instanceof Set) return { set: [...v] };
      if (!Array.isArray(v)) return { cls: v.constructor?.name, ...v };
    }
    return v;
  };
  const d = doc as Record<string, unknown>;
  for (const e of (d._entities as object[]) || []) { seen.add(e); h.update(JSON.stringify({ cls: e.constructor.name, ...e }, rep) + '\n'); }
  const rest: Record<string, unknown> = {};
  for (const k of Object.keys(d)) if (k !== '_entities') rest[k] = d[k];
  h.update(JSON.stringify(rest, rep));
  return h.digest('hex');
}
function run(f: () => object): string {
  ParseWarn.reset();
  let out: string;
  try { out = 'ok ' + fingerprint(f()); } catch (e) { out = 'err ' + (e as Error).constructor.name + ': ' + (e as Error).message; }
  return out + ' | ' + JSON.stringify({ samples: ParseWarn.samples.map(String), count: ParseWarn.count, kinds: ParseWarn.kinds, truncated: ParseWarn.truncated });
}
/** 結果か、投げたもの (種類と文) を文字にする */
const res = (f: () => unknown) => { try { return 'ok ' + JSON.stringify(f()); } catch (e) { return 'err ' + (e as Error).constructor.name + ': ' + (e as Error).message; } };
let oddDocs = 0, compared = 0;
const sameParse = (u8: Uint8Array, tag: string) => {
  // 【追加 0.12891】本文に使えない字 (32 未満) のある引出線の文字は描かなくした (図形の数の上限の数え方も変わる) ので、前の読み取りがそういう文字を出す図面は比べない
  // 組の切り方を変えたので、読んだレイヤの数が違う図面も比べない (dcz-12891.test.ts で確かめる)
  let odd = false, refLayers = -1, ownLayers = -1;
  const see = <T,>(d: T): T => { refLayers = (d as { _dcz?: { layers: string[] } })._dcz?.layers.length ?? -1; odd = (d as { _entities: Array<{ txt?: unknown }> })._entities.some(e => typeof e.txt === 'string' && /[\x00-\x08\x0b-\x1f]/.test(e.txt)); return d; };
  const own = <T,>(d: T): T => { ownLayers = (d as { _dcz?: { layers: string[] } })._dcz?.layers.length ?? -1; return d; };
  const a = run(() => own(DczReader.parse(u8.slice().buffer, 'x.dcz'))), b = run(() => see(Ref.DczReader.parse(u8.slice().buffer, 'x.dcz')));
  if (odd || ownLayers !== refLayers) { oddDocs++; return a; }
  compared++;
  if (a !== b && process.env.KERNELS_DUMP) { fs.writeFileSync(process.env.KERNELS_DUMP, u8); fs.writeFileSync(process.env.KERNELS_DUMP + '.txt', a + '\n' + b + '\n'); }
  expect(a, `KERNELS_SEED=${SEED} ${tag}`).toBe(b);
  return a;
};

// ---- 見本の作り ----
const ROW = 32;
type Row = Uint8Array;
const row = (): Row => new Uint8Array(ROW);
const u32 = (r: Row, o: number, v: number) => { new DataView(r.buffer).setUint32(o, v >>> 0, true); return r; };
const f64 = (r: Row, o: number, v: number) => { new DataView(r.buffer).setFloat64(o, v, true); return r; };
const SJ: Record<string, number[]> = { 'テ': [0x83, 0x65], 'ス': [0x83, 0x58], 'ト': [0x83, 0x67], '図': [0x90, 0x7d], '画': [0x89, 0xe6], '像': [0x91, 0x9c], '測': [0x91, 0xaa] };
const sj = (s: string) => { const out: number[] = []; for (const ch of s) out.push(...(SJ[ch] || [ch.charCodeAt(0) & 0x7f])); return out; };
let sane = false;   // 【追加 0.10942】まともな数だけの図面 (部品を裏返して置く・楕円・塗りの大きさなど、図形になる記録を多く)
const coord = () => (sane ? pick([0, 0, 1 + rnd(50), -(1 + rnd(50)), rnd(200) - 100 + frac(), 0.5 + frac()]) : [0, 1, -1, 12.5, 300, -841.5, 1e6, 2e7, 1e-9, NaN, Infinity, 1e300][rnd(12)] * (rnd(4) ? frac() : 1));
const TYPES: [number, number[]][] = [[0x81, [2, 3]], [0x82, [0]], [0x83, [0]], [0x85, [6, 7]], [0x8a, [4]], [0x8b, [7, 9]], [0x8c, [5]], [0x8d, [8]], [0x88, [6]], [0x89, [9]], [0x8e, [0]],
  [0x95, [5]], [0x96, [6]], [0x97, [6]], [0x10, [7]], [0x20, [3]], [0x21, [3]], [0x22, [3]], [0x90, [0]], [0x94, [7, 8]], [0x86, [5]], [0x98, [0]], [0x93, [0]], [0x91, [0]], [0xa5, [0]], [0x9b, [3, 4, 5]]];
/** 記録 1 つ (見出しの行と中身の行) */
let noInsert = false, noMark = false;   // noMark: 部品の中身に印 (0x20) を付けない   // 【追加 0.10941】図面に見える配置 (0x10) を作らない (版 7 の部分図に印を付ける図面)
function record(groups: number, parts: number): Row[] {
  let [t, ns] = pick(TYPES);
  if (sane && rnd(2)) [t, ns] = pick<[number, number[]]>([[0x10, [7]], [0x8b, [7, 9]], [0x8d, [8]], [0x94, [7, 8]], [0x91, [6, 8]], [0x8e, [0]], [0x93, [0]]]);   // 【追加 0.10942】部品の中の弧・塗り・文字を多めに
  if (t === 0x10 && noInsert) [t, ns] = [0x81, [2, 3]];
  let n = pick(ns);
  if (n === 0) n = 4 + rnd(12);
  if (rnd(30) === 0) n = 1 + rnd(5);
  const hd = row();
  hd.set([t, rnd(8) === 0 ? 0x80 : 0, pick([0, 0, 1, 0x20, 0x21]), pick([0xc0, 0xc0, 0xe0, 0x80, 0x88, 0xc4, 0x00])], 0);
  u32(hd, 4, n);
  hd.set([rnd(20), pick([0, 0, 1]), pick([1, 2, 255, 3]), rnd(4), rnd(4)], 8);   // 【変更 0.10941】9 バイト目 = 1 (色などを指した記録から受け継ぐ) も
  f64(hd, 16, coord()); f64(hd, 24, coord());
  const rs: Row[] = [hd];
  for (let k = 1; k < n; k++) {
    const r = row();
    r[0] = t;
    if (rnd(3) === 0) u32(r, 4, rnd(5) === 0 ? rnd(1 << 30) : rnd(8));
    if (rnd(4) === 0) u32(r, 8, rnd(8));
    f64(r, 16, coord()); f64(r, 24, coord());
    rs.push(r);
  }
  if (n >= 3 && (t === 0x20 || t === 0x21 || t === 0x90 || t === 0x94)) u32(rs[2], 4, 1 + rnd(groups + 1));
  if (n >= 3 && t === 0x10) u32(rs[2], 4, 1 + rnd(parts + 1));
  if (n >= 3 && t === 0x94) u32(rs[2], 8, pick([11, 11, 12, 13, rnd(8)]));   // 【追加 0.10942】11 = 塗りつぶし、12・13 = 模様
  if (t === 0x8e && n >= 4) { u32(rs[n - 1], 4, 1); rs[n - 1].set(sj(pick(['テスト図', 'テスト\r\n図', 'テ\rス\r\nト  ', 'テスト\n\n']) + rnd(100)).slice(0, 24), 8); }   // 【変更 0.10942】改行・行末の空白も
  if (t === 0x9b && n >= 3) {   // 【変更 0.10941】名前の形を色々に (番号の 0・空の欄・合わない形・2 行にまたがる名前)
    const q = 2 + rnd(n - 2), r = rs[q];
    const nm = pick(['$$ATRU$$1$$J$$P$$a.jpg', '$$ATRU$$01$$$$$$b', '$$ATRU$$2$$J$$P$$', '$$ATRU$$$$J$$P$$c', '$ATRU$$1$$J$$P$$d', '$$ATRU$$3$$J$P$$e', '$$ATRU$$1$$J$$P$$ a ', '$$ATRU$$99999999999999999999$$J$$P$$f', '$$ATRU$$2$$J$$P$$\r', '$$ATRU$$1$$J$$P$$x$$y']);
    const b = sj(nm);
    u32(r, 4, pick([0, 1, 2, 3]));
    r.set(b.slice(0, 24), 8);
    if (b.length > 24 && q + 1 < n) rs[q + 1].set(b.slice(24, 48), 8);
  }
  if (t === 0x97 && n >= 3) { const r = rs[rnd(4) ? 2 : 1]; u32(r, 4, 4); u32(r, 8, 1 + rnd(2)); for (let k = 2; k < Math.min(n, 6); k++) if (rnd(3)) { f64(rs[k], 16, rnd(100)); f64(rs[k], 24, rnd(100)); } }   // 【変更 0.10941】枠の数は 3 行目 (2 行目にしていた)、四隅は読める数を多めに
  if (rs[0][2] === 1 && rnd(2)) { const e = row(); e[0] = t; rs[n - 1] = e; }   // 終わりの印
  return rs;
}
function layerRows(names: number): Row[] {
  const out: Row[] = [];
  for (let k = 0; k < names; k++) {
    const a = u32(row(), 4, 3); a.set([1 + rnd(20), 0, pick([1, 2, 255]), 1], 8); a[15] = pick([0x80, 0x60, 0xe0]);
    const b = u32(row(), 4, 2); b.set(sj('ﾚ' + k).slice(0, 20), 8);
    out.push(a, b, row());
  }
  return out;
}
/** 「u32 0、行数 n、合計 tot」+ n − 1 行の「種類、始まり、行数、4 つ目」の表 (レイヤの区分・まとまり・部品の中身の前の表) */
function runTable(counts: number[], kind: () => number, fourth: (k: number) => number, broken = false): Row[] {
  const tot = counts.reduce((a, b) => a + b, 0);
  const h = u32(u32(row(), 4, counts.length + 1), 8, tot + (broken ? 1 : 0));
  if (rnd(4) === 0) u32(h, 12, rnd(3));
  const out = [h];
  let s = 0;
  counts.forEach((c, k) => { out.push(u32(u32(u32(u32(row(), 0, kind()), 4, s), 8, c), 12, fourth(k))); s += c; });
  return out;
}
const recordsOf = (n: number, groups: number, parts: number) => { const rs: Row[] = []; for (let i = 0; i < n; i++) rs.push(...record(groups, parts)); return rs; };
function body(): Row[] {
  const rows: Row[] = [];
  noInsert = rnd(3) === 0;
  sane = rnd(3) === 0;
  noMark = rnd(4) === 0;
  const nl = rnd(10) === 0 ? 0 : 1 + rnd(4);
  rows.push(...layerRows(nl));
  if (nl) rnd(3);   // 【変更 0.12891】一覧のくり返しは組の切り方を変えたので前の TypeScript と比べない (dcz-12891.test.ts で確かめる)
  const groups = rnd(6), parts = rnd(4);
  // 図形 (レイヤの区分の表で区切ることも)
  const nsec = rnd(4);
  if (nsec) {
    const chunks = Array.from({ length: nsec }, () => recordsOf(1 + rnd(8), groups, parts));
    rows.push(...runTable(chunks.map(c => c.length), () => 0, k => (rnd(8) === 0 ? 0 : (k % Math.max(1, nl)) + 1), rnd(20) === 0));
    for (const c of chunks) rows.push(...c);
  } else rows.push(...recordsOf(rnd(30), groups, parts));
  // まとまりの表と中身
  if (groups) {
    const chunks = Array.from({ length: groups }, () => recordsOf(1 + rnd(4), groups, parts));
    rows.push(...runTable(chunks.map(c => c.length), () => pick([0, 0x200, 4]), () => pick([0, 0, 7])));
    for (const c of chunks) rows.push(...c);
  }
  // 部品の表 (縮尺の文字で終わる 7 行) と中身
  const contents: Row[][] = [];
  let pos = 0;
  for (let p = 0; p < parts; p++) {
    const c = recordsOf(1 + rnd(4), groups, parts);
    c.forEach(r => { if (!noMark && rnd(2)) r[2] |= 0x20; });
    const t: Row[] = [];
    const a = f64(f64(u32(u32(row(), 4, pos + (rnd(12) === 0 ? 1 : 0)), 8, rnd(10) === 0 ? 0 : c.length + (rnd(2) ? 2 : 0)), 16, -10), 24, -10);
    t.push(a, f64(f64(row(), 16, 1e4), 24, 1e4), f64(f64(row(), 16, coord()), 24, coord()), row(), row(), row());
    const lab = row(); lab.set(sj(pick(['1:100', '1:1', '測1:500', 'ABC', '1:2.5', '測1:3000 -60.5', '1:30 7', '1:30 -', 'ABCDE1:1', 'ABCD1:1', ' 1:2', '1:1.', '1.:2', '1:2.x', '1.5:2.25', ':1:1', '1:2 -3.', '1:2 -3.25'])), 8);
    t.push(lab);
    rows.push(...t);
    // 【追加 0.10941】版 7 の部分図 (名前の行 u32 1 の後にレイヤの区分の表と中身)
    if (rnd(3) === 0) {
      rows.push(u32(row(), 4, rnd(5) ? 1 : 0)); rows[rows.length - 1][8] = rnd(5) ? 0x8a : 0;
      const ch = Array.from({ length: 1 + rnd(3) }, () => recordsOf(1 + rnd(3), groups, parts));
      rows.push(...runTable(ch.map(c => c.length), () => 0, k => (rnd(10) === 0 ? 1 : k + 1), rnd(15) === 0));
      for (const c of ch) rows.push(...c);
    }
    pos += c.length;
    contents.push(c);
  }
  for (const c of contents) {
    if (rnd(2)) rows.push(u32(row(), 4, 1), u32(row(), 4, 2));
    if (rnd(2)) rows.push(...runTable([c.length], () => 0, () => 1));
    rows.push(...c);
  }
  // 【追加 0.10941】最後の行が部品の表 (部分図を見る所が表の外を読む)
  if (rnd(12) === 0) rows.push(...[0, 0, 0, 0, 0, 0].map(() => row()), (() => { const l = row(); l.set(sj('1:1'), 8); return l; })());
  // 後ろの索引
  if (rnd(3) === 0) rows.push(u32(row(), 4, 5), u32(row(), 0, 0x200), u32(row(), 0, 0x200), u32(row(), 0, 0x200), ...recordsOf(rnd(5), 0, 0));
  // でたらめな行
  for (let i = rnd(4); i > 0; i--) { const r = row(); for (let k = 0; k < 32; k++) r[k] = rnd(3) ? 0 : rnd(256); rows.splice(rnd(rows.length + 1), 0, r); }
  return rows;
}
/** 行を XOR して 0 を省き、先頭を付けてファイルにする */
function build(rows: Row[], o: { version: string; declare: number; palette: boolean; pens: boolean; lt: boolean; decoy: number; tail: number[]; pzd: boolean; dib: boolean }): Uint8Array {
  const flat = new Uint8Array(rows.length * ROW);
  rows.forEach((r, i) => flat.set(r, i * ROW));
  const x = flat.slice();
  for (let i = flat.length - 1; i >= ROW; i--) x[i] = flat[i] ^ flat[i - ROW];
  const packed: number[] = [];
  for (let g = 0; g < x.length; g += 32) {
    const masks: number[] = [], data: number[] = [];
    for (let k = 0; k < 4; k++) {
      let m = 0;
      for (let b = 0; b < 8; b++) { const v = x[g + k * 8 + b]; if (v || g === 0 || rnd(50) === 0) { m |= 1 << b; data.push(v); } }
      masks.push(m);
    }
    packed.push(...masks, ...data);
  }
  const headBytes = [...Array.from(`DynaCAD${o.version} Ver.0.00\r\n`).map(c => c.charCodeAt(0)), 0x1a, 0, o.pzd ? 2 : 1, 0, 0, 0, ...sj('テスト'), 0];
  const pad = new Array(0x600).fill(0);
  if (o.dib) {   // 縮小画像 (8 ビットの DIB) と用紙
    const w = 1 + rnd(40), h = 1 + rnd(30), at = 40;
    const hd = new Uint8Array(40); const dv = new DataView(hd.buffer);
    dv.setUint32(0, 40, true); dv.setInt32(4, w, true); dv.setInt32(8, rnd(2) ? h : -h, true); dv.setUint16(12, 1, true); dv.setUint16(14, 8, true); dv.setUint32(32, rnd(3) ? 4 : 0, true);
    const ncol = dv.getUint32(32, true) || 256, stride = (w + 3) & ~3;
    const dib = [...hd, ...Array.from({ length: ncol * 4 }, () => rnd(256)), ...Array.from({ length: stride * h }, () => rnd(6))];
    const paper = [rnd(16), 0, rnd(2), 0, ...new Uint8Array(new Float64Array([10 + rnd(2000), 10 + rnd(2000)]).buffer)];
    pad.push(...dib.map(() => 0));
    pad.splice(at, dib.length + paper.length, ...dib, ...paper);
  }
  if (o.pens) pad.splice(0x440, 16, 0, 0, 0, 0, 0, 0xff, 0, 0, 0, 0, 0xff, 0, 0, 0, 0, 0xff);
  if (o.lt) {   // 線種の表 (「破線」の 0x58 バイト前に件数、0x54 バイト前から長さ)
    const e0 = 0x4a0, cnt = 1 + rnd(3);
    const ltb = new Uint8Array(e0 + cnt * 0x157 + 64), dv = new DataView(ltb.buffer);
    dv.setUint32(e0 - 0x58, cnt, true);
    for (let k = 0; k < cnt; k++) { const e = e0 + k * 0x157; ltb.set([0x94, 0x6a, 0x90, 0xfc, 0x31 + k], e); for (let j = 0; j < 1 + rnd(5); j++) dv.setFloat64(e - 0x54 + j * 8, 1 + rnd(50), true); }
    pad.splice(0x400, 0, ...ltb.subarray(0x400));
  }
  const pal = o.palette ? [0x77, 0xbb, 0xbb, 0, ...Array.from({ length: 1024 }, () => rnd(256)), 0x66, 0xbb, 0xcc, 0, 0xff, 0x55, 0x88, 0, rnd(256), rnd(256), rnd(256), 0, 0, 0, 0, 0, 0x77, 0xbb, 0xbb, 0] : [];
  const decoys: number[] = [];
  for (let d = 0; d < o.decoy; d++) decoys.push(...new Array(32 + rnd(10)).fill(0xff), 0, 0, 0, 0, 3, 0, 0, 0, ...Array.from({ length: rnd(300) }, () => rnd(256)));
  const pre = [...headBytes, ...pad, ...pal, ...decoys, ...new Array(32 + rnd(4)).fill(0xff)];
  if (o.declare) {
    const back = o.declare, at = pre.length - 4 + 4 - back, L = o.declare === 1 ? rnd(1 << 20) : rows.length * ROW + pick([0, 0, 0, 32, -32, 5]);
    if (at >= 0) pre.splice(at, 4, L & 0xff, (L >> 8) & 0xff, (L >> 16) & 0xff, L >>> 24);
  }
  return new Uint8Array([...pre, ...packed, ...o.tail]);
}
function tail(): number[] {
  const t: number[] = [];
  if (rnd(2)) t.push(...new Array(10).fill(0), 0x89, 0xe6, 0x96, 0xca, 0x90, 0xdd, 0x92, 0xe8, 0x31, 0);
  for (let i = rnd(4); i > 0; i--) {
    const k = rnd(4);
    if (k === 0) t.push(...Array.from({ length: rnd(30) }, () => rnd(256)), 0xff, 0xd8, 0xff, ...Array.from({ length: rnd(60) }, () => pick([0, 0xff, 0xd9, rnd(256)])), ...(rnd(2) ? [0xff, 0xd9, 0, 0, 0, 0] : []));
    else if (k === 1) { const sz = 9 + rnd(20); t.push(...u32b(0), ...u32b(8), ...u32b(rnd(3)), ...u32b(rnd(3) + 1), 0, 0, 0, 0, 1, 0, 9, 0, 0, 3, ...u32b(sz), ...Array.from({ length: sz * 2 - 10 }, () => rnd(256))); }
    else if (k === 2) { t.push(...Array.from({ length: 24 }, () => rnd(3) ? 0 : rnd(256))); t.splice(t.length - 24, 4, ...(rnd(2) ? [1, 0x80, 0, 1] : [0xff, 0xff, 0, 0])); if (rnd(2)) t.splice(t.length - 22, 2, 0, 1); t.push(0xd0, 0xcf, 0x11, 0xe0, ...Array.from({ length: 16 + rnd(20) }, () => rnd(256))); const sz = 9 + rnd(10); t.push(...u32b(2), ...u32b(0), ...u32b(1 + rnd(3)), ...u32b(1 + rnd(3)), 0, 0, 0, 0, 1, 0, 9, 0, 0, 3, ...u32b(sz), ...Array.from({ length: sz * 2 - 10 }, () => rnd(256))); }
    else t.push(...Array.from({ length: rnd(100) }, () => rnd(256)));
  }
  return t;
}
const u32b = (v: number) => [v & 255, (v >>> 8) & 255, (v >>> 16) & 255, v >>> 24];
function randomFile(): Uint8Array {
  const rows = body();
  const o = { version: pick(['16', '12', '21', '7', '9', 'X']), declare: pick([0, 0, 154, 152, 162, 1]), palette: rnd(3) === 0, pens: rnd(2) === 0, lt: rnd(3) === 0, decoy: pick([0, 0, 0, 1, 2]), tail: tail(), pzd: rnd(10) === 0, dib: rnd(2) === 0 };
  let u8 = build(rows, o);
  if (rnd(3) === 0) {   // 壊す (0 の省略の印・中身の 1 バイト、または後ろの全部の列のずれ)
    for (let i = 1 + rnd(3); i > 0; i--) { const p = 0x600 + rnd(u8.length - 0x600); u8[p] ^= 1 << rnd(8); }
  }
  if (rnd(8) === 0) u8 = u8.subarray(0, rnd(u8.length + 1));
  return u8;
}

describe('DynaCAD の読み取り (rust/kernels の dcz_doc)', () => {
  beforeEach(() => { seed = SEED; });
  test(`図面全体 ${N} 回`, () => {
    const kinds = new Map<string, number>();
    for (let i = 0; i < N; i++) {
      const u8 = randomFile();
      const r = sameParse(u8, 'i=' + i);
      const key = r.startsWith('ok') ? 'ok' : r.slice(0, 40);
      kinds.set(key, (kinds.get(key) || 0) + 1);
    }
    console.log([...kinds].sort((a, b) => b[1] - a[1]).map(([k, v]) => v + ' ' + k).join('\n'));
    expect(kinds.get('ok') || 0).toBeGreaterThan(N * 0.25);   // 読めるものが十分にある
  }, 1800000);

  test(`壊れの直し (dczRepair) ${Math.ceil(N / 10)} 回`, () => {
    for (let i = 0; i < Math.ceil(N / 10); i++) {
      const rows: Row[] = [];
      while (rows.length < 200 + rnd(3000)) rows.push(...record(3, 2));
      const d = new Uint8Array(rows.length * ROW);
      rows.forEach((r, j) => d.set(r, j * ROW));
      // 後ろの全部の行の列をずらす (XOR)。揃い直すまでのでたらめな行も
      for (let f = rnd(3); f > 0; f--) {
        const k = rnd(rows.length), cols = Array.from({ length: 1 + rnd(6) }, () => rnd(32)), v = 1 + rnd(255);
        for (let r = k; r < rows.length; r++) for (const c of cols) d[r * ROW + c] ^= v;
        for (let r = k; r < Math.min(rows.length, k + rnd(80)); r++) d[r * ROW + rnd(32)] = rnd(256);
      }
      const a = d.slice(), b = d.slice();
      const ra = dczRepair(a), rb = Ref.dczRepair(b);
      expect(ra, `KERNELS_SEED=${SEED} i=${i}`).toEqual(rb);
      expect(sha(a), `KERNELS_SEED=${SEED} i=${i}`).toBe(sha(b));
    }
  }, 1800000);

  test(`バイトをなめる関数 ${N} 回`, () => {
    for (let i = 0; i < N; i++) {
      const u8 = rnd(2) ? randomFile() : Uint8Array.from({ length: rnd(4000) }, () => pick([0, 0xff, 1, 3, 0x77, 0xbb, rnd(256)]));
      const end = pick([u8.length, rnd(u8.length + 100), 1 << 20, 0x500]), from = pick([0, rnd(u8.length + 10), u8.length]);
      const tag = `KERNELS_SEED=${SEED} i=${i}`;
      expect(DczReader.candidates(u8), tag).toEqual(Ref.DczReader.candidates(u8));
      expect(res(() => DczReader.palette(u8, end)), tag).toBe(res(() => Ref.DczReader.palette(u8, end)));
      expect(res(() => DczReader.pens(u8, end)), tag).toBe(res(() => Ref.DczReader.pens(u8, end)));
      expect(res(() => DczReader.lineTypes(u8, end)), tag).toBe(res(() => Ref.DczReader.lineTypes(u8, end)));
      expect(DczReader.images(u8, from).map(b => sha(b)), tag).toEqual(Ref.DczReader.images(u8, from).map(b => sha(b)));
      expect([...DczReader.oleImages(u8, from)].map(([k, b]) => k + sha(b)), tag).toEqual([...Ref.DczReader.oleImages(u8, from)].map(([k, b]) => k + sha(b)));
      expect(DczReader.isOleClassName(u8, from), tag).toBe(Ref.DczReader.isOleClassName(u8, from));
      for (const c of [...Ref.DczReader.candidates(u8), rnd(u8.length)]) for (const v of ['16', '9', 'X']) expect(DczReader.declaredSize(u8, c, v), tag).toBe(Ref.DczReader.declaredSize(u8, c, v));
      const rows = Math.floor(u8.length / ROW), dv = new DataView(u8.buffer, u8.byteOffset, rows * ROW);
      expect(DczReader.score(dv, rows), tag).toBe(Ref.DczReader.score(dv, rows));
      expect(JSON.stringify(dczPaper(u8)), tag).toBe(JSON.stringify(RefThumb.dczPaper(u8)));
      const ta = dczThumbnail(u8), tb = RefThumb.dczThumbnail(u8);
      expect(ta && [ta.width, ta.height, sha(new Uint8Array(ta.rgba.buffer))], tag).toEqual(tb && [tb.width, tb.height, sha(new Uint8Array(tb.rgba.buffer))]);
    }
  }, 1800000);

  test(`縮小画像との見比べ ${N} 回`, () => {
    for (let i = 0; i < N; i++) {
      const W = 1 + rnd(60), H = 1 + rnd(50);
      const rgba = Uint8ClampedArray.from({ length: W * H * 4 }, () => pick([0, 255, 255, 128, rnd(256)]));
      const thumb = { width: W, height: H, rgba };
      const S: ThumbSeg[] = Array.from({ length: rnd(40) }, () => [coord() * 100, coord() * 100, coord() * 100, coord() * 100] as ThumbSeg);
      const win = new Bounds2D(coord() * 50, coord() * 50, coord() * 500, coord() * 500);
      const tag = `KERNELS_SEED=${SEED} i=${i}`;
      expect(sha(thumbMask(thumb)), tag).toBe(sha(RefPaper.thumbMask(thumb)));
      expect(sha(rasterize(S, W, H, win)), tag).toBe(sha(RefPaper.rasterize(S, W, H, win)));
      const m = Uint8Array.from({ length: W * H }, () => rnd(5) === 0 ? 1 : 0);
      expect(sha(dilate(m, W, H)), tag).toBe(sha(RefPaper.dilate(m, W, H)));
      const ents = S.map(s => (rnd(4) ? new CadLine(new Point2D(s[0], s[1]), new Point2D(s[2], s[3]), new EntityProperties()) : new CadCircle(new Point2D(s[0], s[1]), Math.abs(s[2]), new EntityProperties())));
      const ext = new Bounds2D(-100, -100, 100 + rnd(500), 100 + rnd(500));
      expect(JSON.stringify(dczPaperScore(thumb, ents, win, ext)), tag).toBe(JSON.stringify(RefPaper.dczPaperScore(thumb, ents, win, ext)));
    }
  }, 1800000);

  test(`図形の数の上限を小さくして ${Math.ceil(N / 5)} 回`, () => {   // 【追加 0.10942】
    try {
      for (let i = 0; i < Math.ceil(N / 5); i++) { budget.n = 1 + rnd(40); sameParse(randomFile(), 'i=' + i + ' 上限 ' + budget.n); }
    } finally { budget.n = 0; }
  }, 1800000);

  // 【追加 0.10942】部品を裏返して・倍率を付けて置いたときの楕円弧・円弧・塗り (乱数の図面ではまず出ない形を手で組む)
  test('裏返して置いた部品の弧と塗り', () => {
    const hd = (t: number, n: number, part: boolean) => { const r = u32(row(), 4, n); r.set([t, 0, part ? 0x20 : 0, 0xc0], 0); r.set([0, 0, 255], 8); return r; };
    const pr = (t: number, x: number, y: number, a = 0, b = 0) => { const r = f64(f64(row(), 16, x), 24, y); r[0] = t; if (a) u32(r, 4, a); if (b) u32(r, 8, b); return r; };
    const ell = (part: boolean) => [hd(0x8d, 8, part), pr(0x8d, 0, 0), pr(0x8d, 5, 5), pr(0x8d, 10, 0), pr(0x8d, 30, 20), pr(0x8d, 10, 90), pr(0x8d, 0, 0), pr(0x8d, 0, 0)];
    const arc = (part: boolean) => [hd(0x8b, 7, part), pr(0x8b, 0, 0), pr(0x8b, 5, 5), pr(0x8b, 4, 0), pr(0x8b, 15, 120), pr(0x8b, 0, 0), pr(0x8b, 0, 0)];
    const fill = (part: boolean) => [hd(0x94, 7, part), pr(0x94, 0, 0), pr(0x94, 1, 1, 1, 11), pr(0x94, 0, 0), pr(0x94, 0, 0), pr(0x94, 0, 0), pr(0x94, 0, 0)];
    const pat = (part: boolean) => [hd(0x94, 7, part), pr(0x94, 0, 0), pr(0x94, 2, 1, 1, 12), pr(0x94, 0, 0), pr(0x94, 0, 0), pr(0x94, 0, 0), pr(0x94, 0, 0)];
    let checked = 0;
    for (const [a, b, c, e] of [[-0.5, 0, 0, 0.5], [0.5, 0, 0, 0.5], [0, 2, 2, 0], [1, 0, 0, -1], [-3, 0, 0, 3], [2, 0, 0, 2], [0.7, -0.7, 0.7, 0.7]]) {
      const ins = [hd(0x81, 2, false), pr(0x81, 1, 2), hd(0x10, 7, false), pr(0x10, 0, 0), pr(0x10, 100, 100, 1), pr(0x10, 1, 1), pr(0x10, 0, 0), pr(0x10, a, b), pr(0x10, c, e)];
      const bound = [hd(0x91, 6, false), pr(0x91, 0, 0), pr(0x91, 0, 0, 4), pr(0x91, 7, 0), pr(0x91, 7, 7), pr(0x91, 0, 7)];
      const content = [...ell(true), ...arc(true), ...fill(true), ...pat(true)];
      const rows: Row[] = [...layerRows(1), ...runTable([ins.length], () => 0, () => 1), ...ins, ...runTable([bound.length, bound.length], () => 0x200, () => 0), ...bound, ...bound.map(r => r.slice())];
      rows.push(f64(f64(u32(u32(row(), 4, 0), 8, content.length), 16, -10), 24, -10), f64(f64(row(), 16, 1e4), 24, 1e4), f64(f64(row(), 16, 0), 24, 0), row(), row(), row());
      const lab = row(); lab.set(sj('1:1'), 8); rows.push(lab);
      rows.push(...runTable([content.length], () => 0, () => 1), ...content);
      const u8 = build(rows, { version: '16', declare: 0, palette: false, pens: false, lt: false, decoy: 0, tail: [], pzd: false, dib: false });
      sameParse(u8, 'matrix ' + [a, b, c, e]);
      const m = (DczReader.parse(u8.slice().buffer, 'x.dcz') as unknown as { _dcz: { insertsDrawn: number; counts: Record<string, number> } })._dcz;
      if (m.insertsDrawn && m.counts['楕円弧'] && m.counts['円弧'] && m.counts['塗りつぶし']) checked++;
    }
    expect(checked).toBe(7);   // 部品を置いて、弧と塗りを描いた
  });

  const dirs = (process.env.KERNELS_DCZ || '').split(';').filter(Boolean);
  test.skipIf(!dirs.length)('実物', () => {
    const files = dirs.flatMap(d => (fs.statSync(d).isDirectory() ? fs.readdirSync(d).filter(f => /\.(dcz|pzd|bcz)$/i.test(f)).map(f => path.join(d, f)) : [d]));
    for (const f of files) {
      const u8 = new Uint8Array(fs.readFileSync(f));
      const r = sameParse(u8, f);
      console.log(path.basename(f), r.slice(0, 80));
    }
  }, 3600000);
});

test('比べた図面のほうが多い (0.12891)', () => { process.stderr.write(`dcz: 比べた ${compared}、除いた ${oddDocs}\n`); expect(compared).toBeGreaterThan(oddDocs * 3); });
