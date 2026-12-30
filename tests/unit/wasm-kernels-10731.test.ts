// 【追加 0.10731】一太郎の文書 1 枚の読みの段取り (readJtd の読む順・図の見分けの順・図形と画像の置き場・数え・注意書き) を rust/kernels (jtd_read.rs) に
// 移したものが、0.10652 までの TypeScript (tests/unit/ref/jtd-read-ts.ts に凍結) と同じ物を返すかを比べる。比べ方は jtd-compare.ts の fp
// (鍵の順・型付き配列の中身・Map・同じ物を指し合う所まで)。回数は KERNELS_FUZZ (既定 400)、種は KERNELS_SEED。
// 作りの部品 (画像・JSSnapShot32・DIB・本文の単位・枠の文字・図形) は wasm-kernels-9891・10611・10651 のものを写した。
// 書式付きの本文 (ブロック格納庫) は作者の見本 19,459 個で比べる (jtd-compare.ts の compareReadJtd)
import { writeFileSync } from 'node:fs';
import { afterAll, describe, expect, test } from 'vitest';
import { readJtd } from '../../src/office-core/jtd/read';
import type { JtdLink, JtdPart } from '../../src/office-core/jtd/read';
import * as RefRead from './ref/jtd-read-ts';
import * as RefFig from './ref/jtd-figure-ts';
import { canon, run } from './jtd-compare';
import { crc32 } from '../../src/common/archive/crc32';

const N = Number(process.env.KERNELS_FUZZ || 400);
let seed = Number(process.env.KERNELS_SEED || 10731) >>> 0;
const rnd = (n: number) => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return n <= 0 ? 0 : Math.floor((seed / 4294967296) * n); };
const pick = <T,>(a: T[]): T => a[rnd(a.length)];
const be16 = (v: number) => [v >> 8 & 255, v & 255];
const be32 = (v: number) => [v >>> 24 & 255, v >>> 16 & 255, v >>> 8 & 255, v & 255];
const le16 = (v: number) => [v & 255, v >> 8 & 255];
const le32 = (v: number) => [v & 255, v >>> 8 & 255, v >>> 16 & 255, v >>> 24 & 255];
const ascii = (s: string) => [...s].map(c => c.charCodeAt(0));
const bytes = (n: number) => Array.from({ length: n }, () => rnd(256));
/** ときどき 1〜3 バイトを壊す・切る・足す */
const spoil = (a: number[]) => {
  if (!rnd(4)) for (let k = 1 + rnd(3); k > 0 && a.length; k--) a[rnd(a.length)] = rnd(256);
  if (!rnd(8)) a.length = rnd(a.length + 1);
  if (!rnd(10)) a.push(...bytes(1 + rnd(20)));
  return a;
};
function same(tag: string, a: () => unknown, b: () => unknown) {
  const x = run(a), y = run(b);
  if (x === y) return;
  let where = '';
  try {
    const p = canon(a()), q = canon(b());
    for (let i = 0; i < Math.max(p.length, q.length); i++) if (p[i] !== q[i]) { where = '\n新 ' + p[i]?.slice(0, 300) + '\n前 ' + q[i]?.slice(0, 300); break; }
  } catch { /* どちらかが例外 */ }
  expect(x.slice(0, 200) + where, tag).toBe(y.slice(0, 200));
}

