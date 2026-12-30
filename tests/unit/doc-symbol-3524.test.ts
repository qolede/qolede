// 【追加 0.3524】.doc の記号 (sprmCSymbol) を出す (src/office-core/doc.ts の applyChp・buildPara) と、Symbol の私用領域の文字の
// 直し方 (src/office-core/ooxml/docx.ts の mapSymbol。docx の w:sym と共通)。見本は Apache POI (Apache-2.0) の 61586.doc
// (tests/fixtures/poi-old-fetch.mjs が取ってくる。無ければ飛ばす)。LibreOffice 24.2 の表示も μ
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { readCfb } from '../../src/office-core/common/cfb';
import { readDoc } from '../../src/office-core/word/reader';
import { docSprmReader } from './doc-sprm-ops';   // 【変更 0.9835】
import { mapSymbol } from '../../src/office-core/ooxml/docx';
const ops6 = (u8: Uint8Array) => { const v = docSprmReader(1)(u8, 0, u8.length); const out: number[][] = []; for (let i = 0; i < v.length; i += 4) out.push([...v.subarray(i, i + 4)]); return out; };   // 【変更 0.9828】指図 (種類, a, b, c)

const FX = path.resolve(__dirname, '../fixtures/poi-old');
const has = fs.existsSync(path.join(FX, '61586.doc'));

describe('Symbol・Wingdings の文字', () => {
  it('Symbol のギリシャ文字と記号', () => {
    expect(mapSymbol('Symbol', 0xF06D)).toBe('μ');
    expect(mapSymbol('Symbol', 0xF0E2)).toBe('®');
    expect(mapSymbol('Symbol', 0xF0B5)).toBe('∝');
    expect(mapSymbol('Symbol', 0xF0C7)).toBe('∩');
    expect(mapSymbol('Symbol', 0xF06A)).toBe('ϕ');
    expect(mapSymbol('Symbol', 0xF0B0)).toBe('°');
    expect(mapSymbol('Wingdings', 0xF0FC)).toBe('✓');
  });
  it('Word 6.0 / 95 の記号 (74) は Word 97 の sprmCSymbol に直す', () => {
    const u8 = new Uint8Array([74, 3, 2, 0, 0x6D]);
    expect(ops6(u8)).toEqual([[30, 2, 0x6D, 0]]);   // 書体 2・文字 0x6D
  });
});

describe.skipIf(!has)('POI の見本', () => {
  it('61586.doc: Symbol の μ を「(」でなく μ で出す', () => {
    const m = readDoc(readCfb((b => b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer)(fs.readFileSync(path.join(FX, '61586.doc')))));
    const text = m.blocks.filter(b => b.para).map(b => b.para!.items.map(i => i.text || '').join('')).join('\n');
    expect(text).toMatch(/111\s*μg\.h\/mL \(AUC\) and 15\s*μg\/mL \(Cmax\)/);   // 111 の後は改行しない空白 (U+00A0)
    expect(text).toMatch(/Greek muμ/);
    expect(text).not.toMatch(/111\s*\(g/);
    expect(text).toMatch(/TEST®/);   // Symbol の 0xE2
  });
});
