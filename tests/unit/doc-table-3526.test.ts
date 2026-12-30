// @vitest-environment happy-dom
// 【追加 0.3526】.doc の表全体の罫線 (sprmTTableBorders・80)・セルの範囲の罫線 (sprmTSetBrc)・表の揃え (sprmTJc) を読む
// (src/office-core/word/reader.ts の applyPap・readTap・renderTable)。0.3525 までは読まず、セルが罫線を持たない表は罫線が消えた。
// 見本は Apache POI (Apache-2.0) の試験ファイル (tests/fixtures/poi-old-fetch.mjs が取ってくる。無ければ飛ばす)。
// 罫線・揃えは LibreOffice 24.2 で docx に書き出した tcBorders・jc と同じ
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { readCfb } from '../../src/office-core/common/cfb';
import { readDoc, renderDoc } from '../../src/office-core/word/reader';
import type { OfficeUrls } from '../../src/office-core/common/prelude';

const FX = path.resolve(__dirname, '../fixtures/poi-old');
const has = fs.existsSync(path.join(FX, 'Bug44603.doc')) && fs.existsSync(path.join(FX, 'Bug51890.doc'));
const open = (f: string) => { const b = fs.readFileSync(path.join(FX, f)); return readDoc(readCfb(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer)); };
const draw = async (f: string) => { const host = document.createElement('div'); await renderDoc(open(f), host, [] as OfficeUrls); return host; };

describe.skipIf(!has)('POI の見本', () => {
  it('Bug44603.doc: セルが罫線を持たず、表全体の罫線 (細線 0.5 pt) で囲む', async () => {
    const m = open('Bug44603.doc');
    const row = m.blocks.find(b => b.row)!;
    expect(row.tap!.tb?.t).toMatchObject({ w: 4, type: 1 });
    const host = await draw('Bug44603.doc');
    const tds = [...host.querySelectorAll<HTMLElement>('td')];
    expect(tds.length).toBe(4);
    for (const td of tds) for (const v of [td.style.borderTop, td.style.borderLeft, td.style.borderBottom, td.style.borderRight]) expect(v).toBe('0.5pt solid #000000');
  });
  it('Bug51890.doc: 中央に揃えた表', async () => {
    const host = await draw('Bug51890.doc');
    const t = host.querySelector<HTMLElement>('table')!;
    expect(t.style.marginLeft).toBe('auto');
    expect(t.style.marginRight).toBe('auto');
  });
});
