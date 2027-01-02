// 【追加 0.736】JPEG XL・JPEG XR の自前の表示 (src/app/formats/image/jxl-jxr.ts) の試験。
//   ・中身の先頭での見分け (TIFF・PNG を取り違えない)。先頭の欄から読む幅と高さ。
//   ・見本 (tests/fixtures/jxl-jxr。tests/fixtures/jxl-jxr-make.py で作った) を同梱の部品で復号し、作った式の値と比べる。
//     JPEG XL は可逆・非可逆・透明・16 ビットの灰色 (箱の形)・乗算済みの透明・特色・HDR。JPEG XR は 8 ビット・RGBA・灰色 8/16 ビット・16 ビット RGB・
//     CMYK 8/16 ビット・半精度・単精度・白黒。
//   ・壊れたファイル・偽装したファイル・大きさを偽ったファイルは、理由つきのエラーで止まり、その後も復号できる。
// jxrlib の接続部は Node だと data: URL から require を作ろうとして止まるので、試験の間だけ process.type を
// 'renderer' にして Node の分岐を通さない (画面の中では通らない分岐。部品は書き換えない)。
import fs from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { decodeJxlJxr, jxlSize, jxrHead, jxrToRgba, readJxHead, sniffJxlJxr } from '../../src/app/formats/image/jxl-jxr';
import type { JxImage } from '../../src/common/jxl-core';   // 【変更 0.2161】型は jxl-core に移した
import { FormatError, UserError } from '../../src/common/errors';

const dir = path.join(__dirname, '..', 'fixtures', 'jxl-jxr');
const bytes = (name: string) => new Uint8Array(fs.readFileSync(path.join(dir, name)));
const blob = (u8: Uint8Array) => new Blob([u8.slice().buffer as ArrayBuffer]);
const W = 37, H = 29;
// jxl-jxr-make.py と同じ式
const rgbAt = (x: number, y: number) => [x * 7, y * 9, x < 8 && y < 8 ? 255 : 64];
const alphaAt = (x: number) => (x >= 19 ? 96 : 255);

let procType: unknown;
beforeAll(() => { procType = (process as any).type; (process as any).type = 'renderer'; });
afterAll(() => { (process as any).type = procType; });

/** 全画素の色の差の最大 (期待の関数と比べる) */
function maxDiff(img: JxImage, want: (x: number, y: number) => number[]) {
  let d = 0;
  for (let y = 0; y < img.height; y++) for (let x = 0; x < img.width; x++) {
    const o = (y * img.width + x) * 4, w = want(x, y);
    for (let k = 0; k < 3; k++) d = Math.max(d, Math.abs(img.rgba[o + k] - w[k]));
  }
  return d;
}
const alphaOk = (img: JxImage) => {
  for (let y = 0; y < img.height; y++) for (let x = 0; x < img.width; x++) if (img.rgba[(y * img.width + x) * 4 + 3] !== alphaAt(x)) return false;
  return true;
};
// 【変更 0.910】見本 (tests/fixtures/jxl-jxr・tiff-pdf) はリポジトリに入れない。手元で作ってあるときだけ試す (無ければ飛ばす)。
const HAVE_FX = fs.existsSync(path.join(__dirname, '..', 'fixtures', 'jxl-jxr')) && fs.existsSync(path.join(__dirname, '..', 'fixtures', 'tiff-pdf'));

