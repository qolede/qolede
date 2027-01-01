// 【追加 0.9371】一太郎の読み取りのうちバイトをなめる所を rust/kernels (jtd.rs・cfb.rs) に移したものが、0.8970 までの TypeScript
// (tests/unit/ref/jtd-ts.ts・jtdx-ts.ts・cfb-ts.ts に凍結) と同じ結果を返すかを比べる。
//   0.9371 図の DIB の base64 (wmfSvg の dibUrl・図形のテクスチャ)   0.9371 複合文書のセクタの鎖
//   0.9371 本文のブロック格納庫・書式の範囲・字句の区切り (jtdx)   0.9371 本文の流れの字句 (Jtd.parse・fragments)
// 回数は KERNELS_FUZZ (既定 1500)、種は KERNELS_SEED。KERNELS_JTD=フォルダー (; 区切り) で実物の一太郎の文書も比べる (見本はリポジトリに入れない)。
import fs from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { Jtd } from '../../src/office-core/jtd/entry';
import { JtdX } from '../../src/office-core/jtd/jtdx';
import { jtdB64 } from '../../src/office-core/jtd/wasm';
import { readCfb } from '../../src/office-core/common/cfb';
import * as RefCfb from './ref/cfb-ts';
import * as RefJtd from './ref/jtd-ts';
import * as RefJtdx from './ref/jtdx-ts';
import { canon, compareJtdFile, run, whatwgSjis } from './jtd-compare';

const N = Number(process.env.KERNELS_FUZZ || 1500);
let seed = Number(process.env.KERNELS_SEED || 9371) >>> 0;
const rnd = (n: number) => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return n <= 0 ? 0 : Math.floor((seed / 4294967296) * n); };
const pick = <T,>(a: T[]): T => a[rnd(a.length)];
const be16 = (v: number) => [v >> 8 & 255, v & 255];
const be32 = (v: number) => [v >>> 24 & 255, v >>> 16 & 255, v >>> 8 & 255, v & 255];
const le16 = (v: number) => [v & 255, v >> 8 & 255];
const le32 = (v: number) => [v & 255, v >>> 8 & 255, v >>> 16 & 255, v >>> 24 & 255];
const ascii = (s: string) => [...s].map(c => c.charCodeAt(0));

// ---- 0.9371 base64 (0.8970 までの書き方そのまま) ----
function oldBmp(b: Uint8Array, head: number) {
  const data = new Uint8Array(14 + b.length), dv = new DataView(data.buffer);
  data[0] = 0x42; data[1] = 0x4d;
  dv.setUint32(2, data.length, true);
  dv.setUint32(10, 14 + head, true);
  data.set(b, 14);
  let s = '';
  for (let i = 0; i < data.length; i += 0x8000) s += String.fromCharCode.apply(null, data.subarray(i, i + 0x8000) as unknown as number[]);
  return btoa(s);
}
function oldB64(b: Uint8Array) {
  let s = '';
  for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000));
  return btoa(s);
}
describe('0.9371 base64', () => {
  test('長さ 0〜 と BMP の頭', () => {
    for (let k = 0; k < N; k++) {
      const n = k < 200 ? k : pick([rnd(5000), 0x8000 - 1 + rnd(3), 0x10000 + rnd(9), rnd(300000)]);
      const b = new Uint8Array(n);
      for (let i = 0; i < n; i++) b[i] = rnd(256);
      const head = rnd(1200);
      expect(jtdB64(b), 'b64 ' + n).toBe(oldB64(b));
      expect(jtdB64(b, true, head), 'bmp ' + n).toBe(oldBmp(b, head));
    }
  });
});

