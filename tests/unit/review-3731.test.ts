// 0.3731 (誤り・安定 9): 8 ビットでない JPEG は、ブラウザに試させずに予備の復号で描く
import { describe, it, expect, afterEach } from 'vitest';
import { JpegFallback, jpegKindOf, needsCheck } from '../../src/app/formats/image/jpeg-fallback';

/** SOF だけの小さな JPEG の頭 (SOF3 = 可逆、精度 bits、3 成分) */
const head = (sof: number, bits: number) => new Uint8Array([0xFF, 0xD8, 0xFF, 0xC0 + sof, 0, 17, bits, 0, 8, 0, 8, 3, 1, 0x11, 0, 2, 0x11, 0, 3, 0x11, 0, 0xFF, 0xD9]);
const g = globalThis as { createImageBitmap?: unknown };
const saved = g.createImageBitmap;
afterEach(() => { g.createImageBitmap = saved; });

describe('JpegFallback.browserCan', () => {
  it('2〜7 ビットの可逆 JPEG はブラウザが「読めた」と返しても使わない (値を広げずに描くので黒くなる)', async () => {
    let calls = 0;
    g.createImageBitmap = async () => { calls++; return { width: 8, height: 8, close() {} }; };
    for (const bits of [2, 4, 7, 12, 16]) {
      const k = jpegKindOf(head(3, bits));
      expect(k && k.lossless && k.precision).toBe(bits);
      expect(needsCheck(k)).toBe(true);
      expect(await JpegFallback.browserCan(new Blob([head(3, bits)]), k)).toBe(false);
    }
    expect(calls).toBe(0);
  });
  it('8 ビットの算術符号・可逆はこれまでどおりブラウザで試す (読めればブラウザに任せる)', async () => {
    let calls = 0;
    g.createImageBitmap = async () => { calls++; return { width: 8, height: 8, close() {} }; };
    for (const sof of [3, 9, 10]) {
      const k = jpegKindOf(head(sof, 8));
      expect(await JpegFallback.browserCan(new Blob([head(sof, 8)]), k)).toBe(true);
    }
    expect(calls).toBe(3);
  });
});