describe.skipIf(!HAVE_FX)('見分け', () => {
  test('JPEG XL (コードストリーム・箱)・JPEG XR は中身で見分け、TIFF・PNG・JPEG は取り違えない', () => {
    expect(sniffJxlJxr(bytes('lossless.jxl'))).toBe('jxl');
    expect(sniffJxlJxr(bytes('gray16.jxl'))).toBe('jxl');          // 箱の形 (00 00 00 0C 4A 58 4C 20 …)
    expect(sniffJxlJxr(bytes('rgb8.jxr'))).toBe('jxr');
    expect(sniffJxlJxr(new Uint8Array([0x49, 0x49, 0xBC, 0x00, 8, 0, 0, 0]))).toBe('jxr');
    expect(sniffJxlJxr(new Uint8Array([0x49, 0x49, 0x2A, 0x00, 8, 0, 0, 0]))).toBeNull();   // TIFF (II)
    expect(sniffJxlJxr(new Uint8Array([0x4D, 0x4D, 0x00, 0x2A, 0, 0, 0, 8]))).toBeNull();   // TIFF (MM)
    expect(sniffJxlJxr(new Uint8Array([0x49, 0x49, 0x2B, 0x00, 8, 0, 0, 0]))).toBeNull();   // BigTIFF
    expect(sniffJxlJxr(new Uint8Array([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]))).toBeNull();
    expect(sniffJxlJxr(new Uint8Array([0xFF, 0xD8, 0xFF, 0xE0]))).toBeNull();
    expect(sniffJxlJxr(new Uint8Array([0xFF]))).toBeNull();
  });
  test('試験の TIFF の見本は、どれも JPEG XL・JPEG XR と見なさない', () => {
    const t = path.join(__dirname, '..', 'fixtures', 'tiff-pdf');
    const names = fs.readdirSync(t).filter(f => /\.tif$/.test(f));
    expect(names.length).toBeGreaterThan(5);
    for (const n of names) expect(sniffJxlJxr(new Uint8Array(fs.readFileSync(path.join(t, n)).subarray(0, 12)))).toBeNull();
  });
  test('先頭の欄から幅と高さを読む (8 の倍数でない大きさ・箱の形も)', async () => {
    for (const f of fs.readdirSync(dir)) {
      const h = await readJxHead(blob(bytes(f)));
      expect(h, f).not.toBeNull();
      expect([h && h.width, h && h.height], f).toEqual([W, H]);
    }
    expect(jxrHead(bytes('cmyk8.jxr')).format).toBe('32bppCMYK');
    expect(jxrHead(bytes('rgb-float.jxr')).format).toBe('96bppRGBFloat');
    // 小さい形 (8 の倍数): ビットは下位から 1 (小さい)・11100 (高さ 8 × 8)・100 (比 1:1) → 0x4F 0x00 で 64 × 64
    expect(jxlSize(new Uint8Array([0xFF, 0x0A, 0x4F, 0x00]))).toEqual({ width: 64, height: 64 });
    expect(() => jxlSize(new Uint8Array([0xFF, 0x0A]))).toThrow(FormatError);
  });
});

describe.skipIf(!HAVE_FX)('JPEG XL の復号', () => {
  // libjxl は浮動小数点を通して色を整える (skcms) ので、可逆でも 8 ビットに戻すときに 1 ずれることがある
  test('可逆はほぼ元の値のまま', async () => {
    const img = await decodeJxlJxr(blob(bytes('lossless.jxl')));
    expect([img.width, img.height, img.alpha, img.gray]).toEqual([W, H, false, false]);
    expect(maxDiff(img, rgbAt)).toBeLessThanOrEqual(1);
  });
  test('非可逆は近い値', async () => {
    const img = await decodeJxlJxr(blob(bytes('lossy.jxl')));
    expect(maxDiff(img, rgbAt)).toBeLessThan(40);   // 37 × 29 の急な傾きなので、大きい写真より差が出る
  });
  test('透明つき', async () => {
    const img = await decodeJxlJxr(blob(bytes('rgba.jxl')));
    expect(img.alpha).toBe(true);
    expect(alphaOk(img)).toBe(true);
    expect(maxDiff(img, rgbAt)).toBeLessThanOrEqual(1);
  });
  test('16 ビットの灰色 (箱の形) は 8 ビットの灰色の値になる', async () => {
    const img = await decodeJxlJxr(blob(bytes('gray16.jxl')));
    // 見本を作る imagecodecs の版で、16 ビットの灰色の色の印が違う (古い版は線形 = libjxl が sRGB に直して返す、新しい版は sRGB のまま)。どちらかに合えばよい
    const srgb = (v: number) => (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055);
    const diff = (curve: (v: number) => number) => maxDiff(img, (x, y) => { const v = Math.round(curve((x * 1800 + y * 3) / 65535) * 255); return [v, v, v]; });
    expect(Math.min(diff(srgb), diff(v => v))).toBeLessThanOrEqual(1);
  });
});

