// @vitest-environment happy-dom
// 【追加 0.1115】OpenDocument (odt・ods・odp) を表示用ライブラリの読み (@silurus/ooxml-opendocument) で描く
import fs from 'node:fs';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { OoxmlLib } from '../../src/app/formats/office/ooxml-lib';
import { decodePackBytes } from '../../tools/pack-codec.mjs';   // 【変更 0.9472】部品は Brotli (gzip も広げる)

afterEach(() => { vi.restoreAllMocks(); });

function packHead(): Record<string, { t: string; o: number; n: number }> {
  const u = decodePackBytes(Buffer.from(fs.readFileSync('src/vendor/packs/qd-ooxml-pack.b64', 'utf8'), 'base64'));
  const hl = u.readUInt32LE(0);
  return JSON.parse(u.subarray(4, 4 + hl).toString());
}

describe('OpenDocument の読み', () => {
  test('埋め込みに odt・ods・odp の窓口・読みの本体・wasm が入っている', () => {
    const h = packHead();
    for (const k of ['odt', 'ods', 'odp']) {
      expect(h[k + '.mjs'], k).toBeTruthy();
      expect(h[k + '-source-module.mjs'], k).toBeTruthy();
      expect(h['opendocument_' + k + '_bg.wasm'], k).toMatchObject({ t: 'wasm' });
    }
  });
  test('どの表示に渡すか: odt は Word、ods は Excel、odp は PowerPoint。ほかの OpenDocument は内蔵の読み取りのまま', () => {
    expect(OoxmlLib.odfLibKind('odt')).toBe('docx');
    expect(OoxmlLib.odfLibKind('ods')).toBe('xlsx');
    expect(OoxmlLib.odfLibKind('odp')).toBe('pptx');
    for (const k of ['odm', 'odg', 'odf', 'odc', 'odi', 'odb', '', null, undefined]) expect(OoxmlLib.odfLibKind(k as string)).toBeNull();
  });
  test('odf() は表示のオプションにそのまま渡せる形 ({ odt } など) を返し、違う種類は断る', async () => {
    vi.spyOn(OoxmlLib, 'loadScript').mockResolvedValue(undefined);
    const seen: string[] = [];
    vi.spyOn(OoxmlLib, 'url').mockImplementation(((name: string) => {
      seen.push(name);
      const k = name.replace('.mjs', '');
      return 'data:text/javascript,' + encodeURIComponent('export const ' + k + ' = { reader: ' + JSON.stringify(k) + ' };');
    }) as any);
    expect(await OoxmlLib.odf('ods')).toEqual({ ods: { reader: 'ods' } });
    expect(seen).toEqual(['ods.mjs']);
    await expect(OoxmlLib.odf('odg')).rejects.toThrow();
  });
  test('読みの本体は Worker から読むので data: URL で渡す (Blob URL にしない)', () => {
    const s = fs.readFileSync('src/app/formats/office/ooxml-lib.ts', 'utf8');
    expect(s).toMatch(/od\[tps\]-source-module/);
  });
  test('表示と印刷は、開いたときと同じ読みを渡す。odp は断られても内蔵の読み取りに戻る', () => {
    const v = fs.readFileSync('src/app/formats/office/office-view.ts', 'utf8');
    expect(v).toContain('OoxmlLib.odf(odf)');
    expect(v).toContain("libKind === 'pptx' && !legacy && !odf");
    expect(fs.readFileSync('src/app/shell/print.ts', 'utf8')).toContain('OoxmlLib.odf(od)');
  });
});
