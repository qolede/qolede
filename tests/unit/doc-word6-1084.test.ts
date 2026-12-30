// 【追加 0.1084】Word 6.0 / 95 の文書を読む (src/office-core/doc.ts の readDoc・docSprms6・decodeByteText・word6Codepage)。
// 見本は Apache POI (Apache-2.0) の試験ファイル (tests/fixtures/poi-old-fetch.mjs が取ってくる。無ければその試験は飛ばす)。
// 日本語の Word 6.0 / 95 の見本は無いので、コードページの読み (Shift_JIS) は小道具の試験で確かめる。
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { readCfb } from '../../src/office-core/common/cfb';
import { byteText, decodeByteText, readDoc, word6Codepage } from '../../src/office-core/word/reader';
import { docSprmReader } from './doc-sprm-ops';   // 【変更 0.9835】
import { codepageDecoder } from '../../src/office-core/common/ansi-codepage';
const ops6 = (u8: Uint8Array) => { const v = docSprmReader(1)(u8, 0, u8.length); const out: number[][] = []; for (let i = 0; i < v.length; i += 4) out.push([...v.subarray(i, i + 4)]); return out; };   // 【変更 0.9828】指図 (種類, a, b, c)

const FX = path.resolve(__dirname, '../fixtures/poi-old');
const has = fs.existsSync(path.join(FX, 'Word95.doc'));
const open = (f: string) => { const b = fs.readFileSync(path.join(FX, f)); return readDoc(readCfb(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer)); };
const textOf = (m: ReturnType<typeof readDoc>) => m.blocks.filter(b => b.para).map(b => b.para!.items.map(i => i.text || '').join(''));

describe('小道具', () => {
  it('Word 6 の書式の指定を指図にする (太字・色・大きさ・書体・揃え・用紙)', () => {
    const u8 = new Uint8Array([85, 1, 98, 6, 99, 28, 0, 93, 2, 0, 5, 1, 164, 0x34, 0x2E, 52, 2, 9, 9, 86, 1]);
    // 太字 1・色 6・大きさ 28・欧文と和文の書体 2・揃え 1・用紙の幅 0x2E34・斜体 1 (52 は読まない番号)
    expect(ops6(u8)).toEqual([[1, 1, 0, 0], [12, 6, 0, 0], [11, 28, 0, 0], [18, 2, 0, 0], [19, 2, 0, 0], [40, 1, 0, 0], [80, 0x2E34, 0, 0], [2, 1, 0, 0]]);
  });
  it('知らない番号に出会ったら、そこでやめる', () => {
    expect(ops6(new Uint8Array([85, 1, 250, 1, 86, 1]))).toEqual([[1, 1, 0, 0]]);
  });
  it('バイトのままの文字をコードページで読む (Shift_JIS)', () => {
    const s = byteText(new Uint8Array([0x93, 0xFA, 0x96, 0x7B, 0x41]));
    expect(decodeByteText(s, codepageDecoder(932))).toBe('日本A');
    expect(decodeByteText('é‑x', codepageDecoder(1252))).toBe('é‑x');
  });
  it('コードページは言語の番号、無ければ書体の文字セットから', () => {
    expect(word6Codepage(0x0411, [])).toBe(932);
    expect(word6Codepage(0x0409, [0, 2, 128])).toBe(932);
    expect(word6Codepage(0x0409, [0, 2])).toBe(1252);
  });
});

describe.skipIf(!has)('POI の見本', () => {
  it('Word6.doc (Word 6.0) の本文と用紙', () => {
    const m = open('Word6.doc');
    expect(m.word6).toBe(true);
    expect(textOf(m)).toEqual(['The quick brown fox jumps over the lazy dog']);
    expect(m.sects[0].pgW).toBe(12240);
    expect(m.sects[0].mL).toBe(1800);
  });
  it('Word95.doc (Word 95) の段落と文字の書式 (赤、青の太字)', () => {
    const m = open('Word95.doc');
    expect(textOf(m).filter(Boolean)).toEqual(['The quick brown fox jumps over the lazy dog', 'Paragraph 2',
      'Paragraph 3. Has some RED text and some BLUE BOLD text in it.', 'Last (4th) paragraph.']);
    const items = m.blocks[4].para!.items;
    const red = items.find(i => i.text === 'RED')!, blue = items.find(i => i.text === 'BLUE BOLD')!;
    expect(red.R!.color).toBe('#FF0000');
    expect(blue.R!.color).toBe('#0000FF');
    expect(blue.R!.b).toBe(true);
    expect(items[0].R!.fA).toBe('Times New Roman');
    expect(items[0].R!.sz).toBe(24);
  });
  it('Word6_sections.doc の 3 つのセクション (A4)', () => {
    const m = open('Word6_sections.doc');
    expect(m.sects.length).toBe(3);
    expect(m.sects[0].pgW).toBe(11906);
    expect(textOf(m).filter(Boolean)).toEqual(['This is a test.', 'This is a new section.']);
  });
});
