// 【追加 0.9962】rust/kernels (WebAssembly) の ZIP 書庫の目次の読み (zip_toc.rs) が、0.9961 までの TypeScript
// (tests/unit/ref/zip-toc-ts.ts に凍結) と同じ目次 (名前・方式・大きさ・位置・暗号化・CRC・更新日時・AES・切れた中身)・同じ件数の
// 知らせ (omitted・broken・cut)・同じ例外 (種類と文) を返すことを、手で組み立てた書庫 (ZIP64・Unicode Path・拡張の時刻・AES・
// データ記述子・コメント・名前の文字コード) とそれを壊した・切ったもので確かめる。listEntries・listEntriesOfBlob・salvageEntries の 3 つ。
// 手元の見本: KERNELS_ZIP=<フォルダー> の *.zip などの書庫 (下のフォルダーも) をすべて比べる。回数は KERNELS_FUZZ (既定 3000)、種は KERNELS_SEED。
import { describe, expect, test } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { ZipReader as N } from '../../src/common/archive/zip';
import { ZipReader as T } from './ref/zip-toc-ts';
import { crc32 } from '../../src/common/archive/crc32';
import { afterAll, beforeAll } from 'vitest';
import { restoreTextDecoder, useBrowserTextDecoder } from './ref/textdecoder-whatwg';
// 【追加 0.10041】部品の文字コードは encoding_rs (ブラウザと同じ字)。凍結した TS の TextDecoder も Node (ICU) でなくブラウザと同じ字にして比べる (ref/textdecoder-whatwg.ts)
beforeAll(useBrowserTextDecoder);
afterAll(restoreTextDecoder);

const FUZZ = Number(process.env.KERNELS_FUZZ || 3000);
let seed = Number(process.env.KERNELS_SEED || 9962);
const rnd = (n: number) => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed % n; };

