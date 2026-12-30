// 【追加 0.9826】Word 97-2003・6.0 / 95 の本文の並び (ピース表)・本文の文字・書式の表 (FKP) を rust/kernels/src/doc.rs にした。
// src/office-core/word/reader.ts の docLayout が、0.9825 までの TypeScript (tests/unit/ref/doc-layout-ts.ts に凍結) と同じ結果
// (または同じ種類の例外) を返すかを比べる。乱数で組んだ表と、見本 (QD_DOC_SAMPLES = Apache POI の test-data/document など。
// リポジトリには入れない) とその表・本文を壊したもの。回数は KERNELS_FUZZ (既定 1500)。
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, test } from 'vitest';
import { readCfb } from '../../src/office-core/common/cfb';
import { docLayout } from '../../src/office-core/word/reader';
import * as Ref from './ref/doc-layout-ts';

const N = Number(process.env.KERNELS_FUZZ || 1500);
let seed = 9826;
const rnd = (n: number) => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed % n; };
const sjis = new TextDecoder('shift_jis');
const extText = (u8: Uint8Array) => { let s = ''; for (let i = 0; i + 1 < u8.length; i += 2) { const u = u8[i] | u8[i + 1] << 8; s += u >= 0x3000 ? (sjis.decode(new Uint8Array([u >> 8, u & 0xFF]))[0] ?? '?') : String.fromCharCode(u & 0xFF); } return s; };
const run = (f: () => unknown) => { try { return JSON.stringify(f()); } catch (e) { return '例外: ' + (e as Error).constructor.name; } };

interface In { wd: Uint8Array; tbl: Uint8Array; w6: boolean; ext6: boolean; flags: number; pairs: Record<number, { fc: number; lcb: number }>; }
function both(o: In, what: string) {
  if (o.w6 && o.wd.length < 0x20) return;   // FIB を読む所で止まる (readDoc の頭)
  const pair = (i: number) => o.pairs[i];
  // Word 6.0 / 95 の fcMin・fcMac は、凍結した方は WordDocument の頭から読むので、同じ所から取る
  const dv = new DataView(o.wd.buffer, o.wd.byteOffset, o.wd.byteLength);
  const fcMin = o.w6 ? dv.getUint32(0x18, true) : 0, fcMac = o.w6 ? dv.getUint32(0x1C, true) : 0;
  const a = run(() => docLayout(o.wd, o.tbl, o.w6, o.ext6, !!(o.flags & 4), fcMin, fcMac, pair(33), pair(12), pair(13), extText));
  const b = run(() => {
    return Ref.docLayout({ wd: o.wd, tbl: o.w6 ? o.wd : o.tbl, w6: o.w6, ext6: o.ext6, flags: o.flags, pair, extText });
  });
  expect(a, what).toBe(b);
}

/** 文書の流れから比べる入力を作る (0.9825 の readDoc の頭と同じ読み方。暗号化された文書と短すぎるものは null) */
function inputs(wd: Uint8Array, tbl0: (name: string) => Uint8Array | null): In | null {
  if (wd.length < 0x200) return null;
  const dv = new DataView(wd.buffer, wd.byteOffset, wd.byteLength);
  const nFib = dv.getUint16(2, true);
  if (nFib < 100) return null;
  const w6 = nFib < 0xC1, flags = dv.getUint16(10, true);
  if (flags & 0x0100) return null;
  const tbl = w6 ? wd : tbl0(flags & 0x0200 ? '1Table' : '0Table');
  if (!tbl) return null;
  const csw = w6 ? 0 : dv.getUint16(32, true), lw = 34 + csw * 2 + 2, cslw = w6 ? 0 : dv.getUint16(lw - 2, true);
  const fl = w6 ? 0x58 : lw + cslw * 4 + 2;
  const pairs: In['pairs'] = {};
  for (const i of [12, 13, 33]) { if (fl + i * 8 + 8 > wd.length) return null; pairs[i] = { fc: dv.getUint32(fl + i * 8, true), lcb: dv.getUint32(fl + i * 8 + 4, true) }; }
  return { wd, tbl, w6, ext6: w6 && !!(flags & 0x1000), flags, pairs };
}