// ---- 埋め込みの画像・DIB・JSSnapShot32 (wasm-kernels-9891 から) ----
function jpeg(): number[] {
  const seg = (m: number, body: number[]) => [0xff, m, ...be16(body.length + 2), ...body];
  const out = [0xff, 0xd8];
  for (let k = rnd(4); k > 0; k--) out.push(...seg(pick([0xe0, 0xe1, 0xdb, 0xc4, 0xfe]), bytes(rnd(30))));
  if (rnd(8)) out.push(...seg(pick([0xc0, 0xc0, 0xc1, 0xc2, 0xc3]), [8, ...be16(pick([1, 16, 600, 0, 7000])), ...be16(pick([1, 16, 800, 0, 9000])), 3, ...bytes(9)].slice(0, pick([15, 15, 5]))));
  if (!rnd(6)) out.push(0xff, pick([0xd0, 0x01, 0xff, 0x00, 0xd9]));
  if (rnd(8)) out.push(...seg(0xda, [3, ...bytes(9)].slice(0, pick([10, 10, 3]))));
  out.push(...bytes(rnd(60)));
  if (rnd(3)) out.push(0xff, 0xd9);
  return out;
}
function png(): number[] {
  const chunk = (t: string, d: number[]) => { const c = new Uint8Array([...ascii(t), ...d]); return [...be32(d.length), ...c, ...be32(rnd(15) ? crc32(c) : rnd(2 ** 32))]; };
  const out = [137, 80, 78, 71, 13, 10, 26, 10];
  if (rnd(10)) out.push(...chunk('IHDR', [...be32(pick([1, 30, 0, 9000])), ...be32(pick([1, 20, 0, 9000])), 8, 2, 0, 0, 0].slice(0, rnd(10) ? 13 : 12)));
  for (let k = rnd(3); k > 0; k--) out.push(...chunk(pick(['tEXt', 'IDAT', 'IDAT', 'gAMA', 'IHDR']), bytes(rnd(30))));
  if (rnd(8)) out.push(...chunk('IEND', rnd(10) ? [] : [1]));
  return out;
}
function gif(): number[] {
  const w = pick([1, 10, 300, 0]), h = pick([1, 10, 200, 0]);
  const gct = rnd(2) ? 0x80 | rnd(8) : 0;
  const out = [...ascii(pick(['GIF89a', 'GIF87a'])), ...le16(w), ...le16(h), gct, 0, 0];
  if (gct) out.push(...bytes(3 * 2 ** ((gct & 7) + 1)));
  const blocks = () => { const o: number[] = []; for (let k = rnd(3); k > 0; k--) { const n = 1 + rnd(20); o.push(n, ...bytes(n)); } o.push(0); return o; };
  for (let k = 1 + rnd(3); k > 0; k--) {
    if (rnd(3)) out.push(0x21, pick([0xf9, 0xfe, 0xff]), ...blocks());
    else {
      const lct = rnd(3) ? 0 : 0x80 | rnd(3);
      out.push(0x2c, ...le16(rnd(3)), ...le16(rnd(3)), ...le16(Math.max(1, w - 2 - rnd(3))), ...le16(Math.max(1, h - 2 - rnd(3))), lct);
      if (lct) out.push(...bytes(3 * 2 ** ((lct & 7) + 1)));
      out.push(pick([2, 8, 1, 9]), ...blocks());
    }
  }
  if (rnd(8)) out.push(0x3b);
  return out;
}
function emf(): number[] {
  const W = 100 + rnd(900), H = 100 + rnd(900);
  const head = [...le32(1), ...le32(108), ...le32(0), ...le32(0), ...le32(W), ...le32(H), ...le32(0), ...le32(0), ...le32(W * 10), ...le32(H * 10), ...ascii(' EMF'),
    ...le32(0x10000), ...le32(0), ...le32(3), ...le16(0), ...le16(0), ...le32(0), ...le32(0), ...le32(0), ...le32(1024), ...le32(768), ...le32(320), ...le32(240), ...le32(0), ...le32(0), ...le32(0)];
  while (head.length < 108) head.push(0);
  const recs: number[] = [];
  for (let k = rnd(4); k > 0; k--) recs.push(...le32(43), ...le32(24), ...le32(rnd(W)), ...le32(rnd(H)), ...le32(rnd(W)), ...le32(rnd(H)));   // 長方形
  recs.push(...le32(14), ...le32(20), ...le32(0), ...le32(0), ...le32(20));
  const all = [...head, ...recs];
  all.splice(48, 4, ...le32(all.length));
  return all;
}
/** /EmbedItems/Embedding N/Contents の形 (頭・元の場所・中身) */
function contents(): Uint8Array {
  const L = pick([0, 4, 30, 255, rnd(60)]), n = pick([0, 0, 0, 1, 2, 5]);
  const r = rnd(10);
  const body = r < 3 ? jpeg() : r < 5 ? png() : r < 7 ? gif() : r < 9 ? emf() : bytes(rnd(120));
  const start = 42 + L + 24 * n;
  const head = bytes(start);
  head.splice(0, 4, pick([9, 9, 4, 7, 8, 3, 10]), rnd(12) ? 0 : 1, rnd(12) ? 1 : 0, 0);
  head[16] = L;
  head.splice(19 + L, 4, ...le32(n));
  if (rnd(6)) head.splice(start - 4, 4, ...le32(rnd(10) ? body.length : pick([0, body.length + 5, 3])));
  else { head.splice(start - 4, 4, ...le32(0)); head.push(...le32(rnd(10) ? body.length : body.length + 9)); }
  return new Uint8Array(spoil([...head, ...body]));
}
/** DIB\0 の頭 + BITMAPINFOHEADER + パレット・マスク + 画素 */
function dib(): Uint8Array {
  const bits = pick([1, 4, 8, 16, 24, 32, 2]), comp = pick([0, 0, 3, 1]), w = pick([1, 3, 17, 0, -2, 40]), h = pick([1, 5, -5, 0, 30]);
  const used = pick([0, 0, 2, 300]);
  const head = [...ascii('DIB\0'), ...bytes(28), ...le32(rnd(10) ? 40 : 12), ...le32(w), ...le32(h), ...le16(rnd(10) ? 1 : 2), ...le16(bits), ...le32(comp), ...bytes(12), ...le32(used), ...bytes(4)];
  const colors = bits <= 8 ? (used && used <= 1 << bits ? used : 1 << bits) : 0;
  const rest = bytes((comp === 3 ? 12 : 0) + colors * 4 + Math.ceil(Math.max(0, w) * bits / 32) * 4 * Math.abs(h) + pick([0, 0, 3, -1]));
  return new Uint8Array(spoil([...head, ...rest]));
}