// 乗算済みの透明と特色。見本は式で作った 8 × 8 を libjxl で符号にしたもので、小さいのでここに書く (見本の置き場が無くても試す)
describe('JPEG XL の乗算済みの透明と特色', () => {
  const decode = (b64: string) => decodeJxlJxr(blob(new Uint8Array(Buffer.from(b64, 'base64'))));
  // 左半分は不透明、右半分は透明度 128。色は R = 200、G = y * 30、B = x * 30 を透明度で乗算して符号にした
  const PREMULTIPLIED = '/wpBwAAoAQgAEABYAksoNBYehZOCgpKiACPSEMMYhBg81Qu2IgYTEIMQY4yN8WKMF6MYo2Jw3AUECABYRwAg05dOJSGGFaaM83i+XP9YgPsDaP9Gw729f///2/9u87/b/O0239bt97uO/19x/n/l+a+V5//if/+L//0r/vcH9N/fekQ0rU1Q0zQzY02Dbqqg0Wi0yGAajUZNCTWRtDszlAJ4DQ==';
  // 白の上に赤の特色 (濃さ 0.5)。特色の面は左の 4 列が 255、次の 2 列が 128、残りが 0
  const SPOT = '/wpBwAgAAB4AAAAAABwJCAAQAHAASxiLFcIJY1wP/gIyANwfwPpfglJAAAAAAAAAAA==';
  test('乗算済みの透明は、乗算していない色で返す', async () => {
    const img = await decode(PREMULTIPLIED);
    expect(img.alpha).toBe(true);
    expect(maxDiff(img, (x, y) => [200, y * 30, x * 30])).toBeLessThanOrEqual(1);
    for (let i = 0; i < 64; i++) expect(img.rgba[i * 4 + 3]).toBe(i % 8 < 4 ? 255 : 128);
  });
  test('特色は色に重ねて描く', async () => {
    const img = await decode(SPOT);
    expect(maxDiff(img, x => { const v = x < 4 ? 128 : x < 6 ? 191 : 255; return [255, v, v]; })).toBeLessThanOrEqual(1);
  });
});

// HDR (PQ、4000 nit)。32 × 8 の階段を libjxl で符号にしたもの。SDR の明るさに収めて返す (収めないと 255 nit より明るい所がみな白になる)
describe('JPEG XL の HDR', () => {
  // 灰色の階段 (0〜255)
  const GRAY = '/woBhgCCogd6DQAAAAABCAIBAJQASyg31h+8V1AwAYpV6r8EIRy5rqwEQDhVQQABAboHAQSEvyLreg==';
  // BT.2100 の原色: R は 0 → 255、G は 255 → 0、B は 128
  const RGB = '/woBhgAC8uiBXgMAAABACAIBAHwBSxiTjoODKRHFBoRjA2IMTsYYI8IY0RiDBWOMvECAAAQxAgC4xCAggIAE9YEAAkLLpF99Uv1I9j7V73//fg/8/h4AoAMEuAVoigACyOIWCKLf7Q5bb4JQDo+6vcdmoAY=';
  const at = async (b64: string) => {
    const img = await decodeJxlJxr(blob(new Uint8Array(Buffer.from(b64, 'base64'))));
    expect([img.width, img.height]).toEqual([32, 8]);
    return [0, 8, 16, 24, 31].map(x => Array.from(img.rgba.subarray(x * 4, x * 4 + 3)));
  };
  const close = (got: number[][], want: number[][]) => got.forEach((p, i) => p.forEach((v, k) => expect(Math.abs(v - want[i][k]), `${i},${k}: ${v}`).toBeLessThanOrEqual(1)));
  test('灰色の階段が白くつぶれない', async () => {
    close(await at(GRAY), [0, 42, 169, 251, 255].map(v => [v, v, v]));
  });
  test('色つきは明るさを収めて sRGB に直す', async () => {
    close(await at(RGB), [[0, 255, 0], [0, 255, 62], [187, 144, 162], [255, 0, 128], [255, 0, 41]]);
  });
});

