// 【追加】Word 6.0 / 95 で、本文が文字の箱の錨と改行だけの文書は、箱の中の段落を本文に出す。入力はこの中で組み立てる
import { describe, expect, it } from 'vitest';
import { readCfb } from '../../src/office-core/common/cfb';
import { readDoc } from '../../src/office-core/word/reader';
import { isWord6BoxOnly } from '../../src/office-core/word/w6box';

/** WordDocument の流れ 1 つ (4096 バイト) の Word 6.0 の文書。body は本文、box は文字の箱の文 */
function doc(body: string, box: string): ArrayBuffer {
  const SEC = 512, out = new Uint8Array(SEC * 11), v = new DataView(out.buffer);
  out.set([0xD0, 0xCF, 0x11, 0xE0, 0xA1, 0xB1, 0x1A, 0xE1]);
  v.setUint16(26, 3, true); v.setUint16(28, 0xFFFE, true); v.setUint16(30, 9, true); v.setUint16(32, 6, true);
  v.setUint32(44, 1, true); v.setUint32(48, 1, true); v.setUint32(56, 4096, true); v.setUint32(60, 0xFFFFFFFE, true); v.setUint32(68, 0xFFFFFFFE, true);
  out.fill(0xFF, 76, SEC + SEC);
  v.setUint32(76, 0, true);
  v.setUint32(SEC, 0xFFFFFFFD, true); v.setUint32(SEC + 4, 0xFFFFFFFE, true);
  for (let i = 2; i < 10; i++) v.setUint32(SEC + i * 4, i === 9 ? 0xFFFFFFFE : i + 1, true);
  const dir = SEC * 2;
  out.fill(0, dir, dir + SEC);
  const entry = (k: number, name: string, type: number, child: number, start: number, size: number) => {
    const o = dir + k * 128;
    [...name].forEach((c, i) => v.setUint16(o + i * 2, c.charCodeAt(0), true));
    v.setUint16(o + 64, name.length * 2 + 2, true); out[o + 66] = type; out[o + 67] = 1;
    v.setInt32(o + 68, -1, true); v.setInt32(o + 72, -1, true); v.setInt32(o + 76, child, true); v.setUint32(o + 116, start, true); v.setUint32(o + 120, size, true);
  };
  entry(0, 'Root Entry', 5, 1, 0xFFFFFFFE, 0);
  entry(1, 'WordDocument', 2, -1, 2, 4096);
  const wd = SEC * 3, textAt = 0x400, all = body + box;
  v.setUint16(wd, 0xA5DC, true); v.setUint16(wd + 2, 104, true); v.setUint16(wd + 6, 1033, true);
  v.setUint32(wd + 0x18, textAt, true); v.setUint32(wd + 0x1C, textAt + all.length, true);
  v.setInt32(wd + 0x34, body.length, true); v.setInt32(wd + 0x34 + 24, box.length, true);
  [...all].forEach((c, i) => (out[wd + textAt + i] = c.charCodeAt(0)));
  const pic = all.indexOf('\x01');
  if (pic >= 0) {   // 図の字 1 つに、図の位置 (sprm 68) と特別な字の印 (sprm 117) を付ける
    v.setUint32(wd + 0x58 + 12 * 8, 0x300, true); v.setUint32(wd + 0x58 + 12 * 8 + 4, 10, true);
    v.setUint32(wd + 0x300, textAt, true); v.setUint32(wd + 0x304, textAt + all.length, true); v.setUint16(wd + 0x308, 4, true);
    const fkp = wd + 0x800;
    [textAt, textAt + pic, textAt + pic + 1, textAt + all.length].forEach((fc, i) => v.setUint32(fkp + i * 4, fc, true));
    out[fkp + 17] = 200;
    out.set([8, 117, 1, 68, 4, 0x00, 0x09, 0, 0], fkp + 400);
    out[fkp + 511] = 3;
  }
  return out.buffer;
}
const words = (b: ArrayBuffer) => {
  const m = readDoc(readCfb(b));
  return { paras: m.blocks.map((x) => x.para!.items.map((i) => i.text ?? '').join('')), txbx: m.txbx };
};

describe('Word 6.0 の文字の箱だけの文書', () => {
  it('箱の中の段落を本文に出す', () => {
    const b = doc('\x08\r', 'FAX\rMemo\r\r');
    expect(isWord6BoxOnly(b)).toBe(true);
    expect(words(b)).toEqual({ paras: ['', 'FAX', 'Memo'], txbx: [] });
  });
  it('箱の中の図', () => {
    const m = readDoc(readCfb(doc('\x08\r', '\x01\r\r')));
    expect(m.blocks.map((x) => x.para!.items.map((i) => i.pic))).toEqual([[], [0x900]]);
  });
  it('本文に字があれば今までどおり末尾にまとめる', () => {
    const b = doc('Hi\x08\r', 'FAX\r');
    expect(isWord6BoxOnly(b)).toBe(false);
    expect(words(b)).toEqual({ paras: ['Hi'], txbx: ['FAX'] });
  });
  it('Word の文書でないもの', () => {
    expect(isWord6BoxOnly(new ArrayBuffer(100))).toBe(false);
  });
});
