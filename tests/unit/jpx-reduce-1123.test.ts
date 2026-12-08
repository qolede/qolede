// 【追加 0.1123】大きな JPEG 2000 を縮めた解像度で復号する: 見出しの読み (段・色の表・間引き)、段の選び方、画素の並べ替え、
// 同梱の部品 (OpenJPEG) で縮めた段を復号した結果。見本は同じ包み (@cornerstonejs/codec-openjpeg) の符号化の版で試験のときに作る (リポジトリに入れない)。
// PNG にする所 (OffscreenCanvas) と、PDFium との切り替えは画面で確かめる。
import { describe, expect, test } from 'vitest';
import { createRequire } from 'node:module';
import { Jpx } from '../../src/app/formats/image/jpx';
import { canReduce, pickLevel, sizeAt, jpxToRgba } from '../../src/app/formats/image/jpx-reduce';

const req = createRequire(import.meta.url);
const W = 1000, H = 600;
async function encode(w: number, h: number, comps: number, levels: number, bits = 8): Promise<Uint8Array> {
  const M = await req('@cornerstonejs/codec-openjpeg/wasmjs')({ print() { /* 黙らせる */ }, printErr() { /* 黙らせる */ } });
  const e = new M.J2KEncoder();
  const px = e.getDecodedBuffer({ width: w, height: h, bitsPerSample: bits, componentCount: comps, isSigned: false });
  const v = bits > 8 ? new Uint16Array(px.buffer, px.byteOffset, px.length / 2) : px;
  const top = 2 ** bits - 1;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = (y * w + x) * comps;
    v[i] = Math.round(x / (w - 1) * top);
    if (comps >= 3) { v[i + 1] = Math.round(y / (h - 1) * top); v[i + 2] = top >> 1; }
  }
  e.setDecompositions(levels);
  e.encode();
  const out = new Uint8Array(e.getEncodedBuffer());
  e.delete();
  return out;
}
const box = (type: string, body: Uint8Array | number[]) => {
  const b = body instanceof Uint8Array ? body : new Uint8Array(body);
  const out = new Uint8Array(8 + b.length);
  new DataView(out.buffer).setUint32(0, out.length);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(b, 8);
  return out;
};
const cat = (...a: Uint8Array[]) => { const o = new Uint8Array(a.reduce((n, x) => n + x.length, 0)); let p = 0; for (const x of a) { o.set(x, p); p += x.length; } return o; };
/** 最小の jp2 に包む (署名・ftyp・jp2h (ihdr・colr・あれば pclr)・jp2c) */
const jp2 = (cs: Uint8Array, enumcs: number, palette = false) => cat(
  new Uint8Array([0, 0, 0, 12, 0x6A, 0x50, 0x20, 0x20, 0x0D, 0x0A, 0x87, 0x0A]),
  box('ftyp', [0x6A, 0x70, 0x32, 0x20, 0, 0, 0, 0, 0x6A, 0x70, 0x32, 0x20]),
  box('jp2h', cat(box('ihdr', new Uint8Array(14)), box('colr', [1, 0, 0, 0, 0, 0, enumcs]), ...(palette ? [box('pclr', [0, 1, 1, 7, 0])] : []))),
  box('jp2c', cs));

describe('見出しの読み', async () => {
  const cs = await encode(W, H, 3, 4);
  test('j2k: 大きさ・段・符号・間引き', () => {
    const i = Jpx.parse(cs)!;
    expect([i.container, i.width, i.height, i.components, i.bits, i.codestream, i.levels, i.signed, i.subsampled, i.palette]).toEqual(['j2k', W, H, 3, 8, 0, 4, false, false, false]);
    expect(canReduce(i)).toBe(true);
  });
  test('jp2: コードストリームの位置と colr、pclr があれば縮めて復号しない', () => {
    const f = jp2(cs, 18);
    const i = Jpx.parse(f)!;
    expect([i.container, i.levels, i.enumcs, i.palette, f[i.codestream], f[i.codestream + 1]]).toEqual(['jp2', 4, 18, false, 0xFF, 0x4F]);
    const p = Jpx.parse(jp2(cs, 16, true))!;
    expect([p.palette, canReduce(p)]).toEqual([true, false]);
  });
});

