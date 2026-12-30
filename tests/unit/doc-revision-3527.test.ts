// 【追加 0.3527】.doc の変更履歴で削除した文字 (sprmCFRMarkDel) は出さない (訂正後の本文。docx の w:del・RTF の \deleted と同じ)。
// 0.3526 までは削除と書き足しを続けて出した。見本は Apache POI (Apache-2.0) の MarkAuthorsTable.doc
// (tests/fixtures/poi-old-fetch.mjs が取ってくる。無ければ飛ばす)。「While」を「When」に直してある (削除 ile・書き足し en)
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { readCfb } from '../../src/office-core/common/cfb';
import { readDoc } from '../../src/office-core/word/reader';
import { docSprmReader } from './doc-sprm-ops';   // 【変更 0.9835】
const ops6 = (u8: Uint8Array) => { const v = docSprmReader(1)(u8, 0, u8.length); const out: number[][] = []; for (let i = 0; i < v.length; i += 4) out.push([...v.subarray(i, i + 4)]); return out; };   // 【変更 0.9828】指図 (種類, a, b, c)

const FX = path.resolve(__dirname, '../fixtures/poi-old');
const has = fs.existsSync(path.join(FX, 'MarkAuthorsTable.doc'));

it('Word 6.0 / 95 の削除の印 (65) は Word 97 の 0x0800 に直す', () => {
  expect(ops6(new Uint8Array([65, 1]))).toEqual([[5, 1, 0, 0]]);
});
describe.skipIf(!has)('POI の見本', () => {
  it('MarkAuthorsTable.doc: 削除した文字を出さない', () => {
    const b = fs.readFileSync(path.join(FX, 'MarkAuthorsTable.doc'));
    const m = readDoc(readCfb(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer));
    const text = m.blocks.flatMap(x => x.para ? [x.para] : (x.cells || []).flat()).map(p => p.items.map(i => i.text || '').join('')).join('\n');
    expect(text).toMatch(/iControl\.\s+When the overall framework/);
    expect(text).not.toMatch(/Whenile/);
  });
});
