// @vitest-environment happy-dom
// 【追加 0.3651】59 回目のコード全体レビュー (誤り・安定 1/10: 壊れたファイルの知らせ) で直した所の試験
import { afterEach, describe, expect, test, vi } from 'vitest';
import zlib from 'node:zlib';
import { FormatError, UserError, errorKind } from '../../src/common/errors';
import { TiffDecoder } from '../../src/tiff/tiff-decoder';
import { zipBrokenError } from '../../src/app/formats/office/office-view';

afterEach(() => vi.unstubAllGlobals());

/** 4×2 画素・8 ビットの灰色で、1 つだけのストリップを comp の圧縮で持つ TIFF */
function gray(comp: number, data: Uint8Array) {
  const entries: [number, number, number, number][] = [[256, 4, 1, 4], [257, 4, 1, 2], [258, 3, 1, 8], [259, 3, 1, comp], [262, 3, 1, 1], [273, 4, 1, 8], [277, 3, 1, 1], [278, 4, 1, 2], [279, 4, 1, data.length]];
  const ifd = 8 + data.length + (data.length & 1);
  const u8 = new Uint8Array(ifd + 2 + entries.length * 12 + 4), dv = new DataView(u8.buffer);
  u8[0] = 0x49; u8[1] = 0x49; dv.setUint16(2, 42, true); dv.setUint32(4, ifd, true);
  u8.set(data, 8);
  dv.setUint16(ifd, entries.length, true);
  entries.forEach(([tag, type, count, value], i) => {
    const e = ifd + 2 + i * 12;
    dv.setUint16(e, tag, true); dv.setUint16(e + 2, type, true); dv.setUint32(e + 4, count, true);
    if (type === 3) dv.setUint16(e + 8, value, true); else dv.setUint32(e + 8, value, true);
  });
  return u8.buffer as ArrayBuffer;
}
// SOI + SOF0 (高さ 2・幅 4、1 成分) + EOI。寸法は TIFF と合うので、解くのはブラウザー (createImageBitmap) に任される
const jpeg = new Uint8Array([0xFF, 0xD8, 0xFF, 0xC0, 0x00, 0x0B, 8, 0x00, 0x02, 0x00, 0x04, 1, 1, 0x11, 0, 0xFF, 0xD9]);
const decodeErr = (ab: ArrayBuffer) => TiffDecoder.decode(ab, 0).then(() => null, (e: Error) => e);

describe('JPEG 圧縮の TIFF でブラウザーが JPEG を解けない', () => {
  test('DOMException (InvalidStateError・EncodingError) は壊れとして伝える', async () => {
    for (const name of ['InvalidStateError', 'EncodingError']) {
      vi.stubGlobal('createImageBitmap', async () => { throw new DOMException('The source image could not be decoded.', name); });
      const e = await decodeErr(gray(7, jpeg));
      expect(e).toBeInstanceOf(FormatError);
      expect(errorKind(e)).toBe('format');
      expect(e!.message).toBe('JPEG 圧縮の画素を展開できませんでした。');
    }
  });
  test('ほかの失敗 (メモリーなど) はそのまま', async () => {
    vi.stubGlobal('createImageBitmap', async () => { throw new RangeError('Array buffer allocation failed'); });
    const e = await decodeErr(gray(7, jpeg));
    expect(e).toBeInstanceOf(RangeError);
  });
});

/** 中身 1 つの ZIP (Deflate)。crc を渡すとその値を書く */
function zip1(name: string, data: Uint8Array, crc?: number) {
  const body = new Uint8Array(zlib.deflateRawSync(data));
  const c = crc ?? (zlib as any).crc32(data);
  const nm = new TextEncoder().encode(name);
  const lh = new Uint8Array(30 + nm.length), ldv = new DataView(lh.buffer);
  ldv.setUint32(0, 0x04034b50, true); ldv.setUint16(4, 20, true); ldv.setUint16(8, 8, true); ldv.setUint32(14, c >>> 0, true);
  ldv.setUint32(18, body.length, true); ldv.setUint32(22, data.length, true); ldv.setUint16(26, nm.length, true); lh.set(nm, 30);
  const ch = new Uint8Array(46 + nm.length), cdv = new DataView(ch.buffer);
  cdv.setUint32(0, 0x02014b50, true); cdv.setUint16(4, 20, true); cdv.setUint16(6, 20, true); cdv.setUint16(10, 8, true); cdv.setUint32(16, c >>> 0, true);
  cdv.setUint32(20, body.length, true); cdv.setUint32(24, data.length, true); cdv.setUint16(28, nm.length, true); ch.set(nm, 46);
  const eo = new Uint8Array(22), edv = new DataView(eo.buffer);
  edv.setUint32(0, 0x06054b50, true); edv.setUint16(8, 1, true); edv.setUint16(10, 1, true); edv.setUint32(12, ch.length, true); edv.setUint32(16, lh.length + body.length, true);
  const out = new Uint8Array(lh.length + body.length + ch.length + eo.length);
  out.set(lh, 0); out.set(body, lh.length); out.set(ch, lh.length + body.length); out.set(eo, lh.length + body.length + ch.length);
  return out.buffer as ArrayBuffer;
}

describe('表示用ライブラリが断った pptx の ZIP を確かめる (zipBrokenError)', () => {
  const data = new TextEncoder().encode('<p:sld/>'.repeat(50));
  test('CRC の合わない中身があれば、その FormatError', async () => {
    const e = await zipBrokenError(zip1('ppt/slides/slide1.xml', data, 0x12345678));
    expect(e).toBeInstanceOf(FormatError);
    expect(e!.message).toContain('ppt/slides/slide1.xml');
  });
  test('壊れていなければ null (ライブラリの文のまま「不具合」と伝える)', async () => {
    expect(await zipBrokenError(zip1('ppt/slides/slide1.xml', data))).toBeNull();
  });
  test('ZIP として読めないもの (利用者向けの失敗) は null', async () => {
    const e = await zipBrokenError(new Uint8Array(10).buffer as ArrayBuffer);
    expect(e === null || errorKind(e) === 'format').toBe(true);
    expect(e instanceof UserError).toBe(false);
  });
});
