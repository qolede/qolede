// @vitest-environment happy-dom
// 【追加 0.1106】表示用ライブラリ (@silurus/ooxml) に、使う側が渡す部品 (数式・新しいグラフ・3-D・地図・TIFF) と地域の書式を渡す
import fs from 'node:fs';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { OOXML_EXTRAS, OoxmlLib } from '../../src/app/formats/office/ooxml-lib';

afterEach(() => { vi.restoreAllMocks(); OoxmlLib.extrasP = null; });

describe('渡す部品と地域の書式', () => {
  test('部品の一覧は 5 つ', () => {
    expect(OOXML_EXTRAS.map(([k]) => k)).toEqual(['math', 'chartEx', 'threeD', 'regionMap', 'tiff']);
  });
  test('baseOptions は日本の書式と、読めた部品を渡す。読めない部品があっても、ほかは渡す', async () => {
    vi.spyOn(OoxmlLib, 'loadScript').mockResolvedValue(undefined);
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(OoxmlLib, 'url').mockImplementation(((name: string) => {
      if (name === 'three-d.mjs') throw new Error('読めない');
      return 'data:text/javascript,' + encodeURIComponent('export const ' + OOXML_EXTRAS.find(([, p]) => p === name)![0] + ' = { part: ' + JSON.stringify(name) + ' };');
    }) as any);
    const o = await OoxmlLib.baseOptions();
    expect(o.cjkFallback).toBe('jp');
    expect(o.regionalFormat).toBe('ja-JP');
    expect(Object.keys(o).sort()).toEqual(['chartEx', 'cjkFallback', 'math', 'regionMap', 'regionalFormat', 'tiff']);
    expect((o.math as { part: string }).part).toBe('math.mjs');
  });
  test('表示・印刷・縮小画像は同じオプションを使い、0.91 で無くなった useGoogleFonts を渡さない', () => {
    for (const f of ['src/app/formats/office/office-view.ts', 'src/app/shell/print.ts', 'src/app/shell/thumbnails.ts']) {
      const s = fs.readFileSync(f, 'utf8');
      expect(s, f).toContain('OoxmlLib.baseOptions()');
      expect(s, f).not.toMatch(/useGoogleFonts\s*:/);
      expect(s, f).not.toMatch(/\{ cjkFallback: 'jp' \}/);
    }
  });
});
