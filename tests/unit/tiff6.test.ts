// @vitest-environment node
// 【追加 0.766】TIFF 6.0 の、自前のデコーダーで外れていた形式 (YCbCr・32/64 ビット・符号つき・浮動小数点・Predictor 3・
// CIELab・向き) の試験。見本と正解 (8 ビットの RGBA) は作者が用意したもの (tests/fixtures/tiff6/。manifest.json に
// 寸法と許容差)。正解は参考の tiff6.js が出したもので、コードは取り込まず、規格どおりに書いた自前と照らすのにだけ使う。
//   ・CMYK は、0.869 から自前も掛け算の式 (PDFium の経路に近い) にしたので、正解と合う (0.868 までは対象外)。
//   ・CCITT の g4・g3・mh・g4noise は、PhotometricInterpretation の白黒の向きが正解と自前で食い違う。libtiff (Pillow) で
//     作った見本と実物の図面では自前が正しいので、ここでは確かめない (0.766 の変更履歴)。
//   ・lab は、CIELab (Photometric 8) なのに a・b を 128 を 0 とする形で書いた見本。規格 (と libtiff・Pillow) では
//     符号つきなので、そのままでは合わない。a・b を符号つきに直した lab-signed.tif と、ICCLab (Photometric 9) に
//     付け替えた lab-icc.tif で、同じ正解と合うことを確かめる。
//   ・float-pred3 は、浮動小数点の差分の平面を下位のバイトから並べた見本 (規格・libtiff は上位から)。自前は規格の
//     並びで荒れるときだけ逆の並びを試すので通る。
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, test } from 'vitest';
import { TiffDecoder } from '../../src/tiff/tiff-decoder';
import { wrapTiffPage } from '../../src/tiff/tiff-pdf';

const dir = path.join(__dirname, '..', 'fixtures', 'tiff6');
const load = (name: string) => { const b = fs.readFileSync(path.join(dir, name)); return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer; };
// 【変更 0.910】見本 (tests/fixtures/tiff6) はリポジトリに入れない。手元にあるときだけ試す
const manifest: Array<{ name: string; w: number; h: number; tol: number; page: number }> = fs.existsSync(path.join(dir, 'manifest.json')) ? JSON.parse(fs.readFileSync(path.join(dir, 'manifest.json'), 'utf8')) : [];
const SKIP = new Set(['g4', 'g3', 'mh', 'g4noise', 'lab']);   // lab は下の lab-signed・lab-icc で確かめる

async function compare(file: string, refName: string, w: number, h: number, page = 0) {
  const r = await TiffDecoder.decode(load(file), page);
  const ref = fs.readFileSync(path.join(dir, refName));
  expect([r.width, r.height]).toEqual([w, h]);
  let max = 0;
  for (let i = 0; i < ref.length; i++) max = Math.max(max, Math.abs(r.rgba[i] - ref[i]));
  return max;
}
// 【変更 0.910】見本 (tests/fixtures/tiff6) はリポジトリに入れない。手元で作ってあるときだけ試す (無ければ飛ばす)。
const HAVE_FX = fs.existsSync(path.join(__dirname, '..', 'fixtures', 'tiff6'));

describe.skipIf(!HAVE_FX)('正解の見本と合う (許容差の内)', () => {
  for (const m of manifest) {
    if (SKIP.has(m.name)) continue;
    test(m.name + (m.page ? ' (' + (m.page + 1) + ' ページ目)' : ''), async () => {
      const refName = m.page ? m.name + '.ref' + m.page + '.bin' : m.name + '.ref.bin';
      expect(await compare(m.name + '.tif', refName, m.w, m.h, m.page)).toBeLessThanOrEqual(m.tol);
    });
  }
  test('浮動小数点の差分 (Predictor 3) を libtiff の並び (上位のバイトから) で書いたもの (tifffile で作った標高らしい値、NaN 1 つ)', async () => {
    // 規格の並びで読み、逆の並びに取り違えない。値は 0〜1 に収まらないので、実際の最小・最大で 0〜255 にする (NaN は 0)
    expect(await compare('float-pred3-libtiff-le.tif', 'float-pred3-libtiff.ref.bin', 37, 23)).toBeLessThanOrEqual(1);
    expect(await compare('float-pred3-libtiff-be.tif', 'float-pred3-libtiff.ref.bin', 37, 23)).toBeLessThanOrEqual(1);
  });
  test('lab: a・b を符号つきに直した CIELab と、ICCLab に付け替えたもの', async () => {
    expect(await compare('lab-signed.tif', 'lab.ref.bin', 37, 23)).toBeLessThanOrEqual(2);
    expect(await compare('lab-icc.tif', 'lab.ref.bin', 37, 23)).toBeLessThanOrEqual(2);
    const info = (await TiffDecoder.decode(load('lab-icc.tif'), 0)).info;
    expect(info.photometric).toBe('ICCLab');
  });
});

