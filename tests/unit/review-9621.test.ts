// 【追加 0.9621】誤り・安定のレビュー 17 巡目の 4 回目。半角カナだけの短い Shift_JIS・末尾の 1 字だけが ASCII の外の Shift_JIS の文字コードの見誤り
import { describe, expect, test } from 'vitest';
import { detectTextEncoding } from '../../src/common/text-encoding';

// Shift_JIS の半角カナは 0xA1〜0xDF の 1 バイト
const kana = (s: string) => new Uint8Array(Array.from(s, ch => { const c = ch.charCodeAt(0); return c >= 0xFF61 && c <= 0xFF9F ? c - 0xFF61 + 0xA1 : c; }));
const dec = (u8: Uint8Array) => new TextDecoder(detectTextEncoding(u8).enc).decode(u8);

describe('0.9621 半角カナの Shift_JIS', () => {
  test('偶数個の半角カナだけの短い文を EUC-JP と見ない', () => {
    for (const s of ['ｺｳｼﾞ', 'ｽﾕ', 'ﾛﾙ', 'ｿﾚﾎﾄ', 'ｻﾝｹﾑ', 'ｺｳｼﾞ,ｼｬｼﾝ', 'jﾜｿjﾂｶｱｦﾔｰ']) expect(dec(kana(s))).toBe(s);
  });
  test('末尾の 1 字だけが ASCII の外でも、ASCII だけの UTF-8 と見ない', () => {
    for (const s of ['jjﾁ', 'ﾍ', 'abc def ﾃ']) expect(dec(kana(s))).toBe(s);
  });
  test('かなを含む EUC-JP は今までどおり EUC-JP、UTF-8 は UTF-8', () => {
    const euc = new Uint8Array([0xA4, 0xB3, 0xA4, 0xF3, 0xA4, 0xCB, 0xA4, 0xC1, 0xA4, 0xCF]);   // こんにちは
    expect(detectTextEncoding(euc).enc).toBe('euc-jp');
    expect(detectTextEncoding(new TextEncoder().encode('工事写真 ﾃｽﾄ')).enc).toBe('utf-8');
    // 切れた UTF-8 (末尾の字が欠けた先頭) は、前に ASCII の外の字があれば今までどおり UTF-8
    const u = new TextEncoder().encode('写真の一覧');
    expect(detectTextEncoding(u.subarray(0, u.length - 1)).enc).toBe('utf-8');
  });
});
