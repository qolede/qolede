// 0.2541 SXF を OSS (zumen・bdf・ezpzfile-cad ほか) と比べて見つけた、SFC の文字の読み取りの誤りの試験。
// E1 \'…\' の中の ' と \' (閉じは後に空白と「,」か「)」が続くときだけ)、E2 \\ は \ (SFC 編 1-1(3))、E3 BOM の無い UTF-8
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, test } from 'vitest';
import { CadInsert, CadText, DocumentPostProcessor, SfcReader } from '../../src/cad-engine/index';
import { p21ParamList } from '../../src/cad-engine/sxf/p21-text';

const enc = (s: string) => { const u = new TextEncoder().encode(s); return u.buffer.slice(u.byteOffset, u.byteOffset + u.byteLength) as ArrayBuffer; };
const F = (n: number, s: string) => `/*SXF\n#${n} = ${s}\nSXF*/\n`;
const HEAD = "ISO-10303-21;\nHEADER;\nFILE_DESCRIPTION(('SCADEC level2 feature_mode'),'2;1');\nFILE_NAME('a.sfc','2026-12-4T0:0:0',(''),(''),'SCADEC_API_Ver3.30$$3.1','t','');\nFILE_SCHEMA(('ASSOCIATIVE_DRAUGHTING'));\nENDSEC;\nDATA;\n";
const TAIL = "\nENDSEC;\nEND-ISO-10303-21;\n";
const SHEET = F(20, "layer_feature(\\'D-STR\\','1')") + F(30, "drawing_sheet_feature(\\'s\\','3','1','420','297')");
const txt = (s: string) => F(10, `text_string_feature('1','1','1',\\'${s}\\','10','20','3.5','7','0','0','0','1','1')`);
const texts = (doc: any) => doc.entities().filter((e: any) => e instanceof CadText);
const sfc = (body: string): Promise<any> => SfcReader.parse(enc('\uFEFF' + HEAD + body + TAIL), 'a.sfc');

describe('E1 \\\'…\\\' の中の引用符', () => {
  test('素の \' (分の印) があっても文字と後ろの引数は崩れない', async () => {
    const doc = await sfc(txt("33°41'24\"") + SHEET);
    const t = texts(doc);
    expect(t.map((e: any) => e.txt)).toEqual(["33°41'24\""]);
    expect([t[0].pos.x, t[0].pos.y]).toEqual([10, 20]);
  });
  test('文字の終わりの \' の直後の \\\' (D0PF002Z の 73°30\')', async () => {
    const doc = await sfc(txt("NO.XX+8.50  L 73°30'") + SHEET);
    expect(texts(doc).map((e: any) => e.txt)).toEqual(["NO.XX+8.50  L 73°30'"]);
  });
  test('中の , と ) は文字', async () => {
    const doc = await sfc(txt('x,y)z') + SHEET);
    expect(texts(doc).map((e: any) => e.txt)).toEqual(['x,y)z']);
  });
  test('閉じの \\\' は後に空白と , か ) が続くときだけ', () => {
    expect(p21ParamList("\\'a\\'b\\' , '1'", true)).toEqual(["'a\\'b'", "'1'"]);
    expect(p21ParamList("\\'a\\'  )", true)).toEqual(["'a'"]);
  });
  test('P21 の文字 (\'…\'、\'\' で \') は今までどおり', () => {
    expect(p21ParamList("'it''s','2'")).toEqual(["'it's'", "'2'"]);
  });
});

describe('E2 \\\\ は \\', () => {
  test('\\\\ を 1 字の \\ に戻す', async () => {
    const doc = await sfc(txt('C:\\\\D') + SHEET);
    expect(texts(doc).map((e: any) => e.txt)).toEqual(['C:\\D']);
  });
  test('重ねずに書いた単独の \\ はそのまま (D3GV002Z の 2@1000\\X=2000)', async () => {
    const doc = await sfc(txt('2@1000\\X=2000') + SHEET);
    expect(texts(doc).map((e: any) => e.txt)).toEqual(['2@1000\\X=2000']);
  });
});

describe('E3 文字コード', () => {
  test('BOM の無い UTF-8 の SFC', async () => {
    const doc = await SfcReader.parse(enc(HEAD + txt('寸法表') + SHEET + TAIL), 'a.sfc');
    expect(texts(doc).map((e: any) => e.txt)).toEqual(['寸法表']);
  });
  test('Shift_JIS の SFC は今までどおり (2 バイト目が 0x5C の「表」も)', async () => {
    const a = new TextEncoder().encode(HEAD + txt('@') + SHEET + TAIL);
    const at = a.indexOf(0x40);
    const u = new Uint8Array(a.length + 1);
    u.set(a.subarray(0, at)); u.set([0x95, 0x5C], at); u.set(a.subarray(at + 1), at + 2);   // 「表」= 95 5C
    const doc = await SfcReader.parse(u.buffer, 'a.sfc');
    expect(texts(doc).map((e: any) => e.txt)).toEqual(['表']);
  });
});

// 見本 (国土交通省の 20 図面) で SFC と P21 の文字が同じになる
const DIR = process.env.QD_SXF_SAMPLES || '';
const has = DIR && fs.existsSync(path.join(DIR, 'D2VP001ZSFC'));
const rd = (p: string) => { const u = fs.readFileSync(p); return u.buffer.slice(u.byteOffset, u.byteOffset + u.byteLength) as ArrayBuffer; };
const flat = (doc: any): any[] => { const out: any[] = []; const walk = (es: any[], d: number) => { for (const e of es) { if (e instanceof CadInsert) { const b = doc.blocks()[e.blockName()]; if (b && d < 8) walk(DocumentPostProcessor.transformInsertEntities(e, b, doc.blocks(), 0), d + 1); } else out.push(e); } }; walk(doc.entities(), 0); return out; };
describe.skipIf(!has)('見本', () => {
  test('D2VP001Z の角度の寸法の文字', async () => {
    const t = flat(await SfcReader.parse(rd(path.join(DIR, 'D2VP001ZSFC', 'D2VP001Z.SFC')), 'D2VP001Z.SFC')).filter(e => e instanceof CadText).map((e: any) => e.txt);
    expect(t).toContain("33°41'24\"");
    expect(t).toContain("15°0'49\"");
    expect(t).not.toContain('34340.384812');
  }, 60000);
});
