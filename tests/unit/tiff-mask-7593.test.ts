// @vitest-environment node
// 【追加 0.7593】透明のマスク (GDAL の内部マスク。NewSubfileType 4・5、PhotometricInterpretation 4) を、自前の復号では RGBA の透明度に、
// PDF に包むときはブロックごとの /SMask にする所の試験。見本はここで組み立てる (リポジトリに見本の TIFF は入れない)。
// (画素は Chrome で GDAL 3.12 が書いたタイルの JPEG とマスクを読み、GDAL の dataset_mask と透明度が全部同じだった。reports の md)
import { describe, expect, test } from 'vitest';
import { listPages, maskFor, TiffDecoder } from '../../src/tiff/tiff-decoder';
import { wrapTiffPage } from '../../src/tiff/tiff-pdf';

type Tag = [number, number, number[]];
const TSIZE: Record<number, number> = { 1: 1, 3: 2, 4: 4, 7: 1 };
function valBytes(type: number, vals: number[]) {
  const out: number[] = [];
  for (const v of vals) for (let i = 0; i < TSIZE[type]; i++) out.push(Math.floor(v / 2 ** (8 * i)) & 255);
  return out;
}
/** 小さな TIFF (リトルエンディアン)。ifds は IFD の鎖の順。tile が真ならデータの位置を 324・325 に書く */
function makeTiff(ifds: { tags: Tag[]; data: Uint8Array[]; tile?: boolean }[]) {
  const chunks: number[] = [0x49, 0x49, 42, 0, 0, 0, 0, 0];
  const u32 = (v: number) => [v & 255, (v >> 8) & 255, (v >> 16) & 255, (v >>> 24) & 255];
  const setU32 = (at: number, v: number) => { u32(v).forEach((b, i) => { chunks[at + i] = b; }); };
  let prevNext = 4;
  const ifdAt: number[] = [];
  for (const ifd of ifds) {
    const offs: number[] = [];
    for (const d of ifd.data) { offs.push(chunks.length); d.forEach(b => chunks.push(b)); if (chunks.length & 1) chunks.push(0); }
    const [oTag, cTag] = ifd.tile ? [324, 325] : [273, 279];
    const tags: Tag[] = ifd.tags.filter(t => t[0] !== oTag && t[0] !== cTag);
    tags.push([oTag, 4, offs], [cTag, 4, ifd.data.map(d => d.length)]);
    tags.sort((a, b) => a[0] - b[0]);
    const where: number[] = [];
    for (const [, type, vals] of tags) {
      const bytes = valBytes(type, vals);
      if (bytes.length > 4) { where.push(chunks.length); bytes.forEach(b => chunks.push(b)); if (chunks.length & 1) chunks.push(0); } else where.push(-1);
    }
    const at = chunks.length;
    ifdAt.push(at);
    setU32(prevNext, at);
    chunks.push(tags.length & 255, tags.length >> 8);
    tags.forEach(([code, type, vals], i) => {
      chunks.push(code & 255, code >> 8, type, 0, ...u32(vals.length));
      const bytes = valBytes(type, vals);
      if (where[i] >= 0) chunks.push(...u32(where[i])); else chunks.push(...bytes.concat([0, 0, 0, 0]).slice(0, 4));
    });
    prevNext = chunks.length;
    chunks.push(0, 0, 0, 0);
  }
  return { buf: Uint8Array.from(chunks).buffer, ifdAt };
}
const gray = (w: number, h: number, extra: Tag[] = [], v = 100): { tags: Tag[]; data: Uint8Array[] } => ({
  tags: [[256, 4, [w]], [257, 4, [h]], [258, 3, [8]], [259, 3, [1]], [262, 3, [1]], [277, 3, [1]], [278, 4, [h]], ...extra],
  data: [new Uint8Array(w * h).fill(v)],
});

// 1 ビットのマスク (MSB から。1 = 見える所)。w×h で、左半分を見せる
function halfMask(w: number, h: number, extra: Tag[] = [], sub = 4): { tags: Tag[]; data: Uint8Array[] } {
  const rb = Math.ceil(w / 8), d = new Uint8Array(rb * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w / 2; x++) d[y * rb + (x >> 3)] |= 0x80 >> (x & 7);
  return { tags: [[254, 4, [sub]], [256, 4, [w]], [257, 4, [h]], [258, 3, [1]], [259, 3, [1]], [262, 3, [4]], [277, 3, [1]], [278, 4, [h]], ...extra], data: [d] };
}
const latin = (u: Uint8Array) => { let s = ''; for (const b of u) s += String.fromCharCode(b); return s; };

describe('透明のマスク (GDAL の内部マスク)', () => {
  test('ページの後ろのマスク (NewSubfileType 4) を読み、見えない所を透明にする', async () => {
    const { buf } = makeTiff([gray(16, 4, [], 90), halfMask(16, 4)]);
    expect(maskFor(listPages(buf)[0], listPages(buf)[0])).not.toBeNull();
    const r = await TiffDecoder.decode(buf, 0);
    expect(Array.from(r.rgba.subarray(0, 4))).toEqual([90, 90, 90, 255]);
    expect(Array.from(r.rgba.subarray(15 * 4, 16 * 4))).toEqual([90, 90, 90, 0]);
  });
  test('縮小版を読むときは、同じ大きさの縮小版のマスク (NewSubfileType 5) を使う', async () => {
    const { buf } = makeTiff([gray(64, 32, [], 50), gray(16, 8, [[254, 4, [1]]], 70), halfMask(64, 32), halfMask(16, 8, [], 5)]);
    const r = await TiffDecoder.decode(buf, 0, { fitPx: 16 });
    expect([r.width, r.rgba[3], r.rgba[15 * 4 + 3]]).toEqual([16, 255, 0]);
  });
  test('大きさの合うマスクが無ければ今までどおり (不透明)', async () => {
    const { buf } = makeTiff([gray(16, 4, [], 90), halfMask(8, 4)]);
    const r = await TiffDecoder.decode(buf, 0);
    expect(r.rgba[15 * 4 + 3]).toBe(255);
  });
  test('PDF に包むとき、区切りが同じマスクはブロックごとの /SMask になる', () => {
    const { buf } = makeTiff([gray(16, 4, [], 90), halfMask(16, 4)]);
    const w = wrapTiffPage(buf, 0)!;
    expect(w.mask).toBe(true);
    const t = latin(w.pdf);
    expect(t).toContain('/SMask 6 0 R');
    expect(t).toMatch(/6 0 obj\n<< \/Type \/XObject \/Subtype \/Image \/Width 16 \/Height 4 \/ColorSpace \/DeviceGray \/BitsPerComponent 1 \/Length 8 >>/);
  });
  test('区切りが違うマスクは /SMask にしない (絵は今までどおり包む)', () => {
    const img = gray(16, 4, [], 90);
    img.tags = img.tags.map(t => t[0] === 278 ? [278, 4, [2]] as Tag : t);   // 画像は 2 行ずつのストリップ、マスクは 4 行の 1 本
    img.data = [img.data[0].subarray(0, 32), img.data[0].subarray(32)];
    const { buf } = makeTiff([img, halfMask(16, 4)]);
    const w = wrapTiffPage(buf, 0)!;
    expect(w.mask).toBe(false);
    expect(latin(w.pdf)).not.toContain('/SMask');
  });
});