describe.skipIf(!HAVE_FX)('JPEG XR の復号 (画素の形式ごと)', () => {
  const cases: [string, number, boolean?][] = [
    ['rgb8.jxr', 0], ['rgb16.jxr', 1], ['cmyk8.jxr', 0], ['cmyk16.jxr', 1],
    ['rgb8-lossy.jxr', 40], ['rgb-half.jxr', 8], ['rgb-float.jxr', 8],
  ];
  for (const [name, tol] of cases) {
    test(name, async () => {
      const img = await decodeJxlJxr(blob(bytes(name)));
      expect([img.width, img.height, img.alpha]).toEqual([W, H, false]);
      expect(maxDiff(img, rgbAt)).toBeLessThanOrEqual(tol);
    });
  }
  test('RGBA の透明は別に持つ (不透明度 0 にならない)', async () => {
    const img = await decodeJxlJxr(blob(bytes('rgba8.jxr')));
    expect(img.alpha).toBe(true);
    expect(alphaOk(img)).toBe(true);
    expect(maxDiff(img, rgbAt)).toBe(0);
  });
  test('灰色 (8 ビット・16 ビット・単精度)', async () => {
    const g8 = await decodeJxlJxr(blob(bytes('gray8.jxr')));
    expect(g8.gray).toBe(true);
    expect(maxDiff(g8, (x, y) => [y * 9, y * 9, y * 9])).toBe(0);
    const g16 = await decodeJxlJxr(blob(bytes('gray16.jxr')));
    expect(maxDiff(g16, (x, y) => { const v = Math.round((x * 1800 + y * 3) / 65535 * 255); return [v, v, v]; })).toBeLessThanOrEqual(1);
    const gf = await decodeJxlJxr(blob(bytes('gray-float.jxr')));
    expect(maxDiff(gf, (x, y) => [y * 9, y * 9, y * 9])).toBeLessThanOrEqual(8);
  });
  test('白黒 (1 ビット) は右半分が白', async () => {
    const img = await decodeJxlJxr(blob(bytes('bw.jxr')));
    expect(img.gray).toBe(true);
    expect(maxDiff(img, x => (x >= 19 ? [255, 255, 255] : [0, 0, 0]))).toBe(0);
  });
  test('BGR の並び・事前乗算の透明・RGBE を直す (画素を組んで試す)', () => {
    // 32bppPBGRA: B G R A、R = 0.5 × A
    const px = new Uint8Array([10, 20, 64, 128]);
    const img = jxrToRgba(px, { width: 1, height: 1, stride: 4, bpp: 32, ch: 4, cf: 7, bd: 1, grBit: 0x10 | 0x20 | 0x40, bw: 0 });
    expect(Array.from(img.rgba)).toEqual([128, 40, 20, 128]);
    // 32bppRGBE: 仮数 128 × 2^(129 − 136) = 1.0 → 白
    const e = jxrToRgba(new Uint8Array([128, 128, 128, 129]), { width: 1, height: 1, stride: 4, bpp: 32, ch: 3, cf: 8, bd: 1, grBit: 0, bw: 0 });
    expect(Array.from(e.rgba)).toEqual([255, 255, 255, 255]);
    // YUV のままのものは理由つきで断る
    expect(() => jxrToRgba(new Uint8Array(4), { width: 1, height: 1, stride: 4, bpp: 12, ch: 3, cf: 1, bd: 1, grBit: 0, bw: 0 })).toThrow(UserError);
  });
});

