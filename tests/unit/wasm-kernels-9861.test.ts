// 【追加 0.9861】一太郎の本文の組み立て (段落・表・罫線・セル・字の書式・行の印・柱・脚注・枠・文字枠・背景・書体・用紙) を
// rust/kernels (jtdx.rs) に移したものが、0.9771 までの TypeScript (tests/unit/ref/jtdx-ts.ts に凍結) と同じ物を返すかを比べる。
// 比べ方は jtd-compare.ts の fp (鍵の順・配列に足した鍵・同じ物を指し合う所も比べる)。
// 回数は KERNELS_FUZZ (既定 1500)、種は KERNELS_SEED。
import { describe, expect, test } from 'vitest';
import { JtdX } from '../../src/office-core/jtd/jtdx';
import * as RefJtdx from './ref/jtdx-ts';
import { canon, run } from './jtd-compare';

const N = Number(process.env.KERNELS_FUZZ || 1500);
let seed = Number(process.env.KERNELS_SEED || 9861) >>> 0;
const rnd = (n: number) => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return n <= 0 ? 0 : Math.floor((seed / 4294967296) * n); };
const pick = <T,>(a: T[]): T => a[rnd(a.length)];
const be16 = (v: number) => [v >> 8 & 255, v & 255];
const be32 = (v: number) => [v >>> 24 & 255, v >>> 16 & 255, v >>> 8 & 255, v & 255];
const ascii = (s: string) => [...s].map(c => c.charCodeAt(0));
const bytes = (n: number) => Array.from({ length: n }, () => rnd(256));
const word = () => pick([0, 1, 2, 3, 4, 5, 7, 8, 9, 10, 16, 17, 32, 48, 100, 255, 0x7fff, 0x8000, 0xffff, rnd(65536), rnd(40)]);

/** 違ったときは、どの道で違ったかを出す */
function same(tag: string, a: () => unknown, b: () => unknown) {
  const x = run(a), y = run(b);
  if (x === y) return;
  let where = '';
  try {
    const p = canon(a()), q = canon(b());
    for (let i = 0; i < Math.max(p.length, q.length); i++) if (p[i] !== q[i]) { where = '\n新 ' + p[i] + '\n前 ' + q[i]; break; }
  } catch { /* どちらかが例外 */ }
  expect(x + where, tag).toBe(y);
}

// 【追加 0.12691】下の 1 バイトが 0 の下線の値は下線にしないようにしたので、それのある結果は前の TypeScript と比べない (jtd-underline-12691.test.ts で確かめる)
const noLine = (f: () => unknown) => { try { return canon(f()).some(l => { const m = /\.underline = (\d+)$/.exec(l); return !!m && (Number(m[1]) & 0xff) === 0; }); } catch { return false; } };

// 【追加 0.12921】段落の中の改行 (0x0010) と、字の書式の id 4 が 1 の縦罫を引かない結果は前の TypeScript と比べない (jtd-12921.test.ts で確かめる)
const newWay = (f: () => unknown) => { try { return canon(f()).some(l => /\.hard = boolean:true$|\.lines\.verticals(\.|\[)\d+\]?(\.|\[)[34]\]? = 255$/.test(l)); } catch { return false; } };

// 【追加 0.12851】段組の区間の始まりと終わり (secCols) は前の TypeScript に無いので、外して比べる (jtd-hcols-12851.test.ts で確かめる)
const noSec = <T,>(v: T): T => {
  const seen = new Set<unknown>();
  const walk = (x: unknown) => {
    if (!x || typeof x !== 'object' || seen.has(x)) return;
    seen.add(x);
    delete (x as { secCols?: unknown }).secCols;
    delete (x as { noYk?: unknown }).noYk;   // 【追加 0.12921】約物の詰めの指定 (jtd-12921.test.ts)
    delete (x as { mirror?: unknown }).mirror;   // 【追加 0.13221】見開きの指定 (jtd-13211.test.ts)
    delete (x as { tailKeep?: unknown }).tailKeep;   // 【追加 0.13221】末尾の白い用紙を残す指定 (jtd-13211.test.ts)
    delete (x as { tabs?: unknown }).tabs;   // 【追加 0.14351】行のタブ位置 (jtd-14351.test.ts)
    delete (x as { fontAlt?: unknown }).fontAlt;   // 【追加 0.12881】印の違う形の字の大きさ (jtd-12881.test.ts)
    const below = (x as { lines?: { below?: unknown[][] } }).lines?.below;
    if (Array.isArray(below)) for (const l of below) if (l[2] === 255) l[2] = 0;   // 【追加 0.12881】下の横罫の線種 0 は線なし
    if (x instanceof Map) for (const y of x.values()) walk(y);
    for (const y of Object.values(x)) walk(y);
  };
  walk(v);
  return v;
};

