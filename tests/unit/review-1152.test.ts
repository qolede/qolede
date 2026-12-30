// @vitest-environment happy-dom
// 【追加 0.1152】13 回目のコード全体レビュー (0.1151 が対象) の直しの試験。採否は docs/changes/1152.md
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, test } from 'vitest';
import { Dml } from '../../src/office-core/dml/render';
import { p21DecodeStepString, p21Unquote } from '../../src/cad-engine/sxf/p21-text';
import { P21Reader } from '../../src/cad-engine/sxf/p21';
import { SxfFeatureParser } from '../../src/cad-engine/sxf/sfc';
import { CadMtext, CadText, mtextEscapes, mtextUnescape } from '../../src/cad-engine/common/model';

const ROOT = path.resolve(__dirname, '../..');
const read = (p: string) => fs.readFileSync(path.join(ROOT, p), 'utf8');
const B = '\\';
const W = 'http://schemas.microsoft.com/office/word/2010/wordprocessingShape';

describe('R1 Word の文字枠の中身を描き終えるまで待つ', () => {
  test('Dml.render は renderTxbx の終わりを待ってから返す (0.1151 は待たずに返した)', async () => {
    const doc = new DOMParser().parseFromString(`<wps:wsp xmlns:wps="${W}"><wps:txbx><w:txbxContent xmlns:w="w"/></wps:txbx></wps:wsp>`, 'application/xml');
    let done = false;
    const ctx = {
      theme: { colors: {}, fonts: {} }, rels: new Map(), media: null,
      renderTxbx: async (host: HTMLElement) => { await new Promise(r => setTimeout(r, 30)); host.textContent = '箱の文'; done = true; },
    } as unknown as Parameters<typeof Dml.render>[2];
    const el = await Dml.render(doc.documentElement, { x: 0, y: 0, w: 100, h: 50 }, ctx);
    expect(done).toBe(true);
    expect(el!.textContent).toContain('箱の文');
  });
  test('VML の文字枠 (page-flow) も待つ', () => {
    const pf = read('src/office-core/common/page-flow.ts');
    expect(pf).toMatch(/async renderTxbx\(/);
    expect(pf).toMatch(/await this\.renderTxbx\(t, content, ctx\)/);
    expect(pf).toMatch(/await this\.renderBlocks\(content, sub\)/);
    expect(read('src/office-core/dml/render.ts')).toMatch(/await fillImage\(pic, fill\.blip/);
  });
});

describe('R2 P21 の文字の ISO 10303-21 の符号', () => {
  test('\\\\ は \\ 1 字 (国交省の見本の寸法の文字)', () => {
    expect(P21Reader.unquote("'2@1000" + B + B + "X=2000'")).toBe('2@1000' + B + 'X=2000');
    expect(P21Reader.unquote("'C:" + B + B + 'data' + B + B + "'")).toBe('C:' + B + 'data' + B);
    // \\ の後ろの X2 は符号ではない
    expect(P21Reader.unquote("'" + B + B + 'X2' + B + B + "'")).toBe(B + 'X2' + B);
    expect(P21Reader.decodeStepString(B + 'X2' + B + '56F3' + B + 'X0' + B + B + B)).toBe('図' + B);
  });
  test('\\S\\ は文字の番号 + 128、\\PA\\ の印は消す', () => {
    expect(P21Reader.unquote("'" + B + 'PA' + B + 'caf' + B + 'S' + B + "i'")).toBe('café');
  });
  test('SFC (iso なし) と今までの呼び方は変えない', () => {
    expect(p21DecodeStepString('a' + B + B + 'b')).toBe('a' + B + B + 'b');
    expect(p21Unquote("'" + B + 'X2' + B + '56F3' + B + 'X0' + B + "'")).toBe('図');
    expect(SxfFeatureParser.unquote("'" + B + "'寸法表" + B + "''")).toBe('寸法表');
  });
});

describe('R3 MTEXT の \\\\・\\{・\\} を書式より先に読む', () => {
  const mt = (s: string) => { const m = Object.create(CadMtext.prototype); m.txt = s; return m.plainText(); };
  const tx = (s: string) => { const m = Object.create(CadText.prototype); m.txt = s; return m.plainText(); };
  test('\\\\ の後ろの P・H…;・L・S…;・U+ は書式でない', () => {
    expect(mt('C:' + B + B + 'Plan' + B + B + 'data')).toBe('C:' + B + 'Plan' + B + 'data');
    expect(mt(B + B + 'Hello;')).toBe(B + 'Hello;');
    expect(mt(B + B + 'L')).toBe(B + 'L');
    expect(mt(B + B + 'S1^2;')).toBe(B + 'S1^2;');
    expect(mt(B + B + 'U+0041')).toBe(B + 'U+0041');
    expect(tx('C:' + B + B + 'Plan')).toBe('C:' + B + 'Plan');
  });
  test('\\{ \\} は括弧の字。書式はこれまでどおり外す', () => {
    expect(mt(B + '{括弧' + B + '}')).toBe('{括弧}');
    expect(mt('{' + B + 'fArial|b0;太字}の文' + B + 'P次')).toBe('太字の文\n次');
    expect(mt(B + 'S1^2;')).toBe('1/2');
    expect(mt('単価' + B + B + '1,500')).toBe('単価' + B + '1,500');
    expect(mtextUnescape(mtextEscapes('a' + B + B + B + '{'))).toBe('a' + B + '{');
  });
  test('DXF の MTEXT を読む所も \\\\P を改行にしない', () => {
    expect(read('src/cad-engine/dxf.ts')).toContain("txt.replace(/\\\\\\\\|\\\\P/g, m => (m === '\\\\P' ? '\\n' : m))");
  });
});