describe('Word の本文の並びと書式の表を Rust で読む版が凍結した TypeScript と同じ', () => {
  test('乱数で組んだ表', () => {
    for (let t = 0; t < N; t++) {
      const w6 = !rnd(3), ext6 = w6 && !rnd(3), flags = (rnd(2) ? 4 : 0) | (ext6 ? 0x1000 : 0);
      const pages = 1 + rnd(6);
      const wd = new Uint8Array(pages * 512 + rnd(3) * rnd(300));
      for (let i = 0; i < wd.length; i++) wd[i] = rnd(4) ? rnd(256) : 0;
      // FKP のページ (2 ページ目から)
      for (let pg = 1; pg < pages; pg++) {
        const base = pg * 512, crun = rnd(4) ? rnd(20) : rnd(256);
        wd[base + 511] = crun;
        let fc = rnd(100);
        for (let k = 0; k <= crun && base + k * 4 + 4 <= base + 511; k++) { new DataView(wd.buffer).setUint32(base + k * 4, fc, true); fc += rnd(4) ? rnd(200) : rnd(0x100000000); }
      }
      const tbl = new Uint8Array(rnd(4) ? 200 + rnd(400) : rnd(40));
      for (let i = 0; i < tbl.length; i++) tbl[i] = rnd(256);
      const T = w6 ? wd : tbl, tdv = new DataView(T.buffer);
      const at = (n: number) => rnd(T.length + 10) - (rnd(4) ? 0 : n);
      // ピース表 (前に Prc を 0〜2 個)
      let clxFc = rnd(Math.max(1, T.length - 60)), q = clxFc;
      const setU = (o: number, v: number, b: number) => { if (o >= 0 && o + b <= T.length) { if (b === 1) T[o] = v; else if (b === 2) tdv.setUint16(o, v, true); else tdv.setUint32(o, v >>> 0, true); } };
      for (let k = rnd(3); k > 0; k--) { setU(q, 1, 1); const l = rnd(8); setU(q + 1, l, 2); q += 3 + l; }
      const np = 1 + rnd(5);
      setU(q, rnd(10) ? 2 : rnd(4), 1); setU(q + 1, rnd(8) ? 4 + np * 12 : rnd(200), 4); q += 5;
      let cp = 0;
      for (let k = 0; k <= np; k++) { setU(q + k * 4, cp, 4); cp += rnd(5) ? rnd(300) : rnd(0x100000000); }
      for (let k = 0; k < np; k++) setU(q + (np + 1) * 4 + k * 8 + 2, (rnd(2) ? 0x40000000 : 0) | (rnd(3) ? rnd(wd.length * 2) : rnd(0x40000000)), 4);
      if (rnd(8) === 0) clxFc = at(10);
      const clxLcb = (q - clxFc) + (np + 1) * 4 + np * 8 + (rnd(4) ? 0 : rnd(50) - 25);
      // BTE の並び
      const bte = (isPap: boolean) => {
        if (!rnd(6)) return { fc: rnd(T.length), lcb: rnd(3) ? 0 : rnd(100) };
        const n = 1 + rnd(4), fc = rnd(Math.max(1, T.length - 40));
        for (let k = 0; k < n; k++) w6 ? setU(fc + (n + 1) * 4 + k * 2, rnd(5) ? 1 + rnd(pages) : rnd(70000), 2) : setU(fc + (n + 1) * 4 + k * 4, (rnd(5) ? 1 + rnd(pages) : rnd(0x100000000)) >>> 0, 4);
        void isPap;
        return { fc, lcb: 4 + n * (w6 ? 6 : 8) + (rnd(5) ? 0 : rnd(20)) };
      };
      if (rnd(2)) { new DataView(wd.buffer).setUint32(0x18, rnd(wd.length), true); new DataView(wd.buffer).setUint32(0x1C, rnd(wd.length + 100), true); }
      both({ wd, tbl, w6, ext6, flags, pairs: { 33: { fc: Math.max(0, clxFc), lcb: Math.max(0, clxLcb) }, 12: bte(false), 13: bte(true) } }, '乱数 ' + t);
    }
  });

  const dir = process.env.QD_DOC_SAMPLES;
  test.skipIf(!dir)('見本の文書と壊したもの', () => {
    const samples: In[] = [];
    for (const f of fs.readdirSync(dir!).filter(n => /\.doc$/i.test(n)).sort()) {
      const b = fs.readFileSync(path.join(dir!, f));
      let cfb; try { cfb = readCfb(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength)); } catch { continue; }
      const wd = cfb.stream('WordDocument');
      const o = wd && inputs(wd, n => cfb.stream(n));
      if (!o) continue;
      both(o, f);
      samples.push(o);
    }
    expect(samples.length).toBeGreaterThan(0);
    for (let t = 0; t < N; t++) {
      const s = samples[rnd(samples.length)];
      const wd = s.wd.slice(), tbl = s.w6 ? wd : s.tbl.slice();
      const hit = (b: Uint8Array, around: number) => { for (let k = 1 + rnd(6); k > 0 && b.length; k--) b[Math.min(b.length - 1, Math.max(0, around + rnd(64) - 8))] = rnd(256); };
      if (rnd(2)) hit(tbl, s.pairs[33].fc + rnd(Math.max(1, s.pairs[33].lcb)));
      if (rnd(2)) hit(tbl, s.pairs[rnd(2) ? 12 : 13].fc + rnd(Math.max(1, s.pairs[12].lcb)));
      if (rnd(2)) hit(wd, rnd(wd.length));
      const pairs = { ...s.pairs };
      if (!rnd(6)) pairs[[12, 13, 33][rnd(3)]] = { fc: rnd(tbl.length + 10), lcb: rnd(3) ? rnd(200) : rnd(0x100000000) };
      both({ ...s, wd: rnd(8) ? wd : wd.subarray(0, rnd(wd.length)), tbl: rnd(8) ? tbl : tbl.subarray(0, rnd(tbl.length)), pairs }, '壊したもの ' + t);
    }
  }, 600000);
});