// ---- JSSnapShot32 ----
const TEXT_UNITS = [0x41, 0x3042, 0x20, 0x26, 0x3c, 0x22, 0x27, 0xff76, 0x7e, 0x5, 0xd83d, 0xde00, 0xd800, 0x3000, 0x31];
const rec = (type: number, body: number[]) => { while ((body.length + 8) % 4) body.push(0); return [...le32(body.length + 8), ...le32(type), ...body]; };
const i32 = (v: number) => le32(v | 0);
const utf16 = (u: number[]) => u.flatMap(le16);
function snapRecord(): number[] {
  const t = rnd(24);
  if (t === 0) return rec(155, [...bytes(32), ...utf16(Array.from({ length: rnd(34) }, () => pick([0x4d, 0xff33, 0x660e, 0x3c, 0x1, 0x20]))), 0, 0, ...bytes(rnd(4))]);
  if (t === 1) {   // 書体の物
    const body = bytes(192);
    body.splice(4, 4, ...le32(rnd(4)));   // +12 番号
    body.splice(20, 4, ...le32(pick([24, 24, 0, 300])));   // +28 書体の領域
    body.splice(28, 4, ...le32(pick([120, 120, 0, 900])));   // +36 書式の領域
    body.splice(60, 66, ...utf16(Array.from({ length: 32 }, (_, i) => i < 3 + rnd(10) ? pick([0x4d, 0x660e, 0x41]) : 0)), 0, 0);
    body.splice(136, 4, ...i32(pick([350, 0, -5, 1200])));
    body.splice(156, 4, ...i32(pick([0, 900, -450])));
    return rec(148, body);
  }
  if (t === 2) return rec(pick([96, 101]), [...le32(rnd(4))]);
  if (t === 3) return rec(159, [...bytes(12), ...i32(pick([350, 0, 100, -3])), ...bytes(16), ...i32(pick([0, 900, 1800, 15]))]);
  if (t === 4) return rec(36, [...i32(rnd(2000) - 500), ...i32(rnd(2000) - 500)]);
  if (t === 5) return rec(40, [...i32(pick([1, 2, 3, 0, -1])), ...i32(pick([1, 2, 3, 0, 7])), ...i32(pick([1, 2, 3, -2])), ...i32(pick([1, 2, 3, 0]))]);
  if (t === 6) return rec(163, [...bytes(8), ...le32(pick([0xffffff, 0x0000ff, rnd(2 ** 24)])), ...i32(pick([0, 1, 5, 40]))]);
  if (t === 7) return rec(165, [...bytes(8), ...le32(rnd(2 ** 24))]);
  if (t === 8) return rec(113, [...le32(pick([0xffffff, rnd(2 ** 24)]))]);
  if (t === 9) return rec(117, [...bytes(4), ...i32(rnd(3))]);
  if (t === 10) return rec(pick([76, 77]), []);
  if (t === 11) return rec(79, [...bytes(4), ...i32(pick([18, 0, 40]))]);
  if (t === 12) { const c = rnd(4); return rec(193, [...le32(c + (rnd(6) ? 0 : 3)), ...bytes(4), ...Array.from({ length: c }, () => [...i32(rnd(3000)), ...i32(rnd(3000))]).flat()]); }
  if (t === 13) return rec(194, [...i32(rnd(3000)), ...i32(rnd(3000)), ...i32(rnd(3000)), ...i32(pick([rnd(3000), 2 ** 31 - 1]))]);
  if (t === 14) {
    const c = pick([2, 3, 4, 1, 6]), pts = Array.from({ length: c }, () => [rnd(3000), rnd(3000)]);
    if (rnd(2)) pts[c - 1] = pts[0].slice();
    return rec(195, [...le32(c + (rnd(8) ? 0 : 2)), ...bytes(8), ...pts.flatMap(q => [...i32(q[0]), ...i32(q[1])])]);
  }
  if (t === 15) {
    const z = rnd(3) ? [0, 0, 0, 0] : [rnd(200) - 100, rnd(200) - 100, rnd(200) - 100, rnd(200) - 100];
    return rec(197, [...i32(rnd(3000)), ...i32(rnd(3000)), ...i32(rnd(3000)), ...i32(rnd(3000)), ...i32(rnd(3000)), ...i32(rnd(3000)), ...z.flatMap(i32)]);
  }
  if (t < 19) {   // 文字
    const n = 1 + rnd(6), units = Array.from({ length: n }, () => pick(TEXT_UNITS)), tb = Math.ceil(n * 2 / 4) * 4, adv = rnd(4) ? n * 4 : 0;
    const body = [...i32(pick([100, 200, 300, rnd(3000)])), ...i32(pick([50, 50, 80, rnd(3000)])), ...bytes(8), ...le32(tb), ...le32(n), ...le32(adv), ...bytes(8), ...utf16(units)];
    while (body.length < 36 + tb) body.push(0);
    for (let i = 0; i < adv / 4; i++) body.push(...i32(pick([100, 50, 0, -20])));
    return rec(200, body);
  }
  if (t < 22) {   // 画像
    const bits = pick([8, 24, 32, 16]), w = 1 + rnd(9), h = 1 + rnd(7), stride = Math.ceil(w * bits / 8) + pick([0, 0, 1, 3]), po = 60, px = bits === 8 ? 60 + 1024 : 60;
    const data = px + stride * h;
    const area = bytes(data);
    area.splice(16, 4, ...i32(rnd(10) ? w : 0)); area.splice(20, 4, ...i32(h)); area.splice(24, 4, ...le32(stride)); area.splice(32, 4, ...le32(bits));
    area.splice(44, 4, ...le32(po)); area.splice(48, 4, ...le32(rnd(10) ? px : px + 4));
    return rec(199, [...bytes(16), ...le32(data), ...area]);
  }
  return rec(rnd(300), bytes(rnd(20)));
}
function snapshot(): Uint8Array {
  const recs: number[][] = Array.from({ length: rnd(25) }, snapRecord);
  const body = recs.flat();
  const head = [...ascii('JSSnapShot32'), ...bytes(32)];
  head.push(...ascii('GCI\0'));
  while (head.length < 128) head.push(0);
  const total = 128 + body.length;
  const W = pick([3000, 1000, 0, 200000, 500]), H = pick([3000, 800, 0, 100]);
  head.splice(36, 4, ...le32(total - 32)); head.splice(56, 4, ...le32(recs.length + (rnd(15) ? 0 : 1))); head.splice(60, 4, ...le32(total - 128));
  head.splice(72, 4, ...le32(W)); head.splice(76, 4, ...le32(H));
  const all = [...head, ...body];
  if (!rnd(12)) all[rnd(all.length)] = rnd(256);
  return new Uint8Array(all);
}

