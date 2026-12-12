// 0.2545 SXF: 読まなかったフィーチャを図面確認に出す (zumen の診断と同じ考え)・P21 の文字のフォントの名前 (EXTERNALLY_DEFINED_TEXT_FONT)
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, test } from 'vitest';
import { CadInsert, CadText, DocumentPostProcessor, P21Reader, SfcReader } from '../../src/cad-engine/index';

const enc = (s: string) => { const u = new TextEncoder().encode(s); return u.buffer.slice(u.byteOffset, u.byteOffset + u.byteLength) as ArrayBuffer; };
const F = (n: number, s: string) => `/*SXF\n#${n} = ${s}\nSXF*/\n`;
const HEAD = "﻿ISO-10303-21;\nHEADER;\nFILE_DESCRIPTION(('SCADEC level2 feature_mode'),'2;1');\nFILE_NAME('a.sfc','2026-12-4T0:0:0',(''),(''),'SCADEC_API_Ver3.30$$3.1','t','');\nFILE_SCHEMA(('ASSOCIATIVE_DRAUGHTING'));\nENDSEC;\nDATA;\n";
const sfc = (body: string): Promise<any> => SfcReader.parse(enc(HEAD + body + "\nENDSEC;\nEND-ISO-10303-21;\n"), 'a.sfc');
const SHEET = F(20, "layer_feature(\\'D-STR\\','1')") + F(30, "drawing_sheet_feature(\\'s\\','3','1','420','297')");

describe('読まなかった記述', () => {
  test('知らないフィーチャを名前と数で出す', async () => {
    const doc = await sfc(F(10, "foo_feature('1')") + F(11, "foo_feature('2')") + F(12, "bar_feature('1')") + SHEET);
    const n = doc._sxfCheck.find((x: any) => x.item === '読まなかった記述');
    expect(n.text).toContain('foo_feature 2 個');
    expect(n.text).toContain('bar_feature 1 個');
  });
  test('既定義の色・線種の宣言は数えない', async () => {
    const doc = await sfc(F(10, "pre_defined_colour_feature(\\'red\\')") + F(11, "pre_defined_font_feature(\\'continuous\\')") + SHEET);
    expect(doc._sxfCheck.some((x: any) => x.item === '読まなかった記述')).toBe(false);
  });
});

const DIR = process.env.QD_SXF_SAMPLES || '';
const rd = (p: string) => { const u = fs.readFileSync(p); return u.buffer.slice(u.byteOffset, u.byteOffset + u.byteLength) as ArrayBuffer; };
const flat = (doc: any): any[] => { const out: any[] = []; const walk = (es: any[], d: number) => { for (const e of es) { if (e instanceof CadInsert) { const b = doc.blocks()[e.blockName()]; if (b && d < 8) walk(DocumentPostProcessor.transformInsertEntities(e, b, doc.blocks(), 0), d + 1); } else out.push(e); } }; walk(doc.entities(), 0); return out; };
describe.skipIf(!(DIR && fs.existsSync(path.join(DIR, 'D1GA003ZP21'))))('見本', () => {
  test('P21 の文字のフォントの名前が SFC と同じ', async () => {
    const s = flat(await SfcReader.parse(rd(path.join(DIR, 'D1GA003ZSFC', 'D1GA003Z.SFC')), 'a.SFC')).filter(e => e instanceof CadText);
    const p = flat(await P21Reader.parse(rd(path.join(DIR, 'D1GA003ZP21', 'D1GA003Z.P21')), 'a.P21')).filter(e => e instanceof CadText);
    const fonts = (es: any[]) => [...new Set(es.map(e => e.style))].sort();
    expect(fonts(p)).toEqual(fonts(s));
    expect(fonts(p)).toContain('ＭＳ ゴシック');
  }, 60000);
  test('見本 20 図面の SFC に読まなかった記述は無い', async () => {
    for (const d of fs.readdirSync(DIR).filter(x => x.endsWith('SFC'))) {
      const n = d.slice(0, -3);
      const doc = await SfcReader.parse(rd(path.join(DIR, d, n + '.SFC')), n + '.SFC');
      expect(doc._sxfCheck.filter((x: any) => x.item === '読まなかった記述'), n).toEqual([]);
    }
  }, 300000);
});
