import { describe, expect, it } from 'vitest';
import { chineseCodepage, decodeSingleBytes } from '../../src/office-core/word/reader';

/* 2 バイトの単位の並び (下位・上位の順) */
const units = (u: number[]) => new Uint8Array(u.flatMap(x => [x & 0xFF, x >> 8]));

describe('東アジア版の Word 95', () => {
  it('中国語版の字体を本文の文字から見分ける', () => {
    const gbk = units([0xB4B4, 0xBDA8, 0xD0C2, 0xCEC4, 0xB5B5]);      // 创建新文档
    const big5 = units([0xABD8, 0xA5DF, 0xB773, 0xA4E5, 0xA5F3]);     // 建立新文件
    expect(chineseCodepage(gbk, 0, gbk.length)).toBe(936);
    expect(chineseCodepage(big5, 0, big5.length)).toBe(950);
  });
  it('2 バイト文字の書体で 1 バイトだけでは読めない引用符は欧文として読む', () => {
    const west = new TextDecoder('windows-1252');
    expect(decodeSingleBytes('\x93a\x94', new TextDecoder('gbk'), west)).toBe('“a”');
    expect(decodeSingleBytes('\xB1', new TextDecoder('shift_jis'), west)).toBe('ｱ');
  });
});