// ---- 本文の単位・枠の文字 (wasm-kernels-10611 から) ----
// ---- 枠の文字 (LayoutBoxText): TextV.01 の区間を並べる (宣言の長さの食い違い・途中の印・奇数の長さ・前のごみ) ----
const UNIT_POOL = [0x1c, 0x1d, 0x1e, 0x1f, 0x0a, 0x0c, 0x0e, 0x10, 0x0b, 0x09, 0x0d, 0, 1, 2, 3, 7, 0x12, 0x30, 0x507, 0xa3, 0x50, 0x7fff, 0xffff,
  0xd800, 0xdc00, 0xfe00, 0x3000, 0x3042, 0x41, 0xfeff, 0x20, 0x82, 19, 0x400, 0x200b];
function units(): number[] {
  const u: number[] = [];
  for (let n = rnd(4) ? rnd(80) : rnd(1500); u.length < n;) {
    const r = rnd(10);
    if (r === 0) u.push(28, 0, 14, 0, 48, 65535, 0x507, 0x12, rnd(9), 0, 14, 0, 0, 31, 28, 1, 7, 0, 0, 1, 29, 2, 30, 5, 0, 1, 31);   // 画像の参照
    else if (r === 1) u.push(28, 1, 7, 0, rnd(2), pick([1, 3, 19, 0x82]), 29, ...Array.from({ length: rnd(6) }, () => 0x3042 + rnd(50)), ...(rnd(3) ? [30, rnd(4), 31] : []));   // インライン
    else if (r === 2) u.push(28, 0x30, 7, rnd(3), 7, 0, 0x30, pick([31, 28]));   // セルの始まり
    else if (r === 3) u.push(...Array.from({ length: rnd(20) }, () => 0x3042 + rnd(80)));
    else u.push(pick(UNIT_POOL));
  }
  return u;
}
function boxes(): Uint8Array {
  const all: number[] = [];
  for (let k = rnd(5) ? rnd(5) : rnd(40); k > 0; k--) {
    if (!rnd(3)) all.push(...Array.from({ length: rnd(9) }, () => rnd(256)));
    const u = units().flatMap(be16);
    if (!rnd(6)) u.push(rnd(256));
    const n = u.length >> 1;
    all.push(...ascii('TextV.01'), ...be32(rnd(5) ? n : pick([0, n + 3, n * 3, 0xffffffff, Math.max(0, n - 4)])), ...u);
  }
  if (!rnd(8)) all.push(...ascii('TextV.0'));
  return new Uint8Array(all);
}