describe('段の選び方', () => {
  const info = { width: 12000, height: 11000, levels: 6 } as never;
  test('画素数が目安以下になる最も小さい段', () => {
    expect(pickLevel(info, 60e6)).toBe(1);   // 1/2 は 6000×5500 = 3,300 万画素
    expect(sizeAt(12000, 11000, 1)).toEqual({ width: 6000, height: 5500 });
    expect(pickLevel(info, 200e6)).toBe(0);
    expect(pickLevel(info, 512 * 512)).toBe(5);   // 375×344
    expect(pickLevel(info, 10)).toBe(6);          // 段が足りなければ一番小さい段
  });
});

describe('画素の並べ替え', () => {
  test('灰色・灰色 + 透明・16 ビット・符号付き・sYCC・CMYK', () => {
    expect([...jpxToRgba(new Uint8Array([10]), 1, 1, 1, 8, false, 0)]).toEqual([10, 10, 10, 255]);
    expect([...jpxToRgba(new Uint8Array([0, 0]), 1, 1, 2, 8, false, 0)]).toEqual([255, 255, 255, 255]);   // 透明は白地
    expect([...jpxToRgba(new Uint8Array([0xFF, 0xFF]), 1, 1, 1, 16, false, 0)]).toEqual([255, 255, 255, 255]);
    expect([...jpxToRgba(new Uint8Array([0x00, 0x00]), 1, 1, 1, 16, true, 0)]).toEqual([128, 128, 128, 255]);   // 符号付きの 0 は真ん中
    expect([...jpxToRgba(new Uint8Array([200, 128, 128]), 1, 1, 3, 8, false, 18)]).toEqual([200, 200, 200, 255]);
    expect([...jpxToRgba(new Uint8Array([0, 0, 0, 0]), 1, 1, 4, 8, false, 12)]).toEqual([255, 255, 255, 255]);   // CMYK の 0 は白
  });
});

describe('同梱の部品 (OpenJPEG) で縮めた段を復号する', async () => {
  const D = await req('@cornerstonejs/codec-openjpeg/decodewasmjs')({ print() { /* 黙らせる */ }, printErr() { /* 黙らせる */ } });
  const run = (f: Uint8Array, level: number) => {
    const i = Jpx.parse(f)!;
    const d = new D.J2KDecoder();
    const cs = f.subarray(i.codestream);
    d.getEncodedBuffer(cs.length).set(cs);
    d.decodeSubResolution(level, 0);
    const px = new Uint8Array(d.getDecodedBuffer());
    d.delete();
    const s = sizeAt(i.width, i.height, level);
    return { s, px, rgba: jpxToRgba(px, s.width, s.height, i.components, i.bits, i.signed, i.enumcs) };
  };
  test('jp2 の RGB を 1/4 で: 大きさが合い、絵 (左右・上下の濃淡) が保たれる', async () => {
    const r = run(jp2(await encode(W, H, 3, 4), 16), 2);
    expect(r.s).toEqual({ width: 250, height: 150 });
    expect(r.px.length).toBe(250 * 150 * 3);
    const at = (x: number, y: number) => Array.from(r.rgba.subarray((y * 250 + x) * 4, (y * 250 + x) * 4 + 3));
    const near = (a: number[], b: number[]) => a.every((v, k) => Math.abs(v - b[k]) <= 6);
    expect(near(at(0, 0), [0, 0, 127])).toBe(true);
    expect(near(at(249, 149), [255, 255, 127])).toBe(true);
    expect(near(at(125, 75), [128, 128, 127])).toBe(true);
  });
  test('16 ビットの灰色を 1/8 で', async () => {
    const r = run(await encode(800, 400, 1, 5, 16), 3);
    expect(r.s).toEqual({ width: 100, height: 50 });
    expect(r.px.length).toBe(100 * 50 * 2);
    expect(r.rgba[0]).toBeLessThan(4);
    expect(r.rgba[(99) * 4]).toBeGreaterThan(250);
  });
});
