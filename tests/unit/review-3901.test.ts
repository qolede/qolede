// 【追加 0.3901】63 回目のコード全体レビュー (誤り・安定 5/10: 文字コードの見分けを、答えの分かっている文書で確かめた) で直した所の試験
import { describe, expect, test } from 'vitest';
import { detectTextEncoding } from '../../src/common/text-encoding';

/** 半角カナと ASCII の文字列を EUC-JP のバイト列にする (半角カナは 0x8E + 0xA1〜0xDF) */
const euc = (s: string) => new Uint8Array(Array.from(s).flatMap(ch => { const c = ch.charCodeAt(0); return c >= 0xFF61 && c <= 0xFF9F ? [0x8E, c - 0xFF61 + 0xA1] : [c]; }));
/** 半角カナと ASCII の文字列を Shift_JIS のバイト列にする (半角カナは 0xA1〜0xDF の 1 バイト) */
const sjis = (s: string) => new Uint8Array(Array.from(s).map(ch => { const c = ch.charCodeAt(0); return c >= 0xFF61 && c <= 0xFF9F ? c - 0xFF61 + 0xA1 : c; }));

describe('半角カナの多い EUC-JP', () => {
  test('半角カナと英数字だけの EUC-JP を EUC-JP と見分ける (0.3891 までは Shift_JIS の漢字として読み化けた)', () => {
    const b = euc('ｶﾌﾞｼｷｶﾞｲｼｬ,ｺｳｼﾞ,123\nﾄﾞｳﾛ ｶｲｼｭｳ,ｹﾝｻ,456\n');
    expect(detectTextEncoding(b).enc).toBe('euc-jp');
    expect(new TextDecoder('euc-jp').decode(b)).toContain('ｶﾌﾞｼｷｶﾞｲｼｬ');
  });
  test('半角カナに EUC-JP の漢字・かなが少し混じる文書も EUC-JP', () => {
    const kanji = [0xB9, 0xA9, 0xBB, 0xF6];   // EUC-JP の「工事」
    const b = new Uint8Array([...euc('ｹﾝｻ ｹｯｶ '), ...kanji, ...euc(' ﾄﾞｳﾛ ｶｲｼｭｳ ｺｳｸ 1\n')]);
    expect(new TextDecoder('euc-jp').decode(b)).toContain('工事');
    expect(detectTextEncoding(b).enc).toBe('euc-jp');
  });
});

describe('Shift_JIS は今までどおり', () => {
  test('半角カナと英数字だけの Shift_JIS', () => {
    expect(detectTextEncoding(sjis('ｶﾌﾞｼｷｶﾞｲｼｬ,ｺｳｼﾞ,123\nﾄﾞｳﾛ ｶｲｼｭｳ,ｹﾝｻ,456\n')).enc).toBe('shift_jis');
  });
  test('0x8E の漢字 (者) と半角カナの Shift_JIS', () => {
    const b = new Uint8Array([...sjis('ｼﾞｭﾁｭｳ ｶｲｼｬ '), 0x8E, 0xD2, ...sjis(' ｺｳｼ 12\n')]);   // 0x8ED2 = 者
    expect(new TextDecoder('shift_jis').decode(b)).toContain('者');
    expect(detectTextEncoding(b).enc).toBe('shift_jis');
  });
});
