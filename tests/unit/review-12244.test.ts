// @vitest-environment happy-dom
// 【追加 0.12244】xlsx のシートを UTF-8 のバイトのまま部品に渡す道 (xlsx_sheet8) が、文字にしてから渡す道 (xlsx_sheet) と同じ結果になること。
// 頭の BOM・壊れた UTF-8・UTF-16 のシートも。大きなシートを塊に分ける所の探し方を変えたので、分けられない形 (行の並びの中の <!・<?、
// 2 つ目の <sheetData) も前の TypeScript (tests/unit/ref/xlsx-ts.ts) と比べる
import { describe, expect, test } from 'vitest';
import { countValueCells, defaultXf, readXlsxSheet } from '../../src/office-core/ooxml/xlsx';
import { decodeXmlBytes } from '../../src/common/text-encoding';
import { parseTheme } from '../../src/office-core/common/prelude';
import type { OfficeZip } from '../../src/office-core/common/prelude';
import * as Ref from './ref/xlsx-ts';
import { patchHappyDom, plain, sheetGen, zipOf } from './xlsx-gen';
import { XLSX_SHEET_SPLIT_BYTES } from '../../src/common/limits';

patchHappyDom();
const sst = [{ text: 'い' }, { text: 'ろ' }, { text: '' }, { text: 'は&' }];
const styles = { xfs: [defaultXf(), defaultXf(), defaultXf()], defaultFont: { name: 'x', sz: 11 }, indexed: null as (string | null)[] | null };
const PART = 'xl/worksheets/sheet1.xml';
/** バイトで持つ書庫の口。textOnly なら、バイトを返さず文字だけを返す (前の道) */
function zipBytes(u8: Uint8Array, textOnly: boolean, big = false): OfficeZip {
  const z = zipOf({ [PART]: '' }, true);
  z.bytes = async n => (!textOnly && n === PART ? u8 : null);
  z.text = async n => (n === PART ? decodeXmlBytes(u8) : null);
  z.size = () => (big ? XLSX_SHEET_SPLIT_BYTES + 1 : u8.length);
  return z;
}
async function out(z: OfficeZip, read: typeof readXlsxSheet = readXlsxSheet): Promise<string> {
  try { return JSON.stringify(plain(await read(z, PART, sst as never, parseTheme(null), styles, { get: async () => null }, false))); }
  catch (e) { return 'err:' + String(e); }
}
const enc = (s: string) => new TextEncoder().encode(s);
const cat = (...a: Uint8Array[]) => { const o = new Uint8Array(a.reduce((n, x) => n + x.length, 0)); let p = 0; for (const x of a) { o.set(x, p); p += x.length; } return o; };
const SHEET = '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>日本語 𠮷 &amp; x</t></is></c><c r="B1"><v>1.5</v></c></row><row r="2"><c r="A2" t="s"><v>3</v></c></row></sheetData><mergeCells><mergeCell ref="A1:B1"/></mergeCells></worksheet>';

describe('シートをバイトのまま渡す', () => {
  test('ふつうの UTF-8・宣言つき・頭の BOM つきで、文字にして渡すのと同じ', async () => {
    for (const u8 of [enc(SHEET), enc('<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n' + SHEET), cat(Uint8Array.of(0xef, 0xbb, 0xbf), enc(SHEET))]) {
      const a = await out(zipBytes(u8, true)), b = await out(zipBytes(u8, false));
      expect(a.startsWith('err:')).toBe(false);
      expect(a).toContain('日本語 𠮷 & x');
      expect(b).toBe(a);
    }
  });
  test('壊れた UTF-8 (字の途中で切れたバイト・単独の続きのバイト) でも同じ', async () => {
    const bad = cat(enc(SHEET.slice(0, SHEET.indexOf('日本語'))), Uint8Array.of(0xe6, 0x97, 0x80, 0xff, 0xe6, 0x97), enc(SHEET.slice(SHEET.indexOf(' 𠮷'))));
    const a = await out(zipBytes(bad, true)), b = await out(zipBytes(bad, false));
    expect(a).toContain('\ufffd');
    expect(b).toBe(a);
  });
  test('UTF-16 のシート (BOM つき) は今までどおり文字にして渡す', async () => {
    const s = '<?xml version="1.0" encoding="UTF-16"?>' + SHEET, u = new Uint8Array(2 + s.length * 2);
    u[0] = 0xff; u[1] = 0xfe;
    for (let i = 0; i < s.length; i++) { u[2 + i * 2] = s.charCodeAt(i) & 255; u[3 + i * 2] = s.charCodeAt(i) >> 8; }
    const a = await out(zipBytes(u, true)), b = await out(zipBytes(u, false));
    expect(a).toContain('日本語 𠮷 & x');
    expect(b).toBe(a);
  });
  test('乱したシート 60 枚 (小さな読み方・塊に分ける読み方) で同じ', async () => {
    for (let i = 0; i < 60; i++) {
      const u8 = enc(sheetGen(12244 + i).sheet);
      for (const big of [false, true]) expect(await out(zipBytes(u8, false, big)), 'i=' + i + ' big=' + big).toBe(await out(zipBytes(u8, true, big)));
    }
  });
});

describe('大きなシートを塊に分ける所の探し方', () => {
  test('行の並びの中の注釈・処理命令、2 つ目の sheetData、閉じの無いものは、前の TypeScript と同じ結果', async () => {
    const g = sheetGen(7, false, 3000).sheet;
    const i = g.indexOf('</row>', g.length >> 1) + 6, e = g.indexOf('</sheetData>');
    const cases = [g, g.slice(0, i) + '<!-- 注釈 -->' + g.slice(i), g.slice(0, i) + '<?pi x?>' + g.slice(i), g.slice(0, e + 12) + '<sheetData/>' + g.slice(e + 12),
      g.slice(0, i) + '<sheetData>' + g.slice(i), g.slice(0, e) + g.slice(e + 12), g.slice(0, e) + '<' + g.slice(e), g.slice(0, e) + '<!' + g.slice(e)];
    for (const [k, t] of cases.entries()) {
      const a = await out(Object.assign(zipOf({ [PART]: t }, true), { size: () => XLSX_SHEET_SPLIT_BYTES + 1 }), Ref.readXlsxSheet as never);
      const b = await out(zipBytes(enc(t), false, true));
      expect(b === a, 'case ' + k + ' ' + a.slice(0, 80) + ' / ' + b.slice(0, 80)).toBe(true);
    }
  }, 60000);
});

describe('値のあるセルを数える', () => {
  test('<v> と <is> だけを数え、端で切れたものは数えない (前と同じ)', () => {
    expect(countValueCells(enc('<c><v>1</v></c><c><is><t>a</t></is></c><c><v/></c><vx>'))).toBe(2);
    expect(countValueCells(enc('<v>'))).toBe(0);
    expect(countValueCells(enc('<v>1'))).toBe(1);
    expect(countValueCells(enc('<is>'))).toBe(1);
    expect(countValueCells(enc('<is'))).toBe(0);
    expect(countValueCells(enc(''))).toBe(0);
  });
});
