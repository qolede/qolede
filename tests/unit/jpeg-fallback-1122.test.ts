// 【追加 0.1122】ブラウザで描けない JPEG の予備: 作りの見分けと、画素の並べ替え。
// 算術符号の見本は libjpeg-turbo の試験の画像 (testimgari.jpg・testorig.jpg) を、試験のときに取ってくる (リポジトリに入れない)。
// 取れないとき (ネットに繋がらない PC) は、その試験を飛ばす。PNG にする所 (OffscreenCanvas) は画面で確かめる。
// 【変更 0.1503】復号は TypeScript (jpeg-decode.ts) になった。libjpeg-turbo と同じ画素になることは jpeg-decode-1503.test.ts で見る。
import { describe, expect, test } from 'vitest';
import { decodeJpeg } from '../../src/app/formats/image/jpeg-decode';   // 【変更 0.1503】WASM の部品の代わり
import { jpegKindOf, jpegKindLabel, needsCheck, jpegToRgba } from '../../src/app/formats/image/jpeg-fallback';

const seg = (m: number, body: number[]) => [0xFF, m, (body.length + 2) >> 8, (body.length + 2) & 0xff, ...body];
const sof = (m: number, prec: number) => seg(m, [prec, 0, 30, 0, 40, 3, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1]);
const jpg = (...parts: number[][]) => new Uint8Array([0xFF, 0xD8, ...parts.flat()]);

describe('作りの見分け', () => {
  test('ふつうの JPEG は試さない、算術符号・可逆・12 ビットは試す', () => {
    const base = jpegKindOf(jpg(seg(0xE0, [74, 70, 73, 70, 0]), sof(0xC0, 8)))!;
    expect([base.sof, base.precision, base.width, base.height, base.components, needsCheck(base)]).toEqual([0, 8, 40, 30, 3, false]);
    expect(needsCheck(jpegKindOf(jpg(sof(0xC2, 8))))).toBe(false);   // プログレッシブ
    const ari = jpegKindOf(jpg(sof(0xC9, 8)))!;
    expect([ari.arithmetic, needsCheck(ari), jpegKindLabel(ari)]).toEqual([true, true, '算術符号']);
    const ll = jpegKindOf(jpg(sof(0xC3, 8)))!;
    expect([ll.lossless, needsCheck(ll), jpegKindLabel(ll)]).toEqual([true, true, '可逆']);
    const p12 = jpegKindOf(jpg(sof(0xC1, 12)))!;
    expect([needsCheck(p12), jpegKindLabel(p12)]).toEqual([true, '12 ビット']);
    // DHT (C4)・DAC (CC) は SOF と取り違えない
    expect(jpegKindOf(jpg(seg(0xC4, [0]), seg(0xCC, [0, 0]), sof(0xCA, 8)))!.sof).toBe(10);
  });
  test('EXIF の向きを読む', () => {
    // II*\0 の TIFF で 0x0112 = 6
    const tiff = [0x49, 0x49, 0x2A, 0, 8, 0, 0, 0, 1, 0, 0x12, 0x01, 3, 0, 1, 0, 0, 0, 6, 0, 0, 0, 0, 0, 0, 0];
    expect(jpegKindOf(jpg(seg(0xE1, [0x45, 0x78, 0x69, 0x66, 0, 0, ...tiff]), sof(0xC9, 8)))!.orientation).toBe(6);
  });
  test('JPEG でないもの・壊れたものは null', () => {
    expect(jpegKindOf(new Uint8Array([0x89, 0x50, 0x4E, 0x47]))).toBeNull();
    expect(jpegKindOf(new Uint8Array([0xFF, 0xD8, 0x00, 0x00, 0, 0]))).toBeNull();
    expect(jpegKindOf(jpg([0xFF, 0xE0, 0, 0]))).toBeNull();
  });
});

describe('画素の並べ替え', () => {
  test('灰色・RGB・反転 CMYK を RGBA に', () => {
    expect([...jpegToRgba(new Uint8Array([10, 20]), 2, 1, 1)]).toEqual([10, 10, 10, 255, 20, 20, 20, 255]);
    expect([...jpegToRgba(new Uint8Array([1, 2, 3]), 1, 1, 3)]).toEqual([1, 2, 3, 255]);
    expect([...jpegToRgba(new Uint8Array([255, 0, 255, 255]), 1, 1, 4)]).toEqual([255, 0, 255, 255]);
    expect([...jpegToRgba(new Uint8Array([255, 255, 255, 0]), 1, 1, 4)]).toEqual([0, 0, 0, 255]);
  });
});

const BASE = 'https://raw.githubusercontent.com/libjpeg-turbo/libjpeg-turbo/3.1.x/testimages/';
async function get(name: string): Promise<Uint8Array | null> {
  try { const r = await fetch(BASE + name, { signal: AbortSignal.timeout(8000) }); return r.ok ? new Uint8Array(await r.arrayBuffer()) : null; } catch { return null; }
}
describe('予備の復号 (【変更 0.1503】libjpeg-turbo を TypeScript に移したもの) で算術符号の JPEG を読む', async () => {
  const ari = await get('testimgari.jpg'), orig = await get('testorig.jpg');
  test.skipIf(!ari || !orig)('算術符号の画像と、同じ絵のふつうの画像がほぼ同じ画素になる', async () => {
    const dec = (b: Uint8Array) => {
      const img = decodeJpeg(b);
      return { fi: { width: img.width, height: img.height, componentCount: img.components }, px: img.data };
    };
    expect(jpegKindOf(ari!)!.arithmetic).toBe(true);
    const a = dec(ari!), o = dec(orig!);
    expect([a.fi.width, a.fi.height, a.fi.componentCount]).toEqual([227, 149, 3]);
    let diff = 0; for (let i = 0; i < a.px.length; i++) diff += Math.abs(a.px[i] - o.px[i]);
    expect(diff / a.px.length).toBeLessThan(2);
  });
});