// ---- 図形 (wasm-kernels-10651 から) ----
const coord = () => pick([0, 10, 100, 400, -50, 2000, rnd(4000), -rnd(4000), 0x7fffffff, -0x80000000, 3999999]);
const color = () => pick([0, 0x00ffffff, 0x000000ff, rnd(0x7fffffff)]);
/** 輪郭 (印 2 バイト、種類、長さ (種類の語から)、線の印、太さ、色、…) */
function outline(): number[] {
  const t = pick([0x6004, 0x6006, 0x6009, 0x6009, 0x6306, 0x6309, 0x6001, 0x1234]);
  const head = (len: number) => [0, 0, ...le16(t), ...be16(len), ...be16(pick([0, 0, 0x8000, rnd(65536)])), ...be16(pick([0, 1, 10, 400, 401, 8])), ...be32(color())];
  let rest: number[];
  if (t === 0x6004) rest = [0, 0, ...be32(coord()), ...be32(coord()), ...be16(rnd(2) ? rnd(300) : 0), ...be16(rnd(300))];
  else {
    const n = pick([0, 1, 2, 3, 4, 7, rnd(20)]);
    rest = [...be32(rnd(12) ? n : pick([-1, n + 5, 1000000])), ...Array.from({ length: n }, () => [...be32(coord()), ...be32(coord())]).flat()];
    if (t & 1) {   // 曲線: 制御の向き 2 × (n − 1) と印
      if (rnd(6)) rest.push(...Array.from({ length: Math.max(0, 2 * (n - 1)) }, () => [...be32(rnd(3) ? 0 : coord() >> 4), ...be32(rnd(3) ? 0 : coord() >> 4)]).flat());
      if (rnd(4)) rest.push(...Array.from({ length: Math.max(0, n - 1) }, () => pick([0x30, 0x31, 0x02, 0x32, 0, 0x10])));
    }
  }
  const len = 12 + rest.length;
  return [...head(rnd(10) ? len : pick([0, 4, len - 3, len + 40])), ...rest];
}
/** 図形のレコード 1 つ (深さ d) */
function record(d: number): number[] {
  const r = rnd(d > 2 ? 4 : 7);
  const fix = (ty: number, count: number, body: number[]) => {
    const len = 8 + body.length;
    return [1, 0, ...le16(ty), ...be16(rnd(15) ? len : pick([4, len - 2, len + 9])), ...be16(count), ...body];
  };
  if (r === 0) {   // 形 600a
    const m = 1 + rnd(3), outs = Array.from({ length: m }, () => outline());
    const box = [coord(), coord(), coord(), coord()];
    let off = 8 + 36 + 2 * m;
    const offs: number[] = [];
    for (const o of outs) { offs.push(rnd(12) ? off : rnd(200)); off += o.length; }
    const pat = pick([0, 0, 5, 256, 3, -1]);
    return fix(0x600a, pick([1, m, 0x8001]), [...le32(0), ...le32(pat), ...le16(pick([0, 8, 20, 500, 3])), 0, 0, ...box.flatMap(be32), ...be32(color()), ...be32(color()), ...offs.flatMap(be16), ...outs.flat()]);
  }
  if (r === 1) {   // 線 6001・6301・6005
    const t = pick([0x6001, 0x6301, 0x6101, 0x6005, 0x6305]);
    if ((t & 0xff) === 1) return fix(t, pick([0, 0x8000]), [...be16(pick([0, 10, 500])), ...be32(color()), 0, 0, ...[coord(), coord(), coord(), coord()].flatMap(be32)]);
    const k = pick([0, 1, 2, 3, 6]);
    return fix(t, pick([0, 0x8000]), [...be16(pick([0, 10, 500])), ...be32(color()), ...be32(rnd(10) ? k : k + 3), ...Array.from({ length: k }, () => [...be32(coord()), ...be32(coord())]).flat()]);
  }
  if (r === 2) {   // 輪郭そのもの (6004・6006・6009 の記録)
    const o = outline();
    return fix(o[2] | o[3] << 8, pick([0, 0x8000]), o.slice(6));
  }
  if (r === 3) {   // テクスチャ 600f (FDMBitmap の位置と長さは texAt・texLen)
    const out = [1, 0, ...le16(0x600f), ...be16(34), ...be32(coord()), ...be32(coord()), ...be32(coord()), ...be32(coord()), 0, 0, 0, 0, ...be32(rnd(8) ? 0 : rnd(100)), ...be32(rnd(8) ? texLen : rnd(5000))];
    return out;
  }
  if (r === 4 || r === 5) {   // 組 600b
    const kids = Array.from({ length: rnd(4) }, () => record(d + 1));
    let off = 8 + 44 + 2 * kids.length;
    const offs: number[] = [];
    for (const k of kids) { offs.push(rnd(10) ? off : pick([0, 8, 1000, 8 + 44])); off += k.length; }
    return fix(0x600b, pick([kids.length, kids.length + 2, 0]), [...bytes(12).map(() => 0), ...[coord(), coord(), coord(), coord()].flatMap(be32), ...new Array(16).fill(0), ...offs.flatMap(be16), ...kids.flat()]);
  }
  return bytes(rnd(20));
}
let texLen = 0;
/** FDMBitmap: 24 ビットの絵 (頭 32 バイト) */
function bitmap(): Uint8Array {
  const w = pick([1, 2, 3, 5, 0, 5000]), h = pick([1, 2, 4, 0]), st = rnd(6) ? (w * 3 + rnd(3)) : 1, at = 32;
  const head = [...new Array(16).fill(0), ...be16(w), ...be16(h), ...be16(st), ...be16(rnd(8) ? 24 : 32), 0, 0, 0, 0, ...be32(rnd(10) ? at : -5)];
  const px = bytes(Math.min(st * h, 200) + (rnd(5) ? 0 : -1));
  const all = [...head, ...px];
  texLen = all.length;
  return new Uint8Array(all);
}
function vector(): Uint8Array {
  const all: number[] = [];
  for (let k = rnd(5) ? 1 + rnd(4) : rnd(20); k > 0; k--) {
    all.push(...record(0));
    if (!rnd(3)) {   // 形の中の線 (手前の形の外形で描いたもの alt を作る): 外形 0,0〜1000,800 の形と、その中の線
      const sq = [0, 0, ...le16(0x6006), ...be16(44), 0, 0, 0, 8, ...be32(0), ...be32(4), ...[0, 0, 1000, 0, 1000, 800, 0, 800].flatMap(be32)];
      all.push(1, 0, ...le16(0x600a), ...be16(8 + 38 + sq.length), ...be16(1), ...le32(0), ...le32(0), ...le16(8), 0, 0, ...[pick([0, -5]), 0, 1000, pick([800, 805])].flatMap(be32), ...be32(0xffffff), ...be32(0xff), ...be16(8 + 38), ...sq);
      all.push(1, 0, ...le16(pick([0x6001, 0x6005])), ...be16(8 + 2 + 4 + 2 + 16 + 4), ...be16(0), ...be16(10), ...be32(0xff00), 0, 0, ...[rnd(1000), rnd(800), rnd(1000), rnd(800)].flatMap(be32), 0, 0, 0, 0);
    }
  }
  if (!rnd(6)) for (let k = 1 + rnd(3); k > 0 && all.length; k--) all[rnd(all.length)] = rnd(256);
  return new Uint8Array(all);
}