describe.skipIf(!HAVE_FX)('壊れたもの・偽装したもの', () => {
  test('途中で切れた JPEG XR・JPEG XL は理由つきで止まり、その後も復号できる', async () => {
    const jxr = bytes('rgb8.jxr');
    // jxrlib は切れた所から先を空のまま返すことがある。止まらずに、理由つきのエラーか同じ大きさの絵になればよい
    const cut = await decodeJxlJxr(blob(jxr.subarray(0, 400))).catch(e => e);
    expect(cut instanceof FormatError || (cut.width === W && cut.height === H), String(cut)).toBe(true);
    const jxl = bytes('lossy.jxl');
    await expect(decodeJxlJxr(blob(jxl.subarray(0, 40)))).rejects.toThrow(/JPEG XL/);
    const ok = await decodeJxlJxr(blob(jxr));
    expect(maxDiff(ok, rgbAt)).toBe(0);
    const ok2 = await decodeJxlJxr(blob(bytes('lossless.jxl')));
    expect(maxDiff(ok2, rgbAt)).toBeLessThanOrEqual(1);
  });
  test('中身をでたらめに書き換えても、例外 (理由つき) で止まる', async () => {
    for (const name of ['rgb8.jxr', 'cmyk16.jxr', 'lossy.jxl', 'gray16.jxl']) {
      const src = bytes(name);
      for (let k = 0; k < 6; k++) {
        const u8 = src.slice();
        for (let i = 40 + k * 7; i < u8.length; i += 13 + k) u8[i] ^= 0x5A;
        try { await decodeJxlJxr(blob(u8)); } catch (e: any) { expect(e instanceof FormatError || e instanceof UserError, name + ' ' + e).toBe(true); }
      }
    }
    expect(maxDiff(await decodeJxlJxr(blob(bytes('rgb8.jxr'))), rgbAt)).toBe(0);
  });
  test('拡張子だけの偽装 (中身は PNG) は先頭の印で断る', async () => {
    const png = new Uint8Array([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 0, 0, 0, 13]);
    await expect(decodeJxlJxr(blob(png))).rejects.toThrow(/中身が JPEG XL でも JPEG XR でもありません/);
  });
  test('大きさを偽ったものは、部品に渡す前に断る', async () => {
    const u8 = bytes('rgb8.jxr');
    const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
    const ifd = dv.getUint32(4, true), n = dv.getUint16(ifd, true);
    for (let i = 0; i < n; i++) {
      const e = ifd + 2 + i * 12, tag = dv.getUint16(e, true), type = dv.getUint16(e + 2, true);
      if (tag === 0xBC80 || tag === 0xBC81) { if (type === 3) dv.setUint16(e + 8, 60000, true); else dv.setUint32(e + 8, 60000, true); }
    }
    await expect(decodeJxlJxr(blob(u8))).rejects.toThrow(UserError);
    // JPEG XL: 高さ 2^30 級の SizeHeader (U32 の選び 3 = 30 ビット)
    await expect(decodeJxlJxr(blob(new Uint8Array([0xFF, 0x0A, 0xFE, 0xFF, 0xFF, 0xFF, 0xFF, 0x00, 0, 0, 0, 0, 0, 0])))).rejects.toThrow(UserError);
  });
  test('縮小画像の上限だけを超えるものは「省略」の印 (TIFF_THUMB_SKIPPED)', async () => {
    const e = await decodeJxlJxr(blob(bytes('rgb8.jxr')), { maxPixels: 100 }).catch(x => x);
    expect(e.code).toBe('TIFF_THUMB_SKIPPED');
  });
});

