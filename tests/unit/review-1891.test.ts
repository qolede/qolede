// @vitest-environment happy-dom
// 【追加 0.1891】34 回目のコード全体レビューとリファクタリング。R1 (PDF の印) は review-1891-pdf.test.ts、R2 (点群の拡大・縮小のボタン) は
// tests/regress/review-1891.mjs (Chrome)。ここは RF1 (写真の SHA-256 の予備を計算の芯に) と RF2 (文字コードの見分けを xmlHeadEncoding に)
import nodeCrypto from 'node:crypto';
import { describe, expect, test } from 'vitest';
import { PhotoAuth } from '../../src/app/delivery/photo-auth';
import { TextView } from '../../src/app/formats/text/text-view';
import { detectEncodingAndReadText } from '../../src/app/delivery/file-kinds';

const hexOf = (u8: Uint8Array) => nodeCrypto.createHash('sha256').update(u8).digest('hex');
const sjis = (s: string) => {   // Shift_JIS の字 (試験の文の分だけ)
  const map: Record<string, number[]> = { '工': [0x8d, 0x48], '事': [0x8e, 0x96], '名': [0x96, 0xbc] };
  return [...s].flatMap(c => map[c] || [c.charCodeAt(0)]);
};

describe('RF1 写真の SHA-256: crypto.subtle が使えないときは計算の芯で', () => {
  test('crypto.subtle があるときと無いときで同じ値 (長さを変えて)', async () => {
    const lens = [0, 1, 55, 56, 64, 65, 1000, 300001];
    const data = lens.map((n, k) => Uint8Array.from({ length: n }, (_, i) => (i * 31 + k) & 255));
    const withSubtle = await Promise.all(data.map(u => PhotoAuth.sha256(u)));
    const desc = Object.getOwnPropertyDescriptor(globalThis.crypto, 'subtle');
    Object.defineProperty(globalThis.crypto, 'subtle', { value: undefined, configurable: true });
    try {
      expect(globalThis.crypto.subtle).toBeUndefined();
      for (let i = 0; i < data.length; i++) {
        const v = await PhotoAuth.sha256(data[i]);
        expect(v).toBe(hexOf(data[i]));
        expect(v).toBe(withSubtle[i]);
      }
      expect(PhotoAuth.wasm).not.toBeNull();   // 部品は 1 つを使い回す
    } finally {
      if (desc) Object.defineProperty(globalThis.crypto, 'subtle', desc); else delete (globalThis.crypto as any).subtle;
    }
  });
  test('自前の JS の SHA-256 (sha256js) は無くなった', () => {
    expect((PhotoAuth as any).sha256js).toBeUndefined();
  });
});

describe('RF2 文字コードの見分け (TextView.detect・detectEncodingAndReadText) を xmlHeadEncoding に: 動きは同じ', () => {
  const ascii = (s: string) => new TextEncoder().encode(s);
  const cases: [string, Uint8Array, string][] = [
    ['UTF-8 の BOM', new Uint8Array([0xef, 0xbb, 0xbf, ...ascii('<a/>')]), 'utf-8'],
    ['UTF-16LE の BOM', new Uint8Array([0xff, 0xfe, 0x3c, 0, 0x61, 0, 0x2f, 0, 0x3e, 0]), 'utf-16le'],
    ['UTF-16BE の BOM', new Uint8Array([0xfe, 0xff, 0, 0x3c, 0, 0x61, 0, 0x2f, 0, 0x3e]), 'utf-16be'],
    ['宣言 Shift_JIS', new Uint8Array([...ascii('<?xml version="1.0" encoding="Shift_JIS"?><r>'), ...sjis('工事名'), ...ascii('</r>')]), 'shift_jis'],
    ['宣言 cp932 (Python が書く名前)', new Uint8Array([...ascii("<?xml version='1.0' encoding='cp932'?><r>"), ...sjis('工事名'), ...ascii('</r>')]), 'shift_jis'],
    ['宣言 EUC_JP (Java が書く名前)', new Uint8Array([...ascii('<?xml version="1.0" encoding="EUC_JP"?><r>'), 0xb9, 0xa9, ...ascii('</r>')]), 'euc-jp'],
    ['宣言 utf-16 だが 1 バイトの字 (.NET の StringWriter)', new Uint8Array([...ascii('<?xml version="1.0" encoding="utf-16"?><r>'), ...sjis('工事名'), ...ascii('</r>')]), 'shift_jis'],
    ['知らない名前の宣言は推し量る', new Uint8Array([...ascii('<?xml version="1.0" encoding="x-unknown"?><r>'), ...sjis('工事名'), ...ascii('</r>')]), 'shift_jis'],
    ['宣言の無い UTF-8', ascii('<r>工事名</r>'), 'utf-8'],
    ['宣言の外の encoding= (普通の属性) は見ない', new Uint8Array([...ascii('<r encoding="Shift_JIS">'), ...ascii('工事名'), ...ascii('</r>')]), 'utf-8'],
  ];
  for (const [name, u8, want] of cases) {
    test(name, async () => {
      expect(TextView.detect(u8)).toBe(want);
      const text = await detectEncodingAndReadText(new Blob([u8 as Uint8Array<ArrayBuffer>]));
      expect(text).toBe(new TextDecoder(want).decode(u8));
    });
  }
});
