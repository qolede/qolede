// 0.6071 全対応形式の OSS との突き合わせ 5 回目: メールの format=flowed と文字コードの名前 (postal-mime 4.2.1 と同じ読み方)
import { describe, it, expect } from 'vitest';
import { charsetLabel, decodeCharset, decodeFlowed, parseMime, partText } from '../../src/common/mime';

const mail = (head: string, body: string) => parseMime(new TextEncoder().encode(head + '\r\n\r\n' + body));

describe('format=flowed (RFC 3676)', () => {
  it('空白で終わる行は次の行へ続ける', () => {
    expect(decodeFlowed('Hello \nworld\nNext', false)).toBe('Hello world\nNext');
  });
  it('delsp=yes は続きの前の空白を捨てる', () => {
    expect(decodeFlowed('日本語の文 \nの続き', true)).toBe('日本語の文の続き');
  });
  it('引用の深さが同じ行だけをつなぎ、引用の印は 1 行目のまま', () => {
    expect(decodeFlowed('> one \n> two\n>> three \n> four', false)).toBe('> one two\n>> three \n> four');
  });
  it('署名の区切りはつながず、そのまま残す', () => {
    expect(decodeFlowed('text \n-- \nname', false)).toBe('text \n-- \nname');
  });
  it('引用の無い行の詰めの空白は捨てる', () => {
    expect(decodeFlowed(' From me', false)).toBe('From me');
  });
  it('メールの本文 (text/plain; format=flowed) で戻す。format の無い本文はそのまま', () => {
    const p = mail('Content-Type: text/plain; charset=utf-8; format=flowed; delsp=yes', 'これは長い \r\n段落です\r\n');
    expect(partText(p)).toBe('これは長い段落です\n');
    const q = mail('Content-Type: text/plain; charset=utf-8', 'a \r\nb');
    expect(partText(q)).toBe('a \r\nb');
  });
  it('HTML の部分は戻さない', () => {
    const p = mail('Content-Type: text/html; charset=utf-8; format=flowed', '<p>a \r\nb</p>');
    expect(partText(p)).toBe('<p>a \r\nb</p>');
  });
});

describe('文字コードの名前の読み替え', () => {
  it('EUC-JP・Windows のコードページ・ISO-2022-JP の書き方', () => {
    expect(charsetLabel('euc_jp')).toBe('euc-jp');
    expect(charsetLabel('eucjp-ms')).toBe('euc-jp');
    expect(charsetLabel('cp51932')).toBe('euc-jp');
    expect(charsetLabel('windows-932')).toBe('shift_jis');
    expect(charsetLabel('cp50220')).toBe('iso-2022-jp');
    expect(charsetLabel('iso-2022-jp-3')).toBe('iso-2022-jp');
    expect(charsetLabel('utf-8')).toBe('utf-8');
  });
  it('EUC-JP の本文を euc_jp と書いてあっても EUC-JP で読む (0.6070 までは Shift_JIS と推し量って化けた)', () => {
    const euc = Uint8Array.from([0xc6, 0xfc, 0xcb, 0xdc]);   // 日本
    expect(decodeCharset(euc, 'euc_jp')).toBe('日本');
    expect(decodeCharset(euc, 'x-eucjp-ms')).toBe('日本');
  });
  it('cp50221 の ISO-2022-JP', () => {
    const jis = Uint8Array.from([0x1b, 0x24, 0x42, 0x46, 0x7c, 0x4b, 0x5c, 0x1b, 0x28, 0x42]);
    expect(decodeCharset(jis, 'cp50221')).toBe('日本');
  });
});