// ---- 文書 1 枚 ----
/** 本文 (SsmgV.01 + TextV.01)。frames の番号を指す画像の参照を混ぜる */
function body(ids: number[]): Uint8Array {
  const u = units();
  for (let k = rnd(4); k > 0 && ids.length; k--) u.splice(rnd(u.length + 1), 0, 31, 0x3042, 28, 0, 14, 0, 48, 65535, 0x507, 0x12, pick(ids), 0, 14, 0, 0, 31, 28, 1, 7, 0, 0, 1, 29, 2, 30, 5, 0, 1, 31);
  if (!rnd(6)) return new Uint8Array(u.flatMap(be16));   // 頭の無い流れ
  const all = [...ascii('SsmgV.01'), ...bytes(12), ...ascii('TextV.01'), ...be32(rnd(8) ? u.length : u.length + 5), ...u.flatMap(be16)];
  return new Uint8Array(all);
}
/** OLE 複合文書でない一太郎文書 (本文の断片を散らしたもの) */
function loose(): Uint8Array {
  const all: number[] = [];
  for (let k = rnd(4); k > 0; k--) { all.push(...bytes(rnd(40))); const u = units(); all.push(...ascii('SsmgV.01'), ...bytes(12), ...ascii('TextV.01'), ...be32(u.length), ...u.flatMap(be16)); }
  all.push(...bytes(rnd(30)));
  return new Uint8Array(all);
}
interface Fr0 { id: number; kind: number; item: number; x: number; y: number; w: number; h: number; fixed: number; onText: number; hAlign: number; wrap: number }
/** /Frame (links と frames_of の両方が読める形: 頭 16 バイト、件数は +14、記録は 0x102・56 バイト) */
function frameBytes(fs: Fr0[]): Uint8Array {
  const out = [...bytes(8), ...be16(1), ...be16(4), ...bytes(2), ...be16(fs.length)];
  for (const f of fs) {
    const w = (i: number, v: number) => body2.splice(i * 2, 2, ...be16(v));
    const body2 = bytes(56);
    w(1, f.id); w(2, f.kind); w(4, f.item); w(5, f.onText); w(6, f.fixed); w(9, f.hAlign); w(25, f.wrap);
    body2.splice(22, 16, ...be32(f.x), ...be32(f.y), ...be32(f.w), ...be32(f.h));
    out.push(...be16(rnd(20) ? 0x102 : 0x101), ...be16(56), ...body2);
  }
  if (!rnd(15)) out.push(1);
  return new Uint8Array(out);
}
/** /EmbedItems/EmbeddingInfo (番号と枠の番号・大きさ) */
function infoBytes(items: { n: number; ref: number; w: number; h: number }[]): Uint8Array {
  const utf16 = (u: number[]) => u.flatMap(le16);
  const out = [...le32(items.length), ...bytes(12)];
  for (const it of items) {
    const name = pick(['', 'HANAKO.Document.12', 'JS.PictureCtrl.1', 'Excel.Sheet.8', 'Paint.Picture']);
    const nb = utf16([...name].map(c => c.charCodeAt(0)));
    out.push(...bytes(8), ...le32(it.n), ...bytes(30), ...le32(nb.length), ...nb, ...le32(it.ref), ...le32(it.w + pick([0, 0, 5, 20000])), ...le32(it.h), ...bytes(68));
  }
  if (!rnd(12)) out.push(1);
  return new Uint8Array(out);
}
function press(): Uint8Array {
  const r = rnd(10);
  if (r < 3) return snapshot();
  if (r < 5) return dib();
  if (r < 8) return new Uint8Array(spoil([...ascii('ENHMETA\0'), ...bytes(24), ...emf()]));   // ENHMETA の包みの EMF
  return new Uint8Array(bytes(rnd(200)));
}
function sheet() {
  const nE = rnd(5);
  const ns = Array.from({ length: nE + rnd(3) }, () => rnd(8));
  const embeds: JtdPart[] = Array.from({ length: nE }, (_, i) => ({ n: ns[i], bytes: rnd(3) ? contents() : dib() }));
  const presses: JtdPart[] = Array.from({ length: rnd(5) }, () => ({ n: pick(ns.length ? ns : [0]), bytes: press() }));
  const stores: [number | null, Uint8Array, Uint8Array | null][] = Array.from({ length: rnd(3) }, () => [rnd(2) ? null : rnd(3), vector(), rnd(3) ? bitmap() : null]);
  const figs = stores.flatMap(([, v, bm]) => RefFig.JtdFig.figures(v, bm));
  const fs: Fr0[] = Array.from({ length: rnd(7) }, (_, i) => {
    const g = figs.length && rnd(3) ? pick(figs) : null;
    const [w, h] = g ? [g.w + rnd(21) - 10, g.h] : [pick([0, 1000, 5000, rnd(9000)]), pick([0, 800, 3000, rnd(9000)])];
    return { id: rnd(6) ? i : rnd(4), kind: g ? 4 : pick([1, 2, 4, 3]), item: rnd(5), x: rnd(20000) - 1000, y: rnd(30000), w, h, fixed: pick([0, 2, 1]), onText: pick([0, 1]), hAlign: pick([0, 2]), wrap: pick([0, 0x80, 0x100, 0x84, 0x200]) };
  });
  const items = Array.from({ length: rnd(5) }, () => { const f = fs.length ? pick(fs) : { id: rnd(4), w: 100, h: 100 }; return { n: pick(ns.length ? ns : [0]), ref: f.id, w: f.w, h: f.h }; });
  const ids = fs.map(f => f.id);
  const link: JtdLink | null = rnd(8) ? {
    info: rnd(5) ? infoBytes(items) : null, frame: rnd(6) ? frameBytes(fs) : null, box: null, figs: rnd(3) ? stores : [],
    bg: rnd(4) ? null : new Uint8Array(bytes(rnd(40))), note: rnd(4) ? null : new Uint8Array(bytes(rnd(40))),
  } : null;
  const b = rnd(25) ? body(ids) : pick([null, new Uint8Array(0)]);
  return { b, box: rnd(3) ? boxes() : pick([null, new Uint8Array(0)]), embeds, link, presses, view: rnd(3) ? null : new Uint8Array(bytes(rnd(30))) };
}