// ---- 本文 (TextV.01 の字の並びと書式) ----
const REC = 0x1c, TEXT_START = 0x1f, INLINE_TEXT = 0x1d, INLINE_END = 0x1e;
/** レコード 001C 種類 長さ 中身… 長さ ? 種類 001F (ときどき末尾の印を壊す) */
const rec = (cls: number, payload: number[]) => {
  const len = payload.length + 7;
  return [REC, cls, len, ...payload, len, rnd(4) ? 0 : rnd(65536), cls, rnd(25) ? TEXT_START : pick([REC, 0x20, 0x41])];
};
/** 行ヘッダ (0x0010) の TLV */
function tlvs(): number[] {
  const out: number[] = [rnd(3)];
  for (let k = rnd(5); k > 0; k--) {
    let tag = pick([0x20, 0x24, 0x26, 0x8f, 0x8f, 0x2a, 0x50, 0xa3, rnd(300)]);
    if (tag === 0x90) tag = 0x91;   // 【追加 0.14351】0x90 (格子の罫線) は前の TypeScript に無い読み方なので、ここでは作らない (jtd-14351.test.ts で確かめる)
    let v: number[];
    if (tag === 0x24) v = [pick([0, 1, 2, 3, 4, 9])];
    else if (tag === 0x26) v = Array.from({ length: pick([5, 5, 2, 7]) }, () => pick([0, 1, 2, 10, 200, 0xffff, rnd(5000)]));
    else if (tag === 0x20) v = Array.from({ length: pick([2, 4, 4, 1]) }, () => pick([0, 1, 2, 5, 9, 10, 12, 255, rnd(3000)]));
    else if (tag === 0x8f) {
      v = [pick([0, 40, 80, 160, rnd(400)]), 0, rnd(20)];
      for (let c = rnd(7); c > 0; c--) v.push(pick([0, 0x10, 0x11, 0x12, 0x13, 0x14, 0x18, 0x20, 0x23, 0x2c, rnd(64)]), rnd(30), pick([0, 0x10, 0x20, rnd(40)]), rnd(30));
      if (rnd(2)) v.push(pick([0x10, 0x13, 0x0c]), rnd(20));
    } else if (tag === 0x2a) v = [pick([1, 1, 0]), pick([0, 1, 4]), 0, pick([0, 750, 1000, rnd(5000)])];
    else v = Array.from({ length: rnd(5) }, word);
    out.push(tag, rnd(15) ? v.length : v.length + pick([1, 5, -1]), ...v);
  }
  if (rnd(3)) out.push(0xffff);
  return out;
}
const TEXT_POOL = [0x3042, 0x3044, 0x41, 0x20, 0x3000, 0x2a, 0x31, 0x09, 0xd83d, 0xde00, 0xfe00, 0x2, 0x7f, 0x85];
/** 本文の字の並び (段落・表・セル・罫線・インライン・ルビ・脚注の番号・縦中横・リーダー・段数・改ページを混ぜる) */
function units(): number[] {
  const u: number[] = [];
  const n = rnd(5) ? rnd(200) : rnd(2500);
  while (u.length < n) {
    const r = rnd(22);
    if (r < 3) u.push(...rec(0x10, tlvs()));
    else if (r === 3) u.push(...rec(0x30, [rnd(2), rnd(200), rnd(200), pick([0, 1, 2, 3, 4, 7]), ...Array.from({ length: rnd(3) }, word)]));
    else if (r === 4) u.push(...rec(0x0000, pick([[0, 7, pick([0, 30, 240]), 0], [0, 0x47, 5, 0x210, 0], [0, 0x15, 1, 2, 3, pick([0, 1, 100, 101, 4]), 0, 0, 0, 0, 0], [0, rnd(3)]])));
    else if (r === 5) u.push(...rec(0x20, [0, pick([0, 0, 1]), rnd(12)]));
    else if (r === 6) {   // インライン (表に出る字・ルビ・隠し・脚注の番号・縦中横)
      const [a, b] = pick([[0, 0], [0, 1], [1, 0], [1, 0x101], [0, 0x82], [2, 3], [1, 0x82]]);
      u.push(REC, 1, 7, 0, a, b, INLINE_TEXT, ...Array.from({ length: rnd(6) }, () => pick([0x3042, 0x31, 0x2a, 0x2, 0x0a, 0x41])));
      if (rnd(4)) u.push(INLINE_END, ...(rnd(2) ? [4, 0, TEXT_START] : [rnd(9)]));
    } else if (r === 7) u.push(pick([0x0a, 0x0a, 0x0a, 0x0e, 0x0e, 0x0c, 0x00, 0x0b, 0x0d]));
    else if (r === 8) u.push(0x0c, 0x0a);
    else if (r === 9) u.push(...rec(pick([0x30, 0x10, 0x40]), Array.from({ length: rnd(4) }, word)));
    else if (r === 11) u.push(28, 0, 14, 0, 48, 65535, 0x507, 0x12, rnd(9), 0, 14, 0, 0, 31);   // 図・枠の目印 (文字枠の anchors)
    else if (r === 12 && !rnd(2)) {   // 2 列以上の表 (同じ列の位置の行が続く = 縦の結合の候補)
      const cols = Array.from({ length: 2 + rnd(3) }, (_, i) => [i * 20, i * 20 + pick([3, 10, 19, 2])]);
      for (let row = 2 + rnd(3); row > 0; row--) {
        const rules: number[] = [];
        for (const [l, rr] of cols) rules.push(pick([0x13, 0x1b, 0x17, 0x10]), rr - l - 1, pick([0, 0x10]), rnd(3));
        u.push(...rec(0x10, [0, 0x8f, 3 + rules.length, 40 + rnd(80), 0, rnd(4), ...rules]));
        for (const [l, rr] of cols) u.push(...rec(0x30, [0, l, rr, rnd(5)]), ...Array.from({ length: rnd(4) }, () => pick(TEXT_POOL)), ...(rnd(3) ? [0x0a] : []));
        u.push(0x0e);
      }
    } else if (r === 10) u.push(...Array.from({ length: rnd(4) }, () => pick([REC, TEXT_START, INLINE_TEXT, INLINE_END, 1, 7])));
    else u.push(...Array.from({ length: 1 + rnd(12) }, () => pick(TEXT_POOL)));
  }
  return u;
}
const STYLE_IDS = [1, 2, 3, 4, 5, 8, 12, 13, 15, 16, 17, 19, 20, 20, 20, 21];
/** 書式の変化の並び (罫線の線種・色・網掛け・旗を多めに) */
function styleBytes(n: number): number[] {
  const out: number[] = [];
  for (let k = rnd(30); k > 0; k--) {
    if (rnd(2)) out.push(0, ...be32(pick([1, 2, 3, 5, 40, 0, rnd(Math.max(1, n))])));
    else {
      out.push(0xfe);
      for (let j = 1 + rnd(4); j > 0; j--) {
        const id = pick(STYLE_IDS);
        if (id === 20) out.push(20, 4, ...be32((pick([0x80000000 | rnd(0x7fffffff), 0x80001010, 0x83000000, 0x82000000, 0x84000000, 0x14000000, rnd(0xffffffff)]) & ~0x88) >>> 0));   // 【変更 0.18161】【変更 0.18161】ビット 3 (反転)・7 (囲み線) は前の TypeScript に無いので立てない
        else if (id === 15 || id === 16 || id === 17) out.push(id, 4, ...be32(pick([0, 0xffffffff, 0x0000ff, 0x00ff00, rnd(0x1000000), 0x1000000])));
        else { const l = pick([1, 2, 4, 2, 0]); out.push(id, l, ...bytes(l)); }
      }
      out.push(0xff, rnd(12) ? 0 : 1);
    }
  }
  return out;
}
/** TextV.01 (字数・字・書式) */
function textV(): { d: number[]; n: number } {
  const u = units();
  return { d: [...ascii('TextV.01'), ...be32(rnd(12) ? u.length : u.length + pick([-3, 5, 100000])), ...u.flatMap(be16), ...styleBytes(u.length)], n: u.length };
}
/** ブロック格納庫 (SsmgV.01) */
function ssmg(subs: number[][]): Uint8Array {
  const bs = pick([256, 256, 64]);
  const blocks: number[][] = [], dirs: number[] = [];
  subs.forEach((d, s) => {
    const ids: number[] = [];
    for (let o = 0; o < d.length || (!d.length && !ids.length && rnd(2)); o += bs) {
      const part = d.slice(o, o + bs); while (part.length < bs) part.push(0);
      blocks.push(part); ids.push(blocks.length - 1);
      if (!d.length) break;
    }
    dirs.push(...be32(rnd(6) ? s : rnd(9)), ...be32(0), ...be32(rnd(15) ? d.length : d.length + pick([1, -1, 300])), ...be32(ids.length), ...be32(ids.length), ...ids.flatMap(i => be32(i)));
  });
  const all = [...ascii('SsmgV.01'), ...be32(subs.length), ...be32(bs), ...be32(blocks.length), ...blocks.flat(), ...dirs];
  if (!rnd(15)) all.length = rnd(all.length);
  return new Uint8Array(all);
}
const LM_TAGS = [0x0802, 0x0900, 0x0903, 0x0905, 0x0913, 0x0901, 0x0777];
const LM_HEAD: Record<number, number> = { 0x0802: 10, 0x0900: 14, 0x0901: 14, 0x0903: 14, 0x0905: 18, 0x0913: 18, 0x0777: 12 };
/** /LineMark (多くは本文の字数に合う行の始まりの並び) */
function lineMark(units: number): Uint8Array | null {
  if (!rnd(4)) return null;
  const tag = pick(LM_TAGS), head = LM_HEAD[tag];
  const ds: number[] = [];
  let left = units + 1;
  while (left > 0 && ds.length < 400) { const d = Math.min(left, 1 + rnd(40)); ds.push(d); left -= d; }
  if (!rnd(4)) ds.splice(rnd(ds.length + 1), 0, pick([0, -3, 0x7fff]));
  if (!rnd(6)) ds.push(rnd(30));
  const a = pick([ds.length, ds.length + 5, rnd(ds.length + 1), 0]);
  const h = [...be16(tag), ...Array(Math.max(0, head - 2)).fill(0)];
  if (head >= 14) h.splice(head - 12, 4, ...be32(a));
  const b = [...h, ...ds.flatMap(d => [...be16(d & 0xffff), ...bytes(2)])];
  if (!rnd(10)) b.length = Math.max(0, b.length - 1 - rnd(3));
  return new Uint8Array(b);
}