// ---- 小さな TIFF を組み立てる (リトルエンディアン、無圧縮、1 本のストリップ) -----------------------------------
function mkTiff(w: number, h: number, data: Uint8Array, extra: Record<number, [number, number[]]> = {}) {
  const tags: Record<number, [number, number[]]> = {
    256: [3, [w]], 257: [3, [h]], 258: [3, [8]], 259: [3, [1]], 262: [3, [1]], 273: [4, [0]], 277: [3, [1]], 278: [3, [h]], 279: [4, [data.length]], ...extra,
  };
  const ids = Object.keys(tags).map(Number).sort((a, b) => a - b);
  const SZ: Record<number, number> = { 3: 2, 4: 4, 11: 4 };
  const ifd = 8, extAt = ifd + 2 + ids.length * 12 + 4;
  let ext = extAt;
  const extLen = ids.reduce((s, id) => s + (tags[id][1].length * SZ[tags[id][0]] > 4 ? tags[id][1].length * SZ[tags[id][0]] : 0), 0);
  const dataAt = extAt + extLen;
  const u8 = new Uint8Array(dataAt + data.length), dv = new DataView(u8.buffer);
  u8.set([0x49, 0x49, 42, 0]); dv.setUint32(4, ifd, true); dv.setUint16(ifd, ids.length, true);
  ids.forEach((id, i) => {
    const [type, vals0] = tags[id];
    const vals = id === 273 ? [dataAt] : vals0;
    const e = ifd + 2 + i * 12, size = SZ[type] * vals.length;
    dv.setUint16(e, id, true); dv.setUint16(e + 2, type, true); dv.setUint32(e + 4, vals.length, true);
    let p = e + 8;
    if (size > 4) { dv.setUint32(e + 8, ext, true); p = ext; ext += size; }
    vals.forEach((v, k) => { if (type === 3) dv.setUint16(p + k * 2, v, true); else if (type === 4) dv.setUint32(p + k * 4, v, true); else dv.setFloat32(p + k * 4, v, true); });
  });
  u8.set(data, dataAt);
  return u8.buffer as ArrayBuffer;
}

describe.skipIf(!HAVE_FX)('向き (Orientation 274) の 8 通り', () => {
  // 3×2 の灰色。画素 (x, y) の値は 10 + y * 3 + x
  const W = 3, H = 2, px = new Uint8Array([10, 11, 12, 13, 14, 15]);
  // 規格の向きで、保存された (c, r) が表示のどこに来るか
  const place: Record<number, (c: number, r: number) => [number, number]> = {
    1: (c, r) => [c, r], 2: (c, r) => [W - 1 - c, r], 3: (c, r) => [W - 1 - c, H - 1 - r], 4: (c, r) => [c, H - 1 - r],
    5: (c, r) => [r, c], 6: (c, r) => [H - 1 - r, c], 7: (c, r) => [H - 1 - r, W - 1 - c], 8: (c, r) => [r, W - 1 - c],
  };
  for (let o = 1; o <= 8; o++) {
    test('Orientation ' + o, async () => {
      const r = await TiffDecoder.decode(mkTiff(W, H, px, { 274: [3, [o]] }), 0);
      const OW = o >= 5 ? H : W, OH = o >= 5 ? W : H;
      expect([r.width, r.height]).toEqual([OW, OH]);
      for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
        const [X, Y] = place[o](x, y);
        expect(r.rgba[(Y * OW + X) * 4]).toBe(10 + y * 3 + x);
      }
      // PDFium の経路 (包む関数) も同じ向き・寸法になる (0.766 から画面でも向きを付ける)
      const w = wrapTiffPage(mkTiff(W, H, px, { 274: [3, [o]] }), 0, { orient: true });
      expect(w && [w.width, w.height]).toEqual([OW, OH]);
    });
  }
});

