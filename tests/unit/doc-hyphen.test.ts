// 【追加】.doc の区切らないハイフン (0x1E) を置き換えた写しを作る。入力はこの中で組み立てる
import { describe, expect, it } from 'vitest';
import { readCfb } from '../../src/office-core/common/cfb';
import { withDocHyphen } from '../../src/office-core/word/hyphen';

/** 流れ 2 つ (1Table と WordDocument) の入れ物 */
function doc(text: string, one: boolean): ArrayBuffer {
  const SEC = 512, out = new Uint8Array(SEC * 19), v = new DataView(out.buffer);
  out.set([0xD0, 0xCF, 0x11, 0xE0, 0xA1, 0xB1, 0x1A, 0xE1]);
  v.setUint16(26, 3, true); v.setUint16(28, 0xFFFE, true); v.setUint16(30, 9, true); v.setUint16(32, 6, true);
  v.setUint32(44, 1, true); v.setUint32(48, 1, true); v.setUint32(56, 4096, true); v.setUint32(60, 0xFFFFFFFE, true); v.setUint32(68, 0xFFFFFFFE, true);
  out.fill(0xFF, 76, SEC + SEC);
  v.setUint32(76, 0, true);
  v.setUint32(SEC, 0xFFFFFFFD, true); v.setUint32(SEC + 4, 0xFFFFFFFE, true);
  for (let i = 2; i < 18; i++) v.setUint32(SEC + i * 4, i === 9 || i === 17 ? 0xFFFFFFFE : i + 1, true);
  const dir = SEC * 2;
  out.fill(0, dir, dir + SEC);
  const entry = (k: number, name: string, type: number, child: number, right: number, start: number, size: number) => {
    const o = dir + k * 128;
    [...name].forEach((c, i) => v.setUint16(o + i * 2, c.charCodeAt(0), true));
    v.setUint16(o + 64, name.length * 2 + 2, true); out[o + 66] = type; out[o + 67] = 1;
    v.setInt32(o + 68, -1, true); v.setInt32(o + 72, right, true); v.setInt32(o + 76, child, true); v.setUint32(o + 116, start, true); v.setUint32(o + 120, size, true);
  };
  entry(0, 'Root Entry', 5, 1, -1, 0xFFFFFFFE, 0);
  entry(1, '1Table', 2, -1, 2, 2, 4096);
  entry(2, 'WordDocument', 2, -1, -1, 10, 4096);
  const table = SEC * 3, wd = SEC * 11;
  const textAt = 0x600;
  v.setUint16(wd, 0xA5EC, true); v.setUint16(wd + 2, 0x00C1, true); v.setUint16(wd + 10, 0x0200, true);
  v.setUint32(wd + 0x01A2, 0, true); v.setUint32(wd + 0x01A6, 21, true);
  out[table] = 2; v.setUint32(table + 1, 16, true); v.setUint32(table + 5, 0, true); v.setUint32(table + 9, text.length, true);
  v.setUint32(table + 15, one ? (textAt * 2) | 0x40000000 : textAt, true);
  [...text].forEach((c, i) => one ? (out[wd + textAt + i] = c.charCodeAt(0)) : v.setUint16(wd + textAt + i * 2, c.charCodeAt(0), true));
  return out.buffer;
}
const text = (b: ArrayBuffer, n: number, one: boolean) => new TextDecoder(one ? 'windows-1252' : 'utf-16le').decode(readCfb(b).stream('WordDocument')!.subarray(0x600, 0x600 + n * (one ? 1 : 2)));

describe('.doc の区切らないハイフン', () => {
  it('2 バイトの区切りは U+2011、1 バイトの区切りは "-" にする。元のバイトは変えない', () => {
    for (const one of [false, true]) {
      const src = doc('A\x1e1番地\r'.replace('番地', one ? 'ab' : '番地'), one);
      const before = new Uint8Array(src.slice(0));
      const out = withDocHyphen(src);
      expect(text(out, 3, one)).toBe(one ? 'A-1' : 'A‑1');
      expect(new Uint8Array(src)).toEqual(before);
    }
  });
  it('0x1E が無ければ元のまま。.doc でなければ元のまま', () => {
    const src = doc('A-1\r', false);
    expect(withDocHyphen(src)).toBe(src);
    const junk = new ArrayBuffer(100);
    expect(withDocHyphen(junk)).toBe(junk);
  });
});
