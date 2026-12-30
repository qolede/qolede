// 【追加 0.825】DWFx の図形の総数の上限 (0.755 の再レビューの S15 の残り)。上限 (200 万) をこの試験の中だけ 50 に下げて確かめる。
import { describe, expect, test, vi } from 'vitest';
// @ts-ignore 試験用の書庫を作る道具 (.mjs)
import { buildZip } from '../fixtures/zip-make.mjs';

vi.mock('../../src/common/limits', async (orig) => ({ ...(await orig<Record<string, unknown>>()), CAD_EXPAND_DOC_ENTITIES: 50 }));

const { DwfReader } = await import('../../src/cad-engine/dwf/reader');
const { ParseWarn } = await import('../../src/cad-engine/common/model');

const dwfx = (fpage: string) => {
  const z: Buffer = buildZip([
    { name: '[Content_Types].xml', data: Buffer.from('<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>') },
    { name: '_rels/.rels', data: Buffer.from('<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="R" Type="http://schemas.microsoft.com/xps/2005/06/fixedrepresentation" Target="/F.fdseq"/></Relationships>') },
    { name: 'F.fdseq', data: Buffer.from('<FixedDocumentSequence xmlns="http://schemas.microsoft.com/xps/2005/06"><DocumentReference Source="Documents/1/F.fdoc"/></FixedDocumentSequence>') },
    { name: 'Documents/1/F.fdoc', data: Buffer.from('<FixedDocument xmlns="http://schemas.microsoft.com/xps/2005/06"><PageContent Source="Pages/1.fpage"/></FixedDocument>') },
    { name: 'Documents/1/Pages/1.fpage', data: Buffer.from(fpage) },
  ]);
  return z.buffer.slice(z.byteOffset, z.byteOffset + z.byteLength) as ArrayBuffer;
};

describe('DWFx の図形の総数 (S15)', () => {
  test('同じ形 ({StaticResource}) を多数の Path が参照しても、参照から作る形は上限まで', async () => {
    // 形 10 本の資源を 20 個の Path が参照 → 0.824 までは 200 本。上限 50 なら 50 本まで
    const figs = Array.from({ length: 10 }, (_, i) => 'M 0,' + i + ' L 10,' + i).join(' ');
    let paths = '';
    for (let i = 0; i < 20; i++) paths += '<Path Data="{StaticResource g}" Stroke="#FF000000"/>';
    const page = '<FixedPage Width="96" Height="96" xmlns="http://schemas.microsoft.com/xps/2005/06"><FixedPage.Resources><ResourceDictionary>' +
      '<PathGeometry x:Key="g" Figures="' + figs + '"/></ResourceDictionary></FixedPage.Resources>' + paths + '</FixedPage>';
    ParseWarn.reset();
    const doc: any = await DwfReader.parse(dwfx(page));
    const n = doc.paperLayouts()[0].entities().length;
    expect(n).toBeLessThanOrEqual(50);
    expect(n).toBeGreaterThan(0);
    expect(ParseWarn.samples.join()).toContain('図形が');
  });
  test('上限より少なければ今までどおり全部', async () => {
    const page = '<FixedPage Width="96" Height="96" xmlns="http://schemas.microsoft.com/xps/2005/06"><FixedPage.Resources><ResourceDictionary>' +
      '<PathGeometry x:Key="g" Figures="M 0,0 L 10,0 M 0,1 L 10,1"/></ResourceDictionary></FixedPage.Resources>' +
      '<Path Data="{StaticResource g}" Stroke="#FF000000"/><Path Data="{StaticResource g}" Stroke="#FF000000"/></FixedPage>';
    const doc: any = await DwfReader.parse(dwfx(page));
    expect(doc.paperLayouts()[0].entities().length).toBe(4);
  });
});
