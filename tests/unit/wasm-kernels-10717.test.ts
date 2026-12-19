// 【追加 0.10717】JPEG 2000 の頭の読み (jpx_parse)・PDF に包む所 (jpx_pdf)・RGBA にする所 (jpx_rgba) (rust/kernels/src/jpx.rs) を、
// 0.10716 までの TypeScript (tests/unit/ref/jpx-ts.ts) と比べる。本物の符号化 (@cornerstonejs/codec-openjpeg) で作ったコードストリームを
// jp2 の箱 (長い箱・長さ 0・壊れた長さ・jp2h の中の colr・pclr) に包み、バイトを乱し・切ったものと、乱した画素・成分・ビット・色空間で比べる。
// 回数は KERNELS_FUZZ (既定 3000)、種は KERNELS_SEED。
import { describe, expect, test } from 'vitest';
import { createRequire } from 'node:module';
import { Jpx } from '../../src/app/formats/image/jpx';
import { jpxToRgba } from '../../src/app/formats/image/jpx-reduce';
import * as Ref from './ref/jpx-ts';

const FUZZ = Number(process.env.KERNELS_FUZZ || 3000);
let seed = Number(process.env.KERNELS_SEED || 10717) >>> 0;
const rnd = (n: number) => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return n <= 0 ? 0 : Math.floor((seed / 4294967296) * n); };
const pick = <T>(a: readonly T[]): T => a[rnd(a.length)]!;
const req = createRequire(import.meta.url);
async function encode(w: number, h: number, comps: number, levels: number, bits: number): Promise<Uint8Array> {
  const M = await req('@cornerstonejs/codec-openjpeg/wasmjs')({ print() { /* 黙らせる */ }, printErr() { /* 黙らせる */ } });
  const e = new M.J2KEncoder();
  e.getDecodedBuffer({ width: w, height: h, bitsPerSample: bits, componentCount: comps, isSigned: false });
  e.setDecompositions(levels);
  e.encode();
  const out = new Uint8Array(e.getEncodedBuffer());
  e.delete();
  return out;
}
const cat = (...a: Uint8Array[]) => { const o = new Uint8Array(a.reduce((n, x) => n + x.length, 0)); let p = 0; for (const x of a) { o.set(x, p); p += x.length; } return o; };
function box(type: string, body: Uint8Array): Uint8Array {
  const mode = rnd(10);
  const head = mode === 0 ? 16 : 8;
  const out = new Uint8Array(head + body.length);
  const dv = new DataView(out.buffer);
  if (mode === 0) { dv.setUint32(0, 1); dv.setUint32(12, out.length); } else dv.setUint32(0, mode === 1 ? 0 : mode === 2 ? rnd(20) : out.length);
  for (let i = 0; i < 4; i++) out[(mode === 0 ? 4 : 4) + i] = type.charCodeAt(i);
  out.set(body, head);
  return out;
}
const SIG = new Uint8Array([0, 0, 0, 12, 0x6A, 0x50, 0x20, 0x20, 0x0D, 0x0A, 0x87, 0x0A]);
function jp2(cs: Uint8Array): Uint8Array {
  const inner: Uint8Array[] = [box('ihdr', new Uint8Array(14))];
  for (let i = rnd(3); i > 0; i--) inner.push(rnd(2) ? box('colr', new Uint8Array([pick([1, 2]), 0, 0, 0, 0, 0, pick([16, 17, 18, 12, 0])])) : box('pclr', new Uint8Array([0, 1, 1, 7, 0])));
  return cat(SIG, box('ftyp', new Uint8Array(12)), box(pick(['jp2h', 'jp2h', 'xxxx']), cat(...inner)), box(pick(['jp2c', 'jp2c', 'jp2x']), cs));
}

describe('0.10717 JPEG 2000 (Rust と前の TypeScript)', async () => {
  const streams = [await encode(31, 17, 1, 2, 8), await encode(40, 20, 3, 3, 8), await encode(64, 64, 1, 4, 16), await encode(64, 64, 4, 2, 8)];
  test('頭の読み', () => {
    for (let t = 0; t < FUZZ; t++) {
      let u = pick(streams).slice();
      if (rnd(3)) u = jp2(u);
      for (let i = rnd(4); i > 0; i--) u[rnd(Math.min(u.length, 200))] = rnd(256);
      if (!rnd(4)) u = u.subarray(0, rnd(u.length + 1));
      if (!rnd(8)) u = cat(new Uint8Array(rnd(5)), u);
      expect(Jpx.parse(u)).toEqual(Ref.Jpx.parse(u));
    }
  });
  test('PDF に包む', () => {
    for (let t = 0; t < 300; t++) {
      const d = new Uint8Array(rnd(3000)).map(() => rnd(256)), w = pick([1, 31, 4000, 65535, rnd(100000)]), h = pick([1, 17, 9999, rnd(100000)]);
      expect(Jpx.wrapPdf(d, w, h)).toEqual(Ref.Jpx.wrapPdf(d, w, h));
    }
  });
  test('RGBA に', () => {
    for (let t = 0; t < FUZZ / 10; t++) {
      const w = 1 + rnd(9), h = 1 + rnd(9), comps = 1 + rnd(5), bits = pick([1, 5, 8, 9, 12, 16]), signed = !rnd(3), enumcs = pick([0, 12, 16, 17, 18]);
      const need = w * h * comps * (bits > 8 ? 2 : 1);
      const d = new Uint8Array(rnd(5) ? need : bits > 8 ? need + 2 * rnd(3) : rnd(need + 1)).map(() => rnd(256));
      let a: unknown, b: unknown;
      try { a = jpxToRgba(d, w, h, comps, bits, signed, enumcs); } catch (e) { a = String(e); }
      try { b = Ref.jpxToRgba(d, w, h, comps, bits, signed, enumcs); } catch (e) { b = String(e); }
      expect(a).toEqual(b);
    }
  });
});
