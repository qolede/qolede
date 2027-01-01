import { describe, expect, it } from 'vitest';
import { readCfb } from '../../src/office-core/common/cfb';
import { readDoc } from '../../src/office-core/word/reader';
import { buildCfb } from '../fixtures/msg-make.mjs';

/* 本文だけの小さい Macintosh 版 Word 6.0 の文書 (chs = 256) */
function mac6(bytes: number[]) {
  const wd = new Uint8Array(0x300 + bytes.length), dv = new DataView(wd.buffer);
  dv.setUint16(0, 0xA5DC, true); dv.setUint16(2, 104, true); dv.setUint16(0x14, 256, true);
  dv.setUint32(0x18, 0x300, true); dv.setUint32(0x1C, wd.length, true); dv.setInt32(0x34, bytes.length, true);
  wd.set(bytes, 0x300);
  return new Uint8Array(buildCfb({ WordDocument: Buffer.from(wd) })).buffer;
}

describe('Macintosh 版の Word 6', () => {
  it('本文を MacRoman で読む', () => {
    const m = readDoc(readCfb(mac6([0x6C, 0xD5, 0x8E, 0x0D]))) as any;
    expect(m.blocks.map((b: any) => b.para.items.map((i: any) => i.text ?? '').join(''))).toEqual(['l’é']);
  });
});