// 【追加 0.800】JPEG XL の分割した箱 (jxlp) の中身を通し番号の順につないで大きさを読む (0.755 のレビューの P2)。
// 見本の lossless.jxl (箱の無いコードストリーム) を、署名・ftyp の後の jxlp に分けて試す。
describe.skipIf(!HAVE_FX)('JPEG XL の分割した箱 (jxlp)', () => {
  const raw = HAVE_FX ? bytes('lossless.jxl') : new Uint8Array(0);
  const be32 = (v: number) => new Uint8Array([(v >>> 24) & 255, (v >>> 16) & 255, (v >>> 8) & 255, v & 255]);
  const cat = (...a: Uint8Array[]) => { const o = new Uint8Array(a.reduce((n, b) => n + b.length, 0)); let p = 0; for (const b of a) { o.set(b, p); p += b.length; } return o; };
  const box = (type: string, payload: Uint8Array) => cat(be32(8 + payload.length), new TextEncoder().encode(type), payload);
  const jxlp = (index: number, last: boolean, payload: Uint8Array) => box('jxlp', cat(be32((last ? 0x80000000 : 0) + index), payload));
  const SIG = new Uint8Array([0, 0, 0, 0x0C, 0x4A, 0x58, 0x4C, 0x20, 0x0D, 0x0A, 0x87, 0x0A]);
  const FTYP = box('ftyp', new Uint8Array([0x6A, 0x78, 0x6C, 0x20, 0, 0, 0, 0, 0x6A, 0x78, 0x6C, 0x20]));
  const file = (...boxes: Uint8Array[]) => blob(cat(SIG, FTYP, ...boxes));
  const split2 = (k: number) => file(jxlp(0, false, raw.subarray(0, k)), jxlp(1, true, raw.subarray(k)));
  const size = async (b: Blob) => { const h = await readJxHead(b); return h && [h.width, h.height]; };

  test('1 つ目の箱が短くても (1・2・4・8・16 バイト)、つないで大きさを読む', async () => {
    for (const k of [1, 2, 4, 8, 16]) expect(await size(split2(k)), String(k)).toEqual([W, H]);
  });
  test('単独の jxlc と箱の無いコードストリームは今までどおり', async () => {
    expect(await size(file(box('jxlc', raw)))).toEqual([W, H]);
    expect(await size(blob(raw))).toEqual([W, H]);
  });
  test('1 バイトずつの箱を 3 つ以上つなぐ。最後の箱の印で止まる', async () => {
    const parts = [jxlp(0, false, raw.subarray(0, 1)), jxlp(1, false, raw.subarray(1, 2)), jxlp(2, false, raw.subarray(2, 3)), jxlp(3, true, raw.subarray(3))];
    expect(await size(file(...parts))).toEqual([W, H]);
  });
  test('間にメタデータの箱 (Exif・大きな xml) があっても飛ばす', async () => {
    const exif = box('Exif', new Uint8Array(70000).fill(0x45));
    expect(await size(file(jxlp(0, false, raw.subarray(0, 2)), exif, box('xml ', new TextEncoder().encode('<x/>')), jxlp(1, true, raw.subarray(2))))).toEqual([W, H]);
  });
  test('通し番号の抜け・重なり・逆順は理由つきで断る', async () => {
    await expect(readJxHead(file(jxlp(0, false, raw.subarray(0, 2)), jxlp(2, true, raw.subarray(2))))).rejects.toThrow(/通し番号が抜けています/);
    await expect(readJxHead(file(jxlp(0, false, raw.subarray(0, 2)), jxlp(0, true, raw.subarray(2))))).rejects.toThrow(/重なっているか逆順/);
    await expect(readJxHead(file(jxlp(1, false, raw.subarray(0, 2)), jxlp(0, true, raw.subarray(2))))).rejects.toThrow(/抜けています/);
  });
  test('最後の印の付いた箱で止め、その先は読まない。印の後ろの箱で番号を続けても断らない (読まないので)', async () => {
    // 1 つ目に最後の印: 1 バイトしか無いので、大きさの欄が途中で切れていると断る
    await expect(readJxHead(file(jxlp(0, true, raw.subarray(0, 1)), jxlp(1, true, raw.subarray(1))))).rejects.toThrow(FormatError);
    // 1 つ目に最後の印があり十分な長さなら、そこまでで読む
    expect(await size(file(jxlp(0, true, raw)))).toEqual([W, H]);
  });
  test('ファイルの終わりで箱が欠けても止まらない (理由つき)', async () => {
    const u8 = cat(SIG, FTYP, jxlp(0, false, raw.subarray(0, 1)), jxlp(1, true, raw.subarray(1)));
    await expect(readJxHead(blob(u8.subarray(0, SIG.length + FTYP.length + 13 + 6)))).rejects.toThrow(FormatError);
    // 2 つ目の箱の中身が途中で切れていても、大きさの欄まであれば読める
    expect(await size(blob(u8.subarray(0, u8.length - 40)))).toEqual([W, H]);
  });
  test('jxlp と jxlc が混ざったものは断る', async () => {
    await expect(readJxHead(file(jxlp(0, false, raw.subarray(0, 2)), box('jxlc', raw)))).rejects.toThrow(/混ざっています/);
  });
  test('分けた箱のまま、絵まで復号できる', async () => {
    for (const k of [1, 8]) {
      const u8 = new Uint8Array(await split2(k).arrayBuffer());
      const img = await decodeJxlJxr(blob(u8));
      expect([img.width, img.height]).toEqual([W, H]);
      expect(maxDiff(img, rgbAt)).toBeLessThanOrEqual(1);
    }
  });
  test('レビューの見本 2021-08_monad.jxl (あれば) を 2 つの jxlp に分けても 1024 × 1024', async () => {
    const p = path.join(__dirname, '..', '..', '..', '電子成果品sample', '2021-08_monad.jxl');
    if (!fs.existsSync(p)) return;
    const m = new Uint8Array(fs.readFileSync(p));
    for (const k of [1, 2, 4, 8, 16]) {
      const h = await readJxHead(file(jxlp(0, false, m.subarray(0, k)), jxlp(1, true, m.subarray(k))));
      expect(h && [h.width, h.height], String(k)).toEqual([1024, 1024]);
    }
  });
});