describe('0.9861 本文の組み立て (jtdx)', () => {
  test('parseBlocks (行の印も)・headerTexts・footnotes', () => {
    for (let k = 0; k < N; k++) {
      const subs = Array.from({ length: 1 + rnd(3) }, textV);
      const d = rnd(5) ? ssmg([subs[0].d]) : new Uint8Array(subs[0].d);
      const lm = lineMark(subs[0].n);
      if (!noLine(() => RefJtdx.JtdX.parseBlocks(d, lm)) && !newWay(() => JtdX.parseBlocks(d, lm))) same('parseBlocks ' + k, () => noSec(JtdX.parseBlocks(d, lm)), () => RefJtdx.JtdX.parseBlocks(d, lm));
      const hs = ssmg(subs.map(s => s.d));
      if (!noLine(() => RefJtdx.JtdX.headerTexts(hs)) && !newWay(() => JtdX.headerTexts(hs))) same('headerTexts ' + k, () => noSec(JtdX.headerTexts(hs)), () => RefJtdx.JtdX.headerTexts(hs));
      if (!noLine(() => RefJtdx.JtdX.footnotes(hs)) && !newWay(() => JtdX.footnotes(hs))) same('footnotes ' + k, () => noSec(JtdX.footnotes(hs)), () => RefJtdx.JtdX.footnotes(hs));
    }
  });

  /** /DocumentViewStyles */
  function viewStyles(): Uint8Array {
    const recs: number[] = [];
    for (let k = rnd(10); k > 0; k--) {
      const tag = pick([0x1001, 0x1002, 0x1002, 0x100b, 0x100d, 0x1006, 0x3106, 0x3206, 0x3906, 0x3107, 0x3307, 0x3a06, 0x2006, rnd(65536)]);
      let p: number[];
      if (tag === 0x1001) p = [pick([0x06, 0x02, 0x04, 0x6e, rnd(256)]), ...be32(pick([21000, 42000, 29700, 1000, rnd(200000)])), ...be32(pick([29700, 21000, rnd(200000)])), ...bytes(rnd(4))];
      else if (tag === 0x1002) p = [pick([0x90, 0x10, 0x80, 0x00, rnd(256)]), ...be16(rnd(5000)), ...be16(rnd(5000)), pick([0xf9, 0xfd, 0x79, 0x78, rnd(256)]), rnd(3), ...Array.from({ length: 6 }, () => be16(pick([3000, 2000, 0, 15000, rnd(40000)]))).flat(), pick([0x13, 0x53, 0x5b, 0x40, 0x01, 0x02, rnd(256)]), ...be32(pick([1, 0, 0xffffffff, 5, 200000])), pick([1, 2, 3, 0]), rnd(3), pick([1, 0]), ...be16(pick([800, 750, rnd(20000)])), ...bytes(rnd(3))];
      else if (tag === 0x100b) p = [pick([0x80, 0x81, 0xff, rnd(256)]), ...bytes(8), ...be16(pick([80, 103, 0, rnd(1000)]))];
      else if (tag === 0x100d) p = [pick([2, 3, 0x23, 1, 0]), ...bytes(1), ...be16(pick([40, 0, 30, rnd(600)])), ...bytes(rnd(3))];
      else if (tag === 0x1006) p = [pick([1, 2, 3, 0]), ...be32(pick([370, 353, 0, rnd(5000)])), ...be16(rnd(30)), ...bytes(rnd(2))];
      else if ((tag & 0xf0ff) === 0x3006) p = [3, rnd(256), pick([0x09, 0x0b, 0x0d, 0x08, rnd(16)]), pick([1, 0]), rnd(3), ...be16(rnd(3000))];
      else if ((tag & 0xf0ff) === 0x3007) p = [rnd(4), pick([0x20, 0x21, 0]), ...bytes(rnd(6)), rnd(4), rnd(3)];
      else p = bytes(rnd(12));
      if (!rnd(12)) p.length = rnd(p.length + 1);
      recs.push(...be16(tag), ...be16(rnd(15) ? p.length : p.length + pick([1, 9, -1 & 0xffff])), ...p);
    }
    const head = rnd(15) ? [0, 1, 0, 2, 0x10, 0] : bytes(6);
    return new Uint8Array([...head, ...be32(rnd(10) ? recs.length : rnd(recs.length + 20)), ...recs]);
  }
  // 【追加 0.14351】用紙の記録 (0x1001) の旗のビット 0 を 2 バイトと数えるようにしたので、それの立つ入力は前の TypeScript と比べない (jtd-14351.test.ts)
  const oddPaper = (b: Uint8Array) => {
    for (let p = 10; p + 5 <= b.length; p += 4 + (b[p + 2]! << 8 | b[p + 3]!)) if (b[p] === 0x10 && b[p + 1] === 0x01 && b[p + 4]! & 1) return true;
    return false;
  };
  test('pageSetup', () => {
    for (let k = 0; k < N; k++) {
      const b = viewStyles();
      if (!oddPaper(b)) same('pageSetup ' + k, () => noSec(JtdX.pageSetup(b)), () => RefJtdx.JtdX.pageSetup(b));
    }
    same('pageSetup null', () => JtdX.pageSetup(null), () => RefJtdx.JtdX.pageSetup(null));
  });

  /** /Frame (ときどき入れ物の枠: 0 番の文字枠の中に収まる枠) */
  function frameBytes(): Uint8Array {
    const out: number[] = [...bytes(8)];
    const box = !rnd(3);
    for (let k = rnd(8); k > 0; k--) {
      const l = pick([52, 52, 38, 40, 60, rnd(80)]);
      const w = Array.from({ length: 11 }, () => word());
      if (box) { w[1] = out.length > 8 ? 1 + rnd(9) : 0; w[2] = out.length > 8 ? pick([1, 2, 4]) : 2; }
      else { w[2] = pick([1, 2, 2, 4, 0]); w[5] = pick([1, 0]); w[6] = pick([2, 0, 1]); }
      const big = out.length <= 8;
      const xy = box ? (big ? [rnd(5000), rnd(5000)] : [rnd(3000), rnd(3000)]) : [pick([0, rnd(30000), 0xffffff00]), rnd(30000)];
      const wh = box ? (big ? [10000 + rnd(9000), 10000 + rnd(9000)] : [rnd(7000), rnd(7000)]) : [rnd(20000), rnd(20000)];
      const body = [...w.flatMap(be16), ...xy.flatMap(be32), ...wh.flatMap(be32)];
      while (body.length < l) body.push(rnd(256));
      body.length = l;
      out.push(...be16(rnd(6) ? 0x0102 : pick([0x0101, 0x0103, 0])), ...be16(l), ...body);
    }
    if (!rnd(8)) out.length = rnd(out.length + 1);
    return new Uint8Array(out);
  }
  test('frames', () => {
    for (let k = 0; k < N; k++) {
      const b = frameBytes();
      same('frames ' + k, () => JtdX.frames(b), () => RefJtdx.JtdX.frames(b));
    }
    same('frames null', () => JtdX.frames(null), () => RefJtdx.JtdX.frames(null));
  });

  /** /LayoutBox (枠ごとの見た目) */
  function boxBytes(): Uint8Array {
    const out: number[] = [...bytes(8)];
    for (let k = rnd(6); k > 0; k--) {
      out.push(...be16(0x0201), ...be16(4), ...bytes(4));
      for (let j = rnd(5); j > 0; j--) {
        const t = pick([0x6668, 0x6668, 0x0401, 0x0403, 0x0404, 0x0999]);
        if (t === 0x6668) {
          const inner: number[] = [];
          for (let q = rnd(5); q > 0; q--) {
            const it = pick([0x6006, 0x6004, 0x6009, 0x6007, 0x6001]);
            let p: number[];
            if (it === 0x6006) p = [pick([0x3d, 0x3c, 0x01, 0x3f, rnd(64)]), pick([1, 0]), ...Array.from({ length: 4 }, () => be16(pick([200, 100, 5000, rnd(4000)]))).flat()];
            else if (it === 0x6004) { p = [pick([3, 3, 1]), 0xff, rnd(2), ...be32(pick([353, 50, 20000, rnd(3000)])), ...bytes(41), pick([0, 0, 1]), rnd(256), rnd(256), rnd(256)]; if (rnd(3)) p.length = pick([7, 30, p.length]); }
            else if (it === 0x6009) p = [pick([0xff, 0xff, 0]), pick([1, 1, 0]), ...be16(pick([0, 100, 5000])), 1, 0, 0, 1, 0, 0, pick([1, 0]), ...be16(pick([40, 1, 2000, rnd(3000)])), ...be32(pick([8, 0, 4, rnd(20)]))];
            else if (it === 0x6007) p = [pick([0, 1, 2, 3]), ...be16(pick([1, 2, 5, 6, 8, 18, 20, rnd(30)])), ...bytes(rnd(3))];
            else p = bytes(rnd(10));
            inner.push(...be16(it), ...be16(rnd(12) ? p.length : p.length + pick([1, 5])), ...p);
          }
          out.push(...be16(0x6668), ...be16(0), ...be16(rnd(12) ? inner.length : rnd(inner.length + 9)), ...inner);
        } else if (t === 0x0401) {
          const vals = [pick([0, 150, 1500, rnd(2000)]), rnd(300), rnd(800), rnd(500), rnd(500), rnd(0x1000000), rnd(0x1000000)];
          const tail = bytes(40).map((v, i) => [23, 24, 25, 29, 31, 35, 39].includes(i) ? pick([0, 1, 3]) : v);
          const body = [...vals.flatMap(be32), ...bytes(16), ...(rnd(3) ? tail : [])];
          out.push(...be16(0x0401), ...be16(body.length), ...body);
        } else if (t === 0x0403) { const body = [...be32(pick([0, 1, 2])), ...be32(rnd(0x1000000))]; out.push(...be16(0x0403), ...be16(body.length), ...body); }
        else if (t === 0x0404) {
          const n = rnd(5);
          const body = [...be32(0), ...be32(rnd(360)), ...bytes(8), ...be32(pick([n, n, 40])), ...Array.from({ length: n }, () => [...be32(rnd(120)), ...be32(rnd(0x1000000))]).flat()];
          out.push(...be16(0x0404), ...be16(body.length), ...body);
        } else { const p = bytes(rnd(8)); out.push(...be16(t), ...be16(p.length), ...p); }
      }
    }
    if (!rnd(10)) out.length = rnd(out.length + 1);
    return new Uint8Array(out);
  }
  test('textBoxes (/LayoutBoxText・/LayoutBox・/Frame)', () => {
    for (let k = 0; k < Math.max(1, N >> 1); k++) {
      const t = rnd(12) ? ssmg(Array.from({ length: rnd(5) }, () => rnd(8) ? textV().d : bytes(rnd(20)))) : null;
      const s = rnd(5) ? boxBytes() : null, f = rnd(4) ? frameBytes() : null;
      // 【追加 0.18231】番号で枠を当てた時と、つながった枠は、前の TypeScript に無い (jtd-boxflow-18231.test.ts で確かめる)
      const byId = (() => { try { return JtdX.textBoxes(t, s, f).some(b => b.next !== undefined || b.frame?.id === b.layout); } catch { return false; } })();
      if (!byId && !noLine(() => RefJtdx.JtdX.textBoxes(t, s, f)) && !newWay(() => JtdX.textBoxes(t, s, f))) same('textBoxes ' + k, () => noSec(JtdX.textBoxes(t, s, f)), () => RefJtdx.JtdX.textBoxes(t, s, f));
    }
  });

  /** /HtmlAdditionalData (ページの背景) */
  function htmlData(): Uint8Array {
    const out: number[] = [...bytes(8)];
    if (rnd(2)) out.push(0xff, 0xff, ...bytes(4));
    else { const n = rnd(6); out.push(...be16(rnd(65535)), ...be32(rnd(8) ? n : 99999), ...bytes(n * 2)); if (rnd(2)) out.push(0xff, 0xff, ...bytes(4)); }
    for (let k = rnd(5); k > 0; k--) {
      const t = pick([0x0c, 0x0d, 0x10, 0x10, 0x0d, 0x22]);
      let d: number[];
      if (t === 0x0c) d = be32(pick([1, 3, 0, 2]));
      else if (t === 0x0d) d = [...pick([[0x89, 0x50, 0x4e, 0x47], [0x47, 0x49, 0x46, 0x38], [0xff, 0xd8, 0xff], [0x42, 0x4d], [1, 2]]), ...bytes(rnd(40))];
      else if (t === 0x10) d = [0, rnd(256), rnd(256), rnd(256), ...bytes(rnd(3))].slice(0, pick([4, 4, 2, 6]));
      else d = bytes(rnd(9));
      out.push(...be16(t), ...be32(rnd(15) ? d.length : d.length + 50), ...d);
    }
    if (rnd(2)) out.push(0xff, 0xfe);
    return new Uint8Array(out);
  }
  test('background', () => {
    for (let k = 0; k < N; k++) {
      const b = rnd(20) ? htmlData() : new Uint8Array(bytes(rnd(20)));
      same('background ' + k, () => JtdX.background(b), () => RefJtdx.JtdX.background(b));
    }
    same('background null', () => JtdX.background(null), () => RefJtdx.JtdX.background(null));
  });

  test('fonts', () => {
    const name = () => Array.from({ length: rnd(70) }, () => pick([0xff2d, 0xff33, 0x20, 0x660e, 0x671d, 0x41, 0xd83d, 0xde00, 0xdc00])).flatMap(be16);
    for (let k = 0; k < N; k++) {
      const count = rnd(8);
      const body: number[] = [];
      for (let i = 0; i < count + rnd(2); i++) body.push(...be16(pick([i, i + 1, 0, rnd(20)])), ...bytes(28), ...name(), ...(rnd(10) ? [0, 0] : []), ...bytes(12), ...name(), 0, 0);
      const b = new Uint8Array([...(rnd(15) ? ascii('FontV.01') : ascii('FontV.02')), ...be16(rnd(12) ? count : 300), ...body].slice(0, rnd(12) ? undefined : rnd(body.length + 10)));
      same('fonts ' + k, () => JtdX.fonts(b), () => RefJtdx.JtdX.fonts(b));
    }
  });
});
