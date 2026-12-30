// JWW の文字列 (MFC の CString) の長さの読み (0.759)。MFC の AfxReadStringLength の規則どおりに作った列で、
// 255 文字以上の Unicode の文字列と 65,535 以上の長さで、文字が正しく、続くデータの読み位置がずれないことを確かめる (0.701・0.720 のレビュー)。
import { JwwBinaryReader } from './ref/jww-9851-ts'
import { describe, expect, test } from 'vitest';
import {  } from '../../src/cad-engine/jww/reader';

const MARK = 0x7e;   // 文字列のすぐ後に置く印。読み終わりの位置を確かめる
// MFC の書き方: 長さが 0xFF 未満は BYTE、0xFFFE 未満は FF + WORD、0xFFFE 以上は FF FF FF + DWORD。Unicode は先頭に FF FE FF を付ける
function lenBytes(n: number): number[] {
  if (n < 0xFF) return [n];
  if (n < 0xFFFE) return [0xFF, n & 255, n >> 8];   // 0xFFFE は Unicode の印なので WORD は 0xFFFD まで
  return [0xFF, 0xFF, 0xFF, n & 255, (n >> 8) & 255, (n >> 16) & 255, (n >>> 24) & 255];
}
const unicodeStr = (s: string) => {
  const u = Array.from(new Uint8Array(new Uint16Array(Array.from(s, c => c.charCodeAt(0))).buffer));
  return [0xFF, 0xFE, 0xFF, ...lenBytes(s.length), ...u];
};
const ansiStr = (bytes: number[]) => [...lenBytes(bytes.length), ...bytes];
function readThenMark(bytes: number[]) {
  const r = new JwwBinaryReader(new Uint8Array([...bytes, MARK]).buffer);
  const s = r.readCString();
  return { s, mark: r.readUByte(), rest: r.remaining() };
}

describe('JWW の文字列の長さ', () => {
  for (const n of [0, 1, 254, 255, 256, 0xFFFE, 0xFFFF, 70000]) {
    test(`Unicode ${n} 文字`, () => {
      const text = 'あ'.repeat(n);
      const { s, mark, rest } = readThenMark(unicodeStr(text));
      expect(s.length).toBe(n);
      expect(s === text).toBe(true);
      expect(mark).toBe(MARK);
      expect(rest).toBe(0);
    });
  }
  for (const n of [1, 254, 255, 65533, 65534, 65535, 70000]) {
    test(`ANSI ${n} バイト`, () => {
      const { s, mark } = readThenMark(ansiStr(new Array(n).fill(0x41)));
      expect(s.length).toBe(n);
      expect(mark).toBe(MARK);
    });
  }
  test('Unicode のサロゲートペア (UTF-16 のコード単位で数える)', () => {
    const text = '𠮷'.repeat(200);   // 400 コード単位
    const u = Array.from(new Uint8Array(new Uint16Array(Array.from({ length: text.length }, (_, i) => text.charCodeAt(i))).buffer));
    const { s, mark } = readThenMark([0xFF, 0xFE, 0xFF, ...lenBytes(text.length), ...u]);
    expect(s).toBe(text);
    expect(mark).toBe(MARK);
  });
  test('長さがファイルの残りを超えるときは例外 (続きを文字として読み込まない)', () => {
    const r = new JwwBinaryReader(new Uint8Array([0xFF, 0xFE, 0xFF, 0xFF, 0x00, 0x01, 0x41, 0x00]).buffer);   // 256 文字のはずが 1 文字だけ
    expect(() => r.readCString()).toThrow();
  });
});
