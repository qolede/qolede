// 【追加】公開の仕様との照合で直した所: メールの quoted-printable の行末の空白 (RFC 2045 6.7)
import { describe, expect, it } from 'vitest';
import { decodeQP } from '../../src/common/mime';

const text = (s: string, header = false) => String.fromCharCode(...decodeQP(s, header));

describe('quoted-printable の行末の空白', () => {
  it('本文の行末に付いた空白は捨てる。=20 で書いた空白は残す', () => {
    expect(text('abc  \r\ndef \t\nx')).toBe('abc\r\ndef\nx');
    expect(text('abc=20\r\nd e')).toBe('abc \r\nd e');
    expect(text('end   ')).toBe('end');
  });
  it('「=」の後ろに空白が付いた行のつなぎ', () => {
    expect(text('ab= \t\r\ncd=  \nef')).toBe('abcdef');
  });
  it('見出しの Q の字は変えない', () => {
    expect(text('a_b ', true)).toBe('a b ');
  });
});
