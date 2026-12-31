// 【追加 0.1082】.ppt の予備の読み取り (src/app/formats/office/ppt-fallback.ts)。
// 【変更 0.10758】読み取りは自前の rust/ppt だけになった (0.10757 までは @file-viewer/ppt 1.0.2 が 1 番目)。部品の試験は消した。
// 見本は Apache POI (Apache-2.0) の試験ファイル (tests/fixtures/poi-ppt-fetch.mjs が取ってくる。無ければその試験は飛ばす)。
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { PptFallback, pptErrorText } from '../../src/app/formats/office/ppt-fallback';

const FX = path.resolve(__dirname, '../fixtures/poi-ppt');
const has = fs.existsSync(path.join(FX, '42486.ppt'));
const read = (f: string) => { const b = fs.readFileSync(path.join(FX, f)); return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer; };

describe('小道具', () => {
  it('pptErrorText は自前の読み取りが断った符号を文にする', () => {
    expect(pptErrorText('not_cfb')).toContain('97-2003');
    expect(pptErrorText('no_stream')).toContain('PowerPoint 4.0');
    expect(pptErrorText('no_slides')).toContain('PowerPoint 95');
    expect(pptErrorText('empty_template')).toContain('ひな形');
    expect(pptErrorText('bad_crypt')).toContain('暗号化の方式');
    expect(pptErrorText('xyz')).toBe('この PowerPoint のファイルは、予備の読み取りでも開けませんでした (xyz)。');
    expect(pptErrorText('')).toBe('この PowerPoint のファイルは、予備の読み取りでも開けませんでした。');
  });
});

describe('断るもの', () => {
  it('.ppt でないものは、文で断る', async () => {
    await expect(PptFallback.open(new Uint8Array([0xD0, 0xCF, 0x11, 0xE0, 0, 0, 0, 0]).buffer, null)).rejects.toThrow(/PowerPoint/);
    await expect(PptFallback.open(new TextEncoder().encode('hello').buffer as ArrayBuffer, null)).rejects.toThrow(/PowerPoint/);
  });
});

describe.skipIf(!has)('POI の見本 (表示用ライブラリの旧形式の読みが断るもの)', () => {
  it('42486.ppt を開き、スライドの数と大きさを返す', async () => {
    const doc = await PptFallback.open(read('42486.ppt'), null);
    expect(doc.kind).toBe('word');
    expect(doc.format).toBe('ppt');
    expect(doc.pages).toBe(33);
    doc.destroy();
  }, 30000);
  it('中国語の文字の混じった文書と背景だけの文書も開ける', async () => {
    for (const f of ['bug55902-mixedFontChineseCharacters.ppt', 'backgrounds.ppt']) {
      const doc = await PptFallback.open(read(f), { title: '表題' });
      expect(doc.pages, f).toBeGreaterThan(0);
      expect(doc.info.title).toBe('表題');   // ファイルのプロパティを優先する
      doc.destroy();
    }
  }, 30000);
});