// ---- 0.9371 複合文書 ----
/** セクタ 512 バイト・ミニ 64 バイトの複合文書を乱数で作る (大きな流れ・小さな流れの鎖、鎖の輪・表の外・ファイルの外を指す番号、途中で切れたファイル) */
function cfb(): Uint8Array {
  const secs = 12 + rnd(80);   // 見出しの後ろのセクタの数
  const file = new Uint8Array(512 * (secs + 1));
  const dv = new DataView(file.buffer);
  for (let i = 512; i < file.length; i++) file[i] = rnd(256);
  file.set([0xD0, 0xCF, 0x11, 0xE0, 0xA1, 0xB1, 0x1A, 0xE1]);
  dv.setUint16(30, 9, true); dv.setUint16(32, 6, true);
  dv.setUint32(44, 1, true);   // FAT は 1 セクタ (セクタ 0)
  dv.setUint32(48, 1, true);   // 目次はセクタ 1
  dv.setUint32(60, 2, true);   // ミニ FAT はセクタ 2
  dv.setUint32(68, 0xFFFFFFFE, true);
  dv.setUint32(76, 0, true);
  for (let i = 1; i < 109; i++) dv.setUint32(76 + i * 4, 0xFFFFFFFF, true);
  const fat = new Uint32Array(128).fill(0xFFFFFFFF);
  fat[0] = 0xFFFFFFFD; fat[1] = 0xFFFFFFFE; fat[2] = 0xFFFFFFFE;
  const chains: number[][] = [];
  const free = Array.from({ length: Math.min(125, secs - 3) }, (_, i) => i + 3);
  for (let i = free.length - 1; i > 0; i--) { if (rnd(3)) continue; const j = rnd(i + 1); [free[i], free[j]] = [free[j], free[i]]; }   // ときどき飛び飛び
  /** n セクタの鎖を作り、始まりを返す (ときどき輪・表の外・ファイルの外・早い終わり) */
  const chain = (n: number) => {
    const got = free.splice(0, Math.min(n, free.length));
    chains.push(got);
    if (!got.length) return pick([0xFFFFFFFE, 120 + rnd(8), 200]);
    for (let i = 0; i < got.length; i++) fat[got[i]] = i + 1 < got.length ? got[i + 1] : 0xFFFFFFFE;
    const r = rnd(12), last = got[got.length - 1];
    if (r === 0) fat[last] = got[rnd(got.length)];   // 輪
    else if (r === 1) fat[last] = secs + rnd(20);   // ファイルの外
    else if (r === 2) fat[last] = 5000;   // 表の外
    else if (r === 3 && got.length > 2) fat[got[rnd(got.length - 1)]] = 0xFFFFFFFE;   // 早い終わり
    return got[0];
  };
  const NONE = 0xFFFFFFFF;
  const sizes: number[] = [];
  const ent = (i: number, name: string, type: number, left: number, right: number, child: number, start: number, size: number) => {
    const o = 512 * 2 + i * 128;
    file.fill(0, o, o + 128);
    for (let k = 0; k < name.length; k++) dv.setUint16(o + k * 2, name.charCodeAt(k), true);
    dv.setUint16(o + 64, (name.length + 1) * 2, true);
    file[o + 66] = type;
    dv.setUint32(o + 68, left >>> 0, true); dv.setUint32(o + 72, right >>> 0, true); dv.setUint32(o + 76, child >>> 0, true);
    dv.setUint32(o + 116, start >>> 0, true); dv.setUint32(o + 120, size >>> 0, true);
  };
  // ミニの流れの器 (根) と、ミニ FAT (セクタ 2) の鎖
  const miniSecs = 1 + rnd(6);
  ent(0, 'Root Entry', 5, NONE, NONE, 1, chain(miniSecs), miniSecs * 512 - pick([0, 0, 64, 1, 300]));
  for (let s = 0; s < 128; s++) dv.setUint32(512 * 3 + s * 4, (rnd(6) ? s + 1 : pick([0xFFFFFFFE, rnd(200), rnd(s + 1), 0xFFFFFFFE])) >>> 0, true);
  const names = ['DocumentText', 'Frame', 'Header', 'LineMark', 'Contents', 'S1', 'S2'];
  // 根の子: 1 は流れ、2・3 は流れか置き場所 (置き場所の子は 3)
  for (let i = 1; i < 4; i++) {
    const big = rnd(3) > 0, n = big ? 8 + rnd(30) : 0;
    const size = big ? pick([n * 512, n * 512 - rnd(511), (n + 3) * 512, 4096 + rnd(200)]) : pick([rnd(4096), 64 * rnd(20), 0]);
    const st = i === 2 && rnd(3) === 0;
    if (big) sizes.push(size);
    ent(i, names[rnd(names.length)] + i, st ? 1 : 2, i === 1 ? 2 : NONE, i === 2 && !st ? 3 : NONE, st ? 3 : NONE, big ? chain(n) : rnd(40), size);
  }
  for (let s = 0; s < 128; s++) dv.setUint32(512 + s * 4, fat[s], true);
  // 途中で切れたファイル。ときどき大きな流れの最後のセクタの中で切る (読めた所が目次の大きさに足りないかの見分け)
  const big = chains.slice(1).filter(c => c.length);
  if (big.length && sizes.length && rnd(4) === 0) {
    const c = pick(big), need = Math.min(c.length, Math.ceil(pick(sizes) / 512));
    if (need > 0) return file.subarray(0, Math.min(file.length, 512 * (c[need - 1] + 1) + rnd(512)));
  }
  return rnd(5) ? file : file.subarray(0, 512 + rnd(file.length - 512));
}
function cfbFingerprint(f: (b: ArrayBuffer) => ReturnType<typeof readCfb>, bytes: Uint8Array) {
  return run(() => {
    const c = f(bytes.slice().buffer);
    const out: unknown[] = [c.names()];
    for (const n of c.names()) out.push(n, c.stream(n));
    for (const n of c.sub()) { out.push(c.sub(n), c.at(n)); for (const m of c.sub(n)) out.push(c.at(n, m)); }
    out.push(c.short?.());
    return out;
  });
}
describe('0.9371 複合文書のセクタの鎖', () => {
  test('乱数の複合文書で目次・中身・切れた知らせが同じ', () => {
    for (let k = 0; k < N; k++) {
      const b = cfb();
      expect(cfbFingerprint(readCfb, b), 'cfb ' + k).toBe(cfbFingerprint(RefCfb.readCfb, b));
    }
  });
});

