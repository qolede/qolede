// 【追加 0.8513】Word 6.0 / 95 のヘッダー・フッターとコメント (注釈)。0.8512 までは Word 97 以降の並びでしか読まず、Word 6.0 / 95 では
// どちらも出なかった。Word 6.0 / 95 のヘッダーの表は、文書 (DOP) とセクション (sprmSGprfIhdt) の印が立つ物語だけを並べるので、
// 印の順に当てはめて Word 97 と同じ並びに広げる。コメントの記録は 20 バイトで、頭文字・作者の名前は 1 バイトの文字 (litchi (Apache-2.0)
// の Word 6 の読み方を参考に自前で書いた)。見本は Apache POI (Apache-2.0) の試験ファイル (tests/fixtures/poi-old-fetch.mjs) と、
// litchi の test-data の GovDocs1 の文書 (tests/fixtures/word6-fetch.mjs)。無ければ飛ばす。中身は LibreOffice 24.2 で開いたものと同じ
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { readCfb } from '../../src/office-core/common/cfb';
import { expandHdd6, readDoc } from '../../src/office-core/word/reader';
import type { DocPara } from '../../src/office-core/word/model';

const FX = path.resolve(__dirname, '../fixtures');
const has = (f: string) => fs.existsSync(path.join(FX, f));
const doc = (f: string) => { const b = fs.readFileSync(path.join(FX, f)); return readDoc(readCfb(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer)); };
const txt = (ps?: DocPara[] | null) => ps ? ps.map(p => p.items.map(i => i.text ?? (i.pageNo ? '#' : '')).join('')).join(' / ') : null;

describe('Word 6.0 / 95 のヘッダーの表を広げる', () => {
  it('印の立つ所に順に当て、無い所は長さ 0', () => {
    // 区切り線なし、セクション 1 つで奇数ページのヘッダー (bit 1) とフッター (bit 3)
    expect(expandHdd6([0, 10, 20, 21], 21, 0, [0b1010])).toEqual([0, 0, 0, 0, 0, 0, 0, 0, 10, 10, 20, 20, 20, 21]);
    // 物語が印より少なければ、その先は長さ 0
    expect(expandHdd6([0, 5], 6, 0b1, [0b11])).toEqual([0, 5, 5, 5, 5, 5, 5, 5, 5, 5, 5, 5, 5, 6]);
  });
});

describe.skipIf(!has('poi-old/Bug60942.doc') || !has('poi-old/Bug50955.doc'))('Word 6.0 / 95 のヘッダー・フッター', () => {
  it('フッター (会社の住所) とヘッダー (ページ番号)', () => {
    const a = doc('poi-old/Bug60942.doc');
    expect(a.word6).toBe(true);
    expect(txt(a.sects[0].ftr)).toMatch(/^11, rue Guilloud - 69003 LYON - Tél\. : 04\.72\.68\.08\.08/);
    expect(a.sects[0].hdr).toBeNull();
    const b = doc('poi-old/Bug50955.doc');
    expect(txt(b.sects[0].hdr)).toBe('#');
  });
});

describe.skipIf(!has('word6/381233.doc'))('Word 6.0 / 95 のコメントと先頭ページのヘッダー', () => {
  it('作者の名前と頭文字、先頭ページを別にしたヘッダー', () => {
    const m = doc('word6/381233.doc');
    expect(m.comments).toEqual([{ author: 'RHIC Computing Group', initials: 'RCG', text: '' }]);
    const refs = m.blocks.flatMap(b => b.para ? [b.para] : (b.cells || []).flat()).flatMap(p => p.items).filter(i => i.cmt).map(i => i.cmt);
    expect(refs).toEqual([1]);
    const s = m.sects[0];
    expect(s.titlePg).toBe(true);
    expect(txt(s.hdr)).toBe('PP-2.5.2.5-01 Draft');
    expect(txt(s.ftr)).toBe('#');
    expect(txt(s.hdrFirst)).toMatch(/^PP-2\.5\.2\.5-01\s+Draft$/);
  });
});
