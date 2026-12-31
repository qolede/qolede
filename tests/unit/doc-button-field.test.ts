import { describe, expect, it } from 'vitest';
import { readCfb } from '../../src/office-core/common/cfb';
import { readDoc } from '../../src/office-core/word/reader';
import { buildCfb } from '../fixtures/msg-make.mjs';

/* 本文だけの小さい Word 6.0 の文書 (書式の表は無し) */
function doc6(text: string) {
  const wd = new Uint8Array(0x300 + text.length), dv = new DataView(wd.buffer);
  dv.setUint16(0, 0xA5DC, true); dv.setUint16(2, 101, true);
  dv.setUint32(0x18, 0x300, true); dv.setUint32(0x1C, wd.length, true); dv.setInt32(0x34, text.length, true);
  for (let i = 0; i < text.length; i++) wd[0x300 + i] = text.charCodeAt(i);
  return new Uint8Array(buildCfb({ WordDocument: Buffer.from(wd) })).buffer;
}
const lines = (t: string) => (readDoc(readCfb(doc6(t))).blocks as any[]).map(b => b.para.items.map((i: any) => i.text ?? '').join(''));

describe('MACROBUTTON・GOTOBUTTON の欄', () => {
  it('表示の文字を出す', () => {
    expect(lines('a\x13 MACROBUTTON NoMacro [name]\x15b\r')).toEqual(['a[name]b']);
  });
  it('表示の文字の中の欄は結果を出す (Word 6 の目次のページ番号)', () => {
    expect(lines('1.1\t\x13 GOTOBUTTON _Toc1  \x13 PAGEREF _Toc1 \x145\x15\x15\r')).toEqual(['1.1\t5']);
  });
  it('ほかの欄は今までどおり結果だけ', () => {
    expect(lines('\x13 REF x \x14R\x15\r')).toEqual(['R']);
  });
});