// ---- 0.9371・0.9371 本文 ----
const UNIT_POOL = [0x1c, 0x1d, 0x1e, 0x1f, 0x0a, 0x0c, 0x0e, 0x10, 0x0b, 0x09, 0x0d, 0, 1, 2, 3, 7, 0x12, 0x30, 0x507, 0xa3, 0x50, 0x7fff, 0xffff,
  0xd800, 0xdc00, 0xdbff, 0xfe00, 0xfe0f, 0x3000, 0x3042, 0x41, 0x7f, 0x9f, 0xfeff, 0x20, 0x8f, 0x24, 0x26, 0x82, 19];
/** 本文の字の並び (段落の頭・画像の参照・インライン・セル・罫線の字を混ぜる) */
function units(): number[] {
  const u: number[] = [];
  const n = rnd(4) ? rnd(120) : rnd(3000);
  while (u.length < n) {
    const r = rnd(14);
    if (r === 0) {   // 段落の頭 (自動番号)
      const body = [pick([0xa3, 0x50]), 2, pick([1, 2, 3, 4, 8, 0]), ...(rnd(2) ? [0x50, 2, rnd(4)] : []), ...(rnd(3) ? [] : [0xa3, 2, pick([2, 3, 4]), 0x7fff])];
      const total = body.length + 6;
      u.push(28, 16, total, ...body, total, 0, 16, 31);
    } else if (r === 1) u.push(28, 0, 14, 0, 48, 65535, 0x507, 0x12, rnd(9), 0, 14, 0, 0, 31, 28, 1, 7, 0, 0, 1, 29, 2, 30, 5, 0, 1, 31);   // 画像の参照
    else if (r === 2) u.push(28, 1, 7, 0, rnd(2), pick([1, 3, 19, 0x82, 0]), 29, ...Array.from({ length: rnd(8) }, () => 0x3042 + rnd(50)), ...(rnd(3) ? [30, rnd(4), 31] : []));   // インライン
    else if (r === 3) u.push(28, 0x30, 7, rnd(3), 7, 0, 0x30, pick([31, 28, 0x20]));   // セルの始まり (壊れた末尾も)
    else if (r === 4) { const n2 = 4 + rnd(6); u.push(28, pick([0x10, 0x30, 0x20]), n2, ...Array.from({ length: n2 - 7 }, () => pick(UNIT_POOL)), n2, 0, pick([0, 16, 32, 48]), 31); }
    else if (r === 5) u.push(...Array.from({ length: rnd(40) }, () => 0x3042 + rnd(80)));
    else if (r === 6) u.push(0xfe00 + rnd(16), ...Array.from({ length: rnd(6) }, () => pick([0x3042, 0xfe03, 0x41, 0x0a])));
    else if (r === 7) u.push(0xd83d, 0xde00);
    else u.push(pick(UNIT_POOL));
  }
  return u;
}
const unitBytes = (u: number[]) => u.flatMap(be16);
/** 書式の変化の並び */
function styleBytes(): number[] {
  const out: number[] = [];
  for (let k = rnd(12); k > 0; k--) {
    if (rnd(3)) out.push(0, ...be32(pick([1, 2, 5, 40, 0, 1000000, rnd(300)])));
    else {
      out.push(0xfe);
      for (let j = rnd(4); j > 0; j--) { const l = pick([1, 2, 4, 5, 0]); const id = pick([2, 3, 4, 5, 12, 13, 15, 16, 19, 20]), v = Array.from({ length: l }, () => rnd(256)); if (id === 20 && l) v[l - 1]! &= ~0x88;   // 【追加 0.18161】【変更 0.18161】反転・囲み線の字のビットは前の TypeScript に無いので立てない
        out.push(id, l, ...v); }
      if (rnd(8)) out.push(0xff, 0); else out.push(0xff);
    }
  }
  if (!rnd(6)) out.push(rnd(256));
  return out;
}
/** ブロック格納庫 (SsmgV.01) */
function ssmg(subs: number[][], shuffle = true): Uint8Array {
  const bs = pick([256, 256, 16, 64]);
  const blocks: number[][] = [], dirs: number[] = [];
  subs.forEach((d, s) => {
    const ids: number[] = [];
    for (let o = 0; o < d.length || (!d.length && !ids.length && rnd(2)); o += bs) {
      const part = d.slice(o, o + bs); while (part.length < bs) part.push(0);
      blocks.push(part); ids.push(blocks.length - 1);
      if (!d.length) break;
    }
    dirs.push(...be32(rnd(5) ? s : rnd(9)), ...be32(0), ...be32(rnd(12) ? d.length : d.length + pick([1, -1, 300])), ...be32(ids.length), ...be32(ids.length), ...ids.flatMap(i => be32(rnd(30) ? i : pick([blocks.length + 2, 0]))));
  });
  void shuffle;
  const head = [...ascii('SsmgV.01'), ...be32(subs.length), ...be32(bs), ...be32(blocks.length)];
  const all = [...head, ...blocks.flat(), ...dirs];
  if (!rnd(10)) all.length = rnd(all.length);
  return new Uint8Array(all);
}
function documentText(): Uint8Array {
  const r = rnd(10);
  if (r === 0) return new Uint8Array([...ascii('SsmgV.01'), ...Array(12).fill(0), ...ascii('TextV.01'), ...be32(rnd(5000)), ...unitBytes(units())]);   // 一続きの形
  if (r === 1) return new Uint8Array(unitBytes(units()));   // 頭の無い断片
  if (r < 6) { const u = units(); return ssmg([[...ascii('TextV.01'), ...be32(rnd(8) ? u.length : u.length + pick([-3, 5, 100000])), ...unitBytes(u), ...styleBytes()]]); }
  // QLSTV.01 (ピースの一覧)
  const pieces = Array.from({ length: 1 + rnd(4) }, () => { const u = units(); return { u, d: [...unitBytes(u), ...styleBytes()] }; });
  const head = [...ascii('QLSTV.01'), ...be32(pieces.length + (rnd(8) ? 0 : 1)), ...pieces.flatMap((p, i) => [...be32(rnd(8) ? p.u.length : p.u.length + 9), ...be32(rnd(12) ? i + 1 : 99)])];
  return ssmg([head, ...pieces.map(p => p.d)]);
}
const same = (tag: string, a: () => unknown, b: () => unknown) => expect(run(a), tag).toBe(run(b));
// 【追加 0.12921】段落の中の改行 (0x0010) と、字の書式の id 4 が 1 の縦罫を引かない結果は、前の TypeScript と比べない (jtd-12921.test.ts で確かめる)
const usesNew = (f: () => unknown) => { try { return canon(f()).some(l => /\.hard = boolean:true$|\.lines\.verticals\[\d+\]\[[34]\] = 255$/.test(l)); } catch { return false; } };
describe('0.9371 本文のブロック格納庫・書式・字句 (jtdx)', () => {
  test('normalize・parseBlocks・headerTexts・footnotes が同じ', () => {
    for (let k = 0; k < N; k++) {
      const d = documentText();
      same('normalize ' + k, () => JtdX.normalize(d), () => RefJtdx.JtdX.normalize(d));
      if (!usesNew(() => JtdX.parseBlocks(d, null))) same('parseBlocks ' + k, () => JtdX.parseBlocks(d, null), () => RefJtdx.JtdX.parseBlocks(d, null));
      const hs = ssmg(Array.from({ length: 1 + rnd(3) }, () => { const u = units(); return [...ascii('TextV.01'), ...be32(u.length), ...unitBytes(u), ...styleBytes()]; }));
      if (!usesNew(() => JtdX.headerTexts(hs))) same('headerTexts ' + k, () => JtdX.headerTexts(hs), () => RefJtdx.JtdX.headerTexts(hs));
      if (!usesNew(() => JtdX.footnotes(hs))) same('footnotes ' + k, () => JtdX.footnotes(hs), () => RefJtdx.JtdX.footnotes(hs));
      if (!usesNew(() => JtdX.textBoxes(hs, null, null))) same('textBoxes ' + k, () => JtdX.textBoxes(hs, null, null), () => RefJtdx.JtdX.textBoxes(hs, null, null));
    }
  });
});
describe('0.9371 本文の流れの字句 (Jtd.parse・fragments)', () => {
  test('字句が同じ', () => {
    for (let k = 0; k < N; k++) {
      const d = documentText();
      same('parse ' + k, () => Jtd.parse(d), () => RefJtd.Jtd.parse(d));
      same('parse(normalize) ' + k, () => Jtd.parse(JtdX.normalize(d)), () => RefJtd.Jtd.parse(RefJtdx.JtdX.normalize(d)));
      same('layoutBoxes ' + k, () => Jtd.layoutBoxes(d), () => RefJtd.Jtd.layoutBoxes(d));
    }
  });
  test('断片が同じ', () => {
    for (let k = 0; k < N / 5; k++) {
      const parts: number[] = [];
      for (let j = rnd(5); j > 0; j--) {
        parts.push(...Array.from({ length: rnd(40) }, () => rnd(256)));
        const u = units();
        parts.push(...ascii('SsmgV.01'), ...Array(12).fill(rnd(3)), ...ascii(rnd(6) ? 'TextV.01' : 'TextV.02'), ...be32(rnd(6) ? u.length : u.length * 9), ...unitBytes(u));
      }
      const d = new Uint8Array(parts);
      same('fragments ' + k, () => Jtd.fragments(d), () => RefJtd.Jtd.fragments(d));
    }
  });
  test('図の WMF (DIB の base64) が同じ', () => {
    for (let k = 0; k < N / 5; k++) {
      // METAFILE の包み + WMF (窓の大きさ・DibStretchBlt・StretchDIB・DibBitBlt)
      const recs: number[][] = [[...le32(5), ...le16(0x020c), ...le16(100), ...le16(100)]];
      for (let j = 1 + rnd(4); j > 0; j--) {
        const w = 1 + rnd(30), h = 1 + rnd(30), bits = pick([1, 4, 8, 24, 32]);
        const colors = bits <= 8 ? 1 << bits : 0, row = Math.ceil(w * bits / 32) * 4;
        const dib = [...le32(40), ...le32(w), ...le32(pick([h, -h])), ...le16(1), ...le16(bits), ...le32(0), ...le32(0), ...le32(0), ...le32(0), ...le32(0), ...le32(0),
          ...Array.from({ length: colors * 4 + row * h }, () => rnd(256))];
        const fn = pick([0x0b41, 0x0f43, 0x0940]);
        const pre = fn === 0x0b41 ? 20 : fn === 0x0f43 ? 22 : 16;
        const body = [...le16(fn), ...Array.from({ length: pre }, () => rnd(40)), ...dib];
        if (body.length % 2) body.push(0);
        recs.push([...le32((body.length + 4) / 2), ...body]);
      }
      recs.push([...le32(3), 0, 0]);
      const wmf = [...le16(1), ...le16(9), ...le16(0x300), ...le32(0), ...le16(0), ...le32(0), ...le16(0), ...recs.flat()];
      const b = new Uint8Array([...ascii('METAFILE'), ...Array(28).fill(0), ...le32(1000), ...le32(800), ...Array(4).fill(0), ...wmf]);
      new DataView(b.buffer).setUint32(54, (b.length - 48) / 2, true);
      same('wmfSvg ' + k, () => Jtd.wmfSvg(b), () => RefJtd.Jtd.wmfSvg(b));
    }
  });
});

// ---- 実物 (KERNELS_JTD=フォルダー) ----
const dirs = (process.env.KERNELS_JTD || '').split(';').filter(Boolean);
describe.skipIf(!dirs.length)('実物の一太郎の文書', () => {
  let restore = () => {};
  beforeAll(() => { restore = whatwgSjis(); });   // 【追加 0.9771】図の文字の Shift_JIS を WHATWG のとおりに (jtd-compare の説明)
  afterAll(() => restore());
  test('前の版と同じ', () => {
    const files: string[] = [];
    const walk = (d: string) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) walk(p); else if (/\.(jtd|jtdc|jtt|jttc)$/i.test(e.name)) files.push(p); } };
    dirs.forEach(walk);
    const bad: string[] = [];
    for (const f of files) { const r = compareJtdFile(new Uint8Array(fs.readFileSync(f))); if (r.bad.length) bad.push(path.basename(f) + ': ' + r.bad.slice(0, 5).join(', ')); }
    console.log('一太郎の実物 ' + files.length + ' 個、食い違い ' + bad.length);
    expect(bad).toEqual([]);
  }, 3600000);
});
