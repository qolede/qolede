// @vitest-environment happy-dom
// 【追加 0.9915】xlsx のシートの中身の読み (行・セル・列・結合・リンク・表示・セルの中の書式付き文字) を rust/kernels/src/xlsx.rs の xlsx_sheet にした。
// 結果が 0.9914 の TypeScript (tests/unit/ref/xlsx-ts.ts に凍結。大きなシートの塊の読み・文字のまま読む道を含む) と同じになるかを、作ったシート
// (tests/unit/xlsx-gen.ts の sheetGen) で、小さなシートの読み方と大きなシートの読み方 (塊に分ける) の両方で比べる。回数は KERNELS_FUZZ。
// 名前空間の付いた形・壊したものは Chromium で比べた (wasm-kernels-9914 の書き出しを参照)
import { describe, expect, test } from 'vitest';
import { defaultXf, readXlsxSheet } from '../../src/office-core/ooxml/xlsx';
import { parseTheme } from '../../src/office-core/common/prelude';
import * as Ref from './ref/xlsx-ts';
import { patchHappyDom, plain, sheetGen, zipOf } from './xlsx-gen';
import { XLSX_SHEET_SPLIT_BYTES } from '../../src/common/limits';

const N = Number(process.env.KERNELS_FUZZ || 300);
patchHappyDom();
const sst = [{ text: 'い' }, { text: 'ろ', runs: [{ text: 'ろ', font: null }] }, { text: '' }, { text: 'は&' }];
const styles = { xfs: [defaultXf(), defaultXf(), defaultXf()], defaultFont: { name: 'x', sz: 11 }, indexed: [null, '#123456'] as (string | null)[] };

export async function sheetOf(read: typeof readXlsxSheet, g: { sheet: string; rels: string | null }, big: boolean, fix: boolean): Promise<string> {
  const parts: Record<string, string> = { 'xl/worksheets/sheet1.xml': g.sheet };
  if (g.rels !== null) parts['xl/worksheets/_rels/sheet1.xml.rels'] = g.rels;
  const z = zipOf(parts, fix);
  if (big) z.size = () => XLSX_SHEET_SPLIT_BYTES + 1;
  try { return JSON.stringify(plain(await read(z, 'xl/worksheets/sheet1.xml', sst as never, parseTheme(null), styles, { get: async () => null }, false))); }
  catch (e) { return 'err:' + String(e); }
}

describe('xlsx のシートの読みを rust/kernels に (0.9915)', () => {
  test('作ったシートで 0.9914 の TypeScript と同じ (小さなシートの読み方・塊に分ける読み方)', async () => {
    const ex: string[] = [];
    let errs = 0;
    for (let i = 0; i < N; i++) {
      const g = sheetGen(9845 + i);
      for (const big of [false, true]) {
        const a = await sheetOf(Ref.readXlsxSheet, g, big, true), b = await sheetOf(readXlsxSheet, g, big, true);
        if (a.startsWith('err:')) errs++;
        if (a !== b && ex.length < 3) { let k = 0; while (a[k] === b[k]) k++; ex.push('i=' + i + ' big=' + big + ' ' + a.slice(Math.max(0, k - 200), k + 200) + '\n≠\n' + b.slice(Math.max(0, k - 200), k + 200)); }
      }
    }
    expect(ex).toEqual([]);
    expect(errs).toBeLessThan(N / 2);
  });
  test('大きなシート (塊が 3 つ、途中が壊れたものも)', async () => {
    const g = sheetGen(1, false, 45000);
    expect(g.sheet.length).toBeGreaterThan(2_000_000);
    const i = g.sheet.indexOf('</row>', 1_500_000);
    for (const t of [g.sheet, g.sheet.slice(0, i) + '<c><x></row>' + g.sheet.slice(i + 6)]) {
      const h = { sheet: t, rels: g.rels };
      const a = await sheetOf(Ref.readXlsxSheet, h, true, true), b = await sheetOf(readXlsxSheet, h, true, true);
      expect(b.length).toBe(a.length);
      expect(b === a).toBe(true);
    }
  }, 60000);
});