describe.skipIf(!HAVE_FX)('対応できない組み合わせは、黒く出さずに理由つきで断る', () => {
  const cases: Array<[string, Record<number, [number, number[]]>, RegExp, number?]> = [
    // 【変更 0.975】12 ビット・16 ビットの浮動小数点・SampleFormat 4・面順次の YCbCr・16 ビットの CIELab は読むようにしたので、まだ読めない組み合わせに替えた
    ['33 ビット', { 258: [3, [33]] }, /ビット深度/],
    ['8 ビットの浮動小数点', { 258: [3, [8]], 339: [3, [3]] }, /浮動小数点/],
    ['整数の浮動小数点の差分 (Predictor 3)', { 317: [3, [3]] }, /Predictor 3/],
    ['未知の差分の方式', { 317: [3, [5]] }, /Predictor 5/],
    ['未知のサンプルの形式', { 339: [3, [5]] }, /SampleFormat 5/],
    ['差分を使った YCbCr', { 262: [3, [6]], 277: [3, [3]], 258: [3, [8, 8, 8]], 317: [3, [2]] }, /YCbCr/, 3],
    ['32 ビットの CIELab', { 262: [3, [8]], 277: [3, [3]], 258: [3, [32, 32, 32]] }, /CIELab/, 12],
    ['32 ビットのパレット', { 262: [3, [3]], 258: [3, [32]] }, /32 ビット/, 4],
  ];
  for (const [name, extra, re, bpp] of cases) {
    test(name, async () => {
      const data = new Uint8Array(4 * 4 * (bpp || 2));
      await expect(TiffDecoder.decode(mkTiff(4, 4, data, extra), 0)).rejects.toThrow(re);
    });
  }
  test('32 ビットの整数は真っ黒にならない (型の範囲で 0〜255)', async () => {
    const data = new Uint8Array(4 * 4);
    new DataView(data.buffer).setUint32(0, 0xffffffff, true);
    const r = await TiffDecoder.decode(mkTiff(2, 2, data, { 258: [3, [32]] }), 0);
    expect(r.rgba[0]).toBe(255);
    expect(r.rgba[4]).toBe(0);
  });
  test('浮動小数点で範囲の指定が無く、0〜1 を超える値 (標高など) は、実際の最小・最大で 0〜255 にする', async () => {
    const data = new Uint8Array(4 * 4), dv = new DataView(data.buffer);
    [100, 150, 200, NaN].forEach((v, i) => dv.setFloat32(i * 4, v, true));
    const r = await TiffDecoder.decode(mkTiff(2, 2, data, { 258: [3, [32]], 339: [3, [3]] }), 0);
    expect([r.rgba[0], r.rgba[4], r.rgba[8], r.rgba[12]]).toEqual([0, 128, 255, 0]);   // NaN は 0
  });
  test('SMinSampleValue・SMaxSampleValue (浮動小数点の値) があれば、その範囲を使う', async () => {
    const data = new Uint8Array(4 * 4), dv = new DataView(data.buffer);
    [0, 5, 10, 20].forEach((v, i) => dv.setFloat32(i * 4, v, true));
    const r = await TiffDecoder.decode(mkTiff(2, 2, data, { 258: [3, [32]], 339: [3, [3]], 340: [11, [0]], 341: [11, [10]] }), 0);
    expect([r.rgba[0], r.rgba[4], r.rgba[8], r.rgba[12]]).toEqual([0, 128, 255, 255]);
  });
});
