// @vitest-environment node
// 【追加 0.3671】61 回目のコード全体レビュー (誤り・安定 3/10: Python の email・xlrd・tifffile と突き合わせ) で直した所の試験
import { describe, expect, test } from 'vitest';
import { decodeHeader, headerText, parseMime, partText, walkParts } from '../../src/common/mime';

const enc = (s: string) => new TextEncoder().encode(s);
const b64 = (u8: number[]) => Buffer.from(u8).toString('base64');
// ISO-2022-JP の「日本語の」「件名」(各語は ESC $ B で始まり ESC ( B で終わる。Python の email が書くものと同じ)
const W1 = [0x1b, 0x24, 0x42, 0x46, 0x7c, 0x4b, 0x5c, 0x38, 0x6c, 0x24, 0x4e, 0x1b, 0x28, 0x42];
const W2 = [0x1b, 0x24, 0x42, 0x37, 0x6f, 0x4c, 0x3e, 0x1b, 0x28, 0x42];

describe('ISO-2022-JP の符号語が並ぶ見出し (decodeHeader)', () => {
  test('語のつなぎ目に「�」を入れない', () => {
    expect(decodeHeader('=?ISO-2022-JP?B?' + b64(W1) + '?=\r\n =?ISO-2022-JP?B?' + b64(W2) + '?=')).toBe('日本語の件名');
  });
  test('添付ファイルの名前も', () => {
    const m = parseMime(enc('Content-Type: multipart/mixed; boundary=z\r\n\r\n--z\r\nContent-Type: application/pdf\r\nContent-Disposition: attachment; filename="=?ISO-2022-JP?B?' + b64(W1) + '?= =?ISO-2022-JP?B?' + b64(W2) + '?="\r\n\r\nx\r\n--z--\r\n'));
    expect(m.children[0]!.filename).toBe('日本語の件名');
  });
  test('語の境で切れた UTF-8 の字は今までどおりつなぐ', () => {
    const u = [...enc('あい')];
    expect(decodeHeader('=?UTF-8?B?' + b64(u.slice(0, 4)) + '?= =?UTF-8?B?' + b64(u.slice(4)) + '?=')).toBe('あい');
  });
});

describe('マルチパートの境界の行 (RFC 2046 の 5.1.1)', () => {
  const texts = (src: string) => [...walkParts(parseMime(enc(src)))].filter(p => !p.type.startsWith('multipart/')).map(p => [p.type, p.filename, partText(p).replace(/\r\n$/, '')]);
  test('境界で始まるだけの本文の行は境界でない', () => {
    expect(texts('Content-Type: multipart/mixed; boundary=b1\r\n\r\n--b1\r\nContent-Type: text/plain\r\n\r\nline\r\n--b1x not a boundary\r\nmore\r\n--b1--\r\n'))
      .toEqual([['text/plain', '', 'line\r\n--b1x not a boundary\r\nmore']]);
  });
  test('外の境界を頭に持つ内側の境界 (B と B_alt)', () => {
    expect(texts('Content-Type: multipart/mixed; boundary="B"\r\n\r\n--B\r\nContent-Type: multipart/alternative; boundary="B_alt"\r\n\r\n--B_alt\r\nContent-Type: text/plain\r\n\r\nplain\r\n--B_alt\r\nContent-Type: text/html\r\n\r\n<p>h</p>\r\n--B_alt--\r\n--B\r\nContent-Type: application/octet-stream\r\nContent-Disposition: attachment; filename=a.bin\r\n\r\nbin\r\n--B--\r\n'))
      .toEqual([['text/plain', '', 'plain'], ['text/html', '', '<p>h</p>'], ['application/octet-stream', 'a.bin', 'bin']]);
  });
  test('境界の後ろの空白は許す・閉じの境界', () => {
    expect(texts('Content-Type: multipart/mixed; boundary=c\r\n\r\n--c  \r\nContent-Type: text/plain\r\n\r\none\r\n--c\t\r\nContent-Type: text/plain\r\n\r\ntwo\r\n--c--\r\n').map(x => x[2])).toEqual(['one', 'two']);
  });
  test('件名は今までどおり', () => {
    expect(headerText(parseMime(enc('Subject: =?UTF-8?Q?abc_def?=\r\n\r\nx')), 'subject')).toBe('abc def');
  });
});