// 【追加 0.12581】一番外側の楕円 (6004) を絵にするようにしたので、それのある並びは前の TypeScript と比べない (jtd-press-12581.test.ts で確かめる)
const topEllipse = (v: Uint8Array) => { for (let o = 0; o + 8 <= v.length;) { const ln = v[o + 4] << 8 | v[o + 5]; if (ln < 8 || o + ln > v.length) break; if (((v[o + 2] | v[o + 3] << 8) & 0xfcff) === 0x6004) return true; o += ln; } return false; };
const cov: Record<string, number> = {};
afterAll(() => { if (process.env.COV10731) writeFileSync('/tmp/cov10731.json', JSON.stringify(cov)); });
/** 【追加 0.12381】花子の図の控え (gci) は、枠の比に合わせるなど前の TypeScript と変えた (gci-12301.test.ts) ので、幅と中身は比べない。
 * 【追加 0.12381】絵の向き・文字枠の中の絵・切り抜きの量は、前の TypeScript には無い (jtd-picture-12381.test.ts) */
// 【追加 0.12581】図形の枠の幅・高さの FFFFFFFF (水平・垂直の線) は 0 と読むようにしたので、前の TypeScript の結果も同じに直して比べる
const big = 0x80000000, px = big / 100 * 96 / 25.4;
const line = (v: any) => ({ ...v, width: v.width >= px ? 1 : v.width, height: v.height >= px ? 1 : v.height, geometry: v.geometry && { ...v.geometry, width: v.geometry.width >= big ? 0 : v.geometry.width, height: v.geometry.height >= big ? 0 : v.geometry.height } });
const plain = (r: any) => ({ ...r, images: r.images.map(({ turn, boxFrame, ...im }: any) => ({ ...im, placement: im.placement && { ...im.placement, crop: undefined } })), vectors: r.vectors.map((v: any) => v.format === 'gci' ? { ...v, width: 0, svg: '' } : v.format === 'fdm' ? line(v) : v) });
describe('0.10731 一太郎の文書 1 枚の読みの段取り (readJtd)', () => {
  test('同じ物を返す', () => {
    for (let k = 0; k < N; k++) {
      const s = sheet();
      const args = [s.b, false, s.box, s.embeds, s.link, s.presses, s.view, null, null, null] as const;
      if (!s.link?.figs?.some(st => topEllipse(st[1]))) same('readJtd ' + k, () => plain(readJtd(...args)), () => plain(RefRead.readJtd(...args)));
      if (process.env.COV10731) {
        try {
          const r = RefRead.readJtd(...args);
          for (const [key, v] of Object.entries(r.stats)) if (v) cov[key] = (cov[key] || 0) + 1;
          if (r.vectors.some(v => v.geometry && v.format === 'fdm')) cov.figAnchored = (cov.figAnchored || 0) + 1;
          if (r.vectors.some(v => v.geometry && v.format !== 'fdm')) cov.vecPlaced = (cov.vecPlaced || 0) + 1;
          if (r.snapTexts.length) cov.snapTexts = (cov.snapTexts || 0) + 1;
          for (const w of r.warnings) cov['w:' + w.slice(0, 8)] = (cov['w:' + w.slice(0, 8)] || 0) + 1;
        } catch { cov.err = (cov.err || 0) + 1; }
      }
    }
  });
  test('断片の文書・本文の無い文書', () => {
    for (let k = 0; k < N / 4; k++) {
      const d = rnd(10) ? loose() : new Uint8Array(bytes(rnd(50)));
      same('readJtd fragments ' + k, () => readJtd(d, true), () => RefRead.readJtd(d, true));
    }
    same('readJtd null', () => readJtd(null, false), () => RefRead.readJtd(null, false));
  });
});