class W {
  a: number[] = [];
  u8(v: number) { this.a.push(v & 255); return this; }
  u16(v: number) { this.a.push(v & 255, (v >>> 8) & 255); return this; }
  u32(v: number) { for (let i = 0; i < 4; i++) this.a.push((v >>> (8 * i)) & 255); return this; }
  u64(v: number) { this.u32(v % 2 ** 32); return this.u32(Math.floor(v / 2 ** 32)); }
  raw(b: ArrayLike<number>) { for (let i = 0; i < b.length; i++) this.a.push(b[i] & 255); return this; }
}
const enc = new TextEncoder();
const sjisTable: Record<string, number[]> = { 写: [0x8e, 0xca], 真: [0x90, 0x5e], 図: [0x90, 0x7d], ﾃ: [0xc3], ｽ: [0xbd] };
/** 名前のバイト列 (ASCII・UTF-8・Shift_JIS・CP437 らしいもの・でたらめ) */
function nameBytes(): { b: number[]; utf8Flag: boolean } {
  const base = ['a.txt', 'dir/', 'PHOTO/P0001.JPG', 'DRAWING/D1.P21', '[Content_Types].xml', ''][rnd(6)];
  switch (rnd(6)) {
    case 0: return { b: [...enc.encode('写真/' + base)], utf8Flag: rnd(2) === 0 };
    case 1: return { b: [...'写真図'].flatMap(c => sjisTable[c]).concat([...enc.encode(base)]), utf8Flag: false };
    case 2: return { b: [0x82, 0x81, 0xe9, ...enc.encode(base)], utf8Flag: false };
    case 3: return { b: Array.from({ length: rnd(12) }, () => rnd(256)), utf8Flag: rnd(3) === 0 };
    case 4: return { b: [...sjisTable['ﾃ'], ...sjisTable['ｽ']], utf8Flag: false };
    default: return { b: [...enc.encode(base)], utf8Flag: rnd(4) === 0 };
  }
}
/** 拡張フィールド (ZIP64・Unicode Path・拡張の時刻・AES・でたらめ) */
function extraOf(name: number[], z64: number[], enc99: boolean): number[] {
  const w = new W();
  const parts = rnd(4);
  for (let i = 0; i < parts; i++) {
    switch (rnd(6)) {
      case 0: { const v = new W(); for (const x of z64) v.u64(x); w.u16(1).u16(rnd(10) ? v.a.length : rnd(40)).raw(v.a); break; }
      case 1: { const u = [...enc.encode('ユニ/' + rnd(100))]; if (!rnd(6)) u.push(0xff); w.u16(0x7075).u16(5 + u.length).u8(rnd(8) ? 1 : 2).u32(rnd(6) ? crc32(new Uint8Array(name)) : rnd(2 ** 32)).raw(u); break; }
      case 2: w.u16(0x5455).u16(rnd(5) ? 5 : 3).u8(rnd(4) ? 1 : 0).u32(rnd(2 ** 31)); break;
      case 3: w.u16(0x9901).u16(7).u16(1 + rnd(2)).u8(0x41).u8(rnd(8) ? 0x45 : 0x46).u8(rnd(4)).u16([0, 8, 9, 12][rnd(4)]); break;
      case 4: w.u16(rnd(65536)).u16(rnd(20)).raw(Array.from({ length: rnd(20) }, () => rnd(256))); break;
      default: if (enc99) w.u16(0x9901).u16(7).u16(2).u8(0x41).u8(0x45).u8(3).u16(8);
    }
  }
  return w.a;
}
/** 書庫を組み立てる。ZIP64・データ記述子・コメントを入れることがある */
function zip(): Uint8Array {
  const n = rnd(10) ? rnd(6) : rnd(40);
  const body = new W(), cd = new W();
  let count = 0;
  for (let i = 0; i < n; i++) {
    const { b: name, utf8Flag } = nameBytes();
    const data = Array.from({ length: rnd(30) }, () => rnd(256));
    const encd = rnd(6) === 0, method = encd && rnd(2) ? 99 : [0, 8, 9, 12][rnd(4)], desc = rnd(4) === 0;
    const flags = (encd ? 1 : 0) | (desc ? 8 : 0) | (utf8Flag ? 0x800 : 0);
    const big = rnd(8) === 0;
    const crc = rnd(5) ? crc32(new Uint8Array(data)) : 0;
    const time = rnd(65536), date = rnd(3) ? ((rnd(50) << 9) | ((rnd(14)) << 5) | rnd(33)) : rnd(65536);
    const lho = body.a.length;
    const ext = extraOf(name, [data.length, data.length, lho].slice(0, big ? 3 : rnd(3)), method === 99);
    body.u32(0x04034b50).u16(20).u16(flags).u16(method).u16(time).u16(date).u32(desc ? 0 : crc).u32(desc ? 0 : (big ? 0xFFFFFFFF : data.length)).u32(desc ? 0 : (big ? 0xFFFFFFFF : data.length)).u16(name.length).u16(ext.length).raw(name).raw(ext).raw(data);
    if (desc) { if (rnd(3)) body.u32(0x08074b50); body.u32(crc).u32(data.length).u32(data.length); }
    const cmt = rnd(5) ? [] : [...enc.encode('cmt')];
    cd.u32(0x02014b50).u16(20).u16(20).u16(flags).u16(method).u16(time).u16(date).u32(crc)
      .u32(big ? 0xFFFFFFFF : data.length).u32(big ? 0xFFFFFFFF : data.length).u16(name.length).u16(ext.length).u16(cmt.length).u16(0).u16(0).u32(0)
      .u32(big && rnd(2) ? 0xFFFFFFFF : lho).raw(name).raw(ext).raw(cmt);
    count++;
  }
  const cdOff = body.a.length, cdSize = cd.a.length;
  const out = new W().raw(body.a).raw(cd.a);
  const z64 = rnd(6) === 0;
  if (z64) {
    const rec = out.a.length;
    out.u32(0x06064b50).u64(44).u16(45).u16(45).u32(0).u32(0).u64(count).u64(rnd(8) ? count : count + rnd(5)).u64(cdSize).u64(rnd(10) ? cdOff : rnd(2 ** 40));
    out.u32(0x07064b50).u32(0).u64(rnd(10) ? rec : rnd(2 ** 34)).u32(1);
  }
  const zc = rnd(4) ? [] : [...enc.encode(rnd(2) ? 'comment' : 'PK\x05\x06 in comment')];
  const cnt = rnd(10) ? count : rnd(70000);
  out.u32(0x06054b50).u16(0).u16(0).u16(z64 && rnd(2) ? 0xFFFF : cnt & 0xFFFF).u16(cnt & 0xFFFF).u32(z64 && rnd(2) ? 0xFFFFFFFF : cdSize).u32(z64 ? 0xFFFFFFFF : (rnd(12) ? cdOff : rnd(cdOff + 100))).u16(rnd(10) ? zc.length : rnd(200)).raw(zc);
  const u8 = new Uint8Array(out.a);
  // 壊す・切る
  switch (rnd(8)) {
    case 0: for (let k = 0; k < 1 + rnd(4); k++) u8[rnd(u8.length || 1)] = rnd(256); return u8;
    case 1: return u8.subarray(0, rnd(u8.length + 1));
    case 2: return u8.subarray(rnd(Math.max(1, cdOff)));
    default: return u8;
  }
}

