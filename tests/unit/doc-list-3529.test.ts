// 【追加 0.3529】.doc の箇条書き・段落番号 (sprmPIlfo・sprmPIlvl と PlfLst・PlfLfo) を出す (src/office-core/doc.ts の listLabel)。
// 0.3528 までは読まず、印と番号が出なかった。見本は Apache POI (Apache-2.0) の Lists.doc (tests/fixtures/poi-old-fetch.mjs が
// 取ってくる。無ければ飛ばす)。番号は LibreOffice 24.2 と同じ (LibreOffice の文字の書き出しは印を「-」「?」にする)
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { readCfb } from '../../src/office-core/common/cfb';
import { readDoc } from '../../src/office-core/word/reader';

const FX = path.resolve(__dirname, '../fixtures/poi-old');
const has = fs.existsSync(path.join(FX, 'Lists.doc'));

describe.skipIf(!has)('POI の見本', () => {
  const lines = () => {
    const b = fs.readFileSync(path.join(FX, 'Lists.doc'));
    const m = readDoc(readCfb(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer));
    return m.blocks.filter(x => x.para).map(x => x.para!.items.map(i => i.text || '').join('')).filter(Boolean);
  };
  it('印の箇条書き (Symbol・Wingdings の印を Unicode に)', () => {
    const t = lines();
    expect(t).toContain('•\tUnordered list 1');
    expect(t).toContain('✓\tTick 2');
    expect(t).toContain('❖\tML 1:1');
    expect(t).toContain('➢\tML 2:3');
  });
  it('多段の番号 (段が下がると数え直し、上の段の番号を引き継ぐ)', () => {
    const t = lines();
    const i = t.indexOf('Multi-level ordered list:');
    expect(t.slice(i + 1, i + 10)).toEqual(['1.\tOL 1', '2.\tOL 2', '2.1.\tOL 2.1', '2.2.\tOL 2.2', '2.2.1.\tOL 2.2.1', '2.2.2.\tOL 2.2.2',
      '2.2.2.1.\tOL 2.2.2.1', '2.2.3.\tOL 2.2.3', '3.\tOL 3']);
    expect(t).toContain('3.\tOL 3');
    expect(t).toContain('Indented once');   // 箇条書きでない段落に印は付けない
  });
});
