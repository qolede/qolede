// 53 回目のコード全体レビュー 0.3581 (速さ 4/10: メールなど新しい形式) の試験
import { describe, it, expect } from 'vitest';
import { decodeBase64, decodeBase64Bytes, decodeQP, parseMime } from '../../src/common/mime';

const enc = (s: string) => new TextEncoder().encode(s);
describe('R1 メールの base64 を表で、バイトのまま戻す', () => {
  it('空白・改行・不正な字・URL 向けの字・= の後を読まない', () => {
    expect(Array.from(decodeBase64('AQID\r\nBA'))).toEqual([1, 2, 3, 4]);
    expect(Array.from(decodeBase64('-_-_'))).toEqual(Array.from(decodeBase64('+/+/')));
    expect(Array.from(decodeBase64('AQ==AQID'))).toEqual([1]);
    expect(Array.from(decodeBase64('AあQÿID'))).toEqual([1, 2, 3]);
    for (const s of ['AQID\r\nBA', '-_-_', 'AQ==AQID', 'A!Q@I#D', '']) expect(Array.from(decodeBase64Bytes(enc(s)))).toEqual(Array.from(decodeBase64(s)));
    expect(Array.from(decodeBase64Bytes(new Uint8Array([0x41, 0xC1, 0x51, 0x49, 0x44])))).toEqual([1, 2, 3]);   // 0x80 以上は飛ばす
  });
  it('添付の中身が元のバイトと同じ', () => {
    const att = Uint8Array.from({ length: 5000 }, (_, i) => (i * 37) & 0xff);
    const b64 = Buffer.from(att).toString('base64').replace(/.{76}/g, '$&\r\n');
    const m = parseMime(enc('Content-Type: multipart/mixed; boundary=b\r\n\r\n--b\r\nContent-Type: application/octet-stream\r\nContent-Transfer-Encoding: base64\r\n\r\n' + b64 + '\r\n--b--\r\n'));
    expect(Buffer.from(m.children[0].body).equals(Buffer.from(att))).toBe(true);
  });
});
describe('R2 quoted-printable の 16 進を表で', () => {
  it('大文字・小文字・半端・柔らかい改行・見出しの _', () => {
    expect(Array.from(decodeQP('=E3=81=82'))).toEqual([0xe3, 0x81, 0x82]);
    expect(Array.from(decodeQP('=e3=8'))).toEqual([0xe3, 61, 56]);
    expect(Array.from(decodeQP('a=\r\nb=\nc'))).toEqual([97, 98, 99]);
    expect(Array.from(decodeQP('=G1='))).toEqual([61, 71, 49, 61]);
    expect(Array.from(decodeQP('a_b', true))).toEqual([97, 32, 98]);
    expect(Array.from(decodeQP('a_b'))).toEqual([97, 95, 98]);
  });
});