const shape = (l: ReturnType<typeof N.listEntries>) => ({ list: l.map(e => ({ ...e })), omitted: l.omitted, broken: l.broken, cut: l.cut });
function run(f: () => ReturnType<typeof N.listEntries>) {
  try { return shape(f()); } catch (e) { return { throw: (e as Error).constructor.name, msg: (e as Error).message }; }
}
async function runA(f: () => Promise<ReturnType<typeof N.listEntries>>) {
  try { return shape(await f()); } catch (e) { return { throw: (e as Error).constructor.name, msg: (e as Error).message }; }
}
const ab = (u: Uint8Array) => u.slice().buffer as ArrayBuffer;
const hit = { list: 0, entries: 0, salvage: 0 };

describe('ZIP の目次: Rust と凍結した TypeScript', () => {
  test('listEntries・salvageEntries', () => {
    for (let i = 0; i < FUZZ; i++) {
      const u8 = zip();
      const a = run(() => N.listEntries(ab(u8)));
      expect(a, 'list ' + i).toEqual(run(() => T.listEntries(ab(u8))));
      if ('list' in a) { hit.list++; hit.entries += a.list.length; }
      for (const wp of [false, true]) {
        const s = run(() => N.salvageEntries(ab(u8), wp));
        expect(s, 'salvage ' + wp + ' ' + i).toEqual(run(() => T.salvageEntries(ab(u8), wp)));
        if ('list' in s && s.list.length) hit.salvage++;
      }
      // 終端レコードを外した (後ろが欠けた) もの
      const cut = u8.subarray(0, Math.max(0, u8.length - 22 - rnd(200)));
      expect(run(() => N.salvageEntries(ab(cut), true)), 'salvage cut ' + i).toEqual(run(() => T.salvageEntries(ab(cut), true)));
    }
  });
  test('listEntriesOfBlob', async () => {
    for (let i = 0; i < FUZZ; i++) {
      const u8 = zip(), b = new Blob([u8.slice()]);
      expect(await runA(() => N.listEntriesOfBlob(b)), 'blob ' + i).toEqual(await runA(() => T.listEntriesOfBlob(b)));
    }
  });
  test('大きな書庫の終わりだけを読む (前に 70 KB の詰め物・ZIP64 の記録が終わりの窓の外)', async () => {
    for (let i = 0; i < 200; i++) {
      const z = zip(), pad = new Uint8Array(70000 + rnd(30000)), u8 = new Uint8Array(pad.length + z.length);
      u8.set(pad); u8.set(z, pad.length);
      const b = new Blob([u8]);
      expect(await runA(() => N.listEntriesOfBlob(b)), 'big ' + i).toEqual(await runA(() => T.listEntriesOfBlob(b)));
    }
  });
  test('件数の上限 (65,535) を超える目次', () => {
    const w = new W(), cd = new W(), n = 65540;
    for (let i = 0; i < n; i++) cd.u32(0x02014b50).u16(20).u16(20).u16(0).u16(0).u16(0).u16(0x5021).u32(0).u32(0).u32(0).u16(1).u16(0).u16(0).u16(0).u16(0).u32(0).u32(0).u8(0x61);
    w.raw(cd.a).u32(0x06054b50).u16(0).u16(0).u16(0).u16(0).u32(cd.a.length).u32(0).u16(0);
    const u8 = new Uint8Array(w.a);
    const a = run(() => N.listEntries(ab(u8)));
    expect(a).toEqual(run(() => T.listEntries(ab(u8))));
    expect((a as { omitted: number }).omitted).toBeGreaterThan(0);
  });
  test('読めたものの数', () => {
    console.log(`読めた数: 目次 ${hit.list} 個 (${hit.entries} 件)・頭からたどれた ${hit.salvage} 個 (各 ${FUZZ} 個のうち)`);
    expect(hit.list * hit.salvage).toBeGreaterThan(0);
  });
  const dir = process.env.KERNELS_ZIP;
  test.skipIf(!dir)('手元の見本 (KERNELS_ZIP)', async () => {
    const files: string[] = [];
    const walk = (d: string) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) walk(p); else if (/\.(zip|docx|xlsx|pptx|odt|ods|odp|sfz|p2z|epub|dwfx|kmz|ifczip|3mf|jar)$/i.test(e.name)) files.push(p); } };
    walk(dir!);
    let n = 0;
    for (const p of files) {
      const u8 = new Uint8Array(fs.readFileSync(p));
      const a = run(() => N.listEntries(ab(u8)));
      expect(a, p).toEqual(run(() => T.listEntries(ab(u8))));
      expect(await runA(() => N.listEntriesOfBlob(new Blob([u8]))), p).toEqual(await runA(() => T.listEntriesOfBlob(new Blob([u8]))));
      if ('list' in a) n += a.list.length;
    }
    console.log(`見本 ${files.length} 個 (${n} 件) で同じ`);
  });
});
