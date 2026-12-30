// @vitest-environment happy-dom
// 誤り・安定のレビュー 13 巡目 1 回目 (0.5521): 長い並びを引数に広げない (Math.min(...)・push(...))
import { describe, expect, test } from 'vitest';
import { readFileSync } from 'node:fs';
import { docxExtras, xlsxBook } from '../../src/common/delivery/office-text';

describe('S1・S2 長い並びを引数に広げない', () => {
  test('脚注の段落 20 万の Word でも docxExtras が投げない', async () => {
    const W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
    let fn = '<w:footnotes xmlns:w="' + W + '">';
    for (let i = 0; i < 200000; i++) fn += '<w:p><w:r><w:t>注' + i + '</w:t></w:r></w:p>';
    fn += '</w:footnotes>';
    const parts: Record<string, string> = {
      '[Content_Types].xml': '<Types/>',
      '_rels/.rels': '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="r1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>',
      'word/document.xml': '<w:document xmlns:w="' + W + '"><w:body/></w:document>',
      'word/_rels/document.xml.rels': '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="r2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/footnotes" Target="footnotes.xml"/></Relationships>',
      'word/footnotes.xml': fn,
    };
    const ex = await docxExtras(async n => parts[n.replace(/^\//, '')] ?? null);
    expect(ex.find(e => e.label === '脚注')?.paras.length).toBe(200000);
  });
  test('MS Project の一番早い・遅い日時を 1 つずつ比べて取る (ソースに Math.min(...) が無い)', () => {
    const src = readFileSync('src/office-core/mpp/model.ts', 'utf8');
    expect(src).not.toMatch(/Math\.(min|max)\(\.\.\.[A-Za-z_]/);
    void xlsxBook;
  });
});
