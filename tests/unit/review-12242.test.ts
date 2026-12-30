// 【追加 0.12242】壊した図面 640 個を開く試しで見つけた 3 件。
//   1. 壊れた古い DWG (R12 以前) の知らせの種類が「中身の誤り」になる (前は種類が無く、画面に「ビューワの不具合かもしれません」と出た)
//   2. \0 の混じった P21・SFC で、背景色の属性を読む部品が止まらない
//   3. \0 の混じった文字が 1 つあっても、図面の文字を探す並びがずれない
import { describe, expect, test } from 'vitest';
import { DwgReader, DxfReader, SxfCheck } from '../../src/cad-engine/index';
import { collectTexts, findTexts } from '../../src/cad-engine/common/measure';
import { errorKind } from '../../src/common/errors';

const ascii = (s: string) => [...s].map(c => c.charCodeAt(0));

describe('壊れた古い DWG', () => {
  test('頭が短い R12 は中身の誤り (format) として知らせる', async () => {
    const short = new Uint8Array(64); short.set(ascii('AC1009'));
    const e = await DwgReader.parse(short.buffer, 's.dwg').then(() => null, x => x);
    expect(e).toBeTruthy();
    expect(String(e.message)).toContain('頭が短い');
    expect(errorKind(e)).toBe('format');
  });
  test('図形の節の位置が外を指す R12 も中身の誤り', async () => {
    const far = new Uint8Array(0x400); far.set(ascii('AC1009'));
    new DataView(far.buffer).setUint32(0x14, 0x7ffffff0, true); new DataView(far.buffer).setUint32(0x18, 0x7fffffff, true);
    const e = await DwgReader.parse(far.buffer, 'f.dwg').then(() => null, x => x);
    expect(e).toBeTruthy();
    expect(errorKind(e)).toBe('format');
  });
});

describe('\\0 の混じった SXF の属性', () => {
  test('$$ATRU$$ の近くに \\0 があっても止まらない。前にある背景色は読める', () => {
    expect(SxfCheck.backgroundNote("sfig_org_feature('$$ATRU$$50$$写し$$画\0\0\0像$$R0001.TIF$$STR','3')")).toBeNull();
    expect(SxfCheck.backgroundNote("$$ATRU$$1\0x")).toBeNull();
    expect(SxfCheck.backgroundNote("$$ATRU$$1$$背景色$$色$$0_0_0\0ab $$ATRU$$2$$x\0y")!.text).toContain('黒 (0, 0, 0)');
  });
});

describe('\\0 の混じった文字', () => {
  test('後ろの文字がずれず、探して当たる', async () => {
    const text = (x: number, s: string) => ['0', 'TEXT', '8', '0', '10', String(x), '20', '0', '40', '2', '1', s];
    const dxf = ['0', 'SECTION', '2', 'ENTITIES', ...text(0, 'AB\0CD'), ...text(10, 'second'), ...text(20, 'third'), '0', 'ENDSEC', '0', 'EOF', ''].join('\n');
    const doc = await DxfReader.parse(new TextEncoder().encode(dxf).buffer, 'a.dxf');
    const t = collectTexts([{ ents: doc.entities() }], 1000);
    expect(t.map(x => [x.text, x.x])).toEqual([['AB CD', 0], ['second', 10], ['third', 20]]);
    expect(findTexts(t, 'third').map(x => x.x)).toEqual([20]);
  });
});
