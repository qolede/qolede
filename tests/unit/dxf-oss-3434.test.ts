// 【追加 0.3434】DXF の OSS との突き合わせ (dxf-oss-1212) の I1〜I6: MTEXT の組み版 (折り返し・段組み・揃え・タブ・字ごとの書式・スタイルの幅係数)
import { describe, expect, test } from 'vitest';
import fs from 'node:fs';
import { CadMtext, DxfReader, decodeCadTextCodes, layoutMtext, parseMtext } from '../../src/cad-engine/index';
import type { MtLayoutOpts, MtStyle } from '../../src/cad-engine/index';

// 字の幅: 半角は高さ × 0.5、全角は高さ × 1 (試験を読みやすくするため)
const measure = (s: string, st: MtStyle, hAbs: number) => Array.from(s).reduce((a, ch) => a + (ch.charCodeAt(0) > 0x2e80 ? 1 : 0.5), 0) * hAbs * st.wf;
const lay = (raw: string, o: Partial<MtLayoutOpts> = {}) => layoutMtext(parseMtext(raw, decodeCadTextCodes, undefined, 1), { h: 1, width: 0, spacing: 1.2, hAlign: 1, measure, ...o });
/** 行ごとの字 (y で分ける) */
const rows = (l: ReturnType<typeof lay>) => {
  const m = new Map<number, string>();
  for (const p of [...l.items].sort((a, b) => a.y - b.y || a.x - b.x)) {
    const k = Math.round(p.y * 1000);
    m.set(k, (m.get(k) ?? '') + (p.it.k === 'text' ? p.it.s : '[s]'));
  }
  return [...m.values()].map(s => s.trim());
};
const enc = (s: string) => new TextEncoder().encode(s).buffer as ArrayBuffer;
async function mtexts(body: string, tables = '') {
  const src = (tables ? `0\nSECTION\n2\nTABLES\n${tables}0\nENDSEC\n` : '') + `0\nSECTION\n2\nENTITIES\n${body}0\nENDSEC\n0\nEOF\n`;
  const doc: any = await DxfReader.parse(enc(src), 'a.dxf');
  return doc.entities().filter((e: any) => e instanceof CadMtext) as CadMtext[];
}

describe('I1 折り返し', () => {
  test('英数字は空白で折る', () => {
    expect(rows(lay('aaaa bbbb cccc', { width: 3 }))).toEqual(['aaaa', 'bbbb', 'cccc']);
  });
  test('日本語は字の間で折り、行頭に句読点を置かない', () => {
    expect(rows(lay('あいう、えお', { width: 3 }))).toEqual(['あい', 'う、え', 'お']);
  });
  test('幅より長い語は字の間で折る', () => {
    expect(rows(lay('abcdefgh', { width: 2 }))).toEqual(['abcd', 'efgh']);
  });
  test('幅 0 は折らない。\\P で次の段落', () => {
    const l = lay('aaaa bbbb\\Pcc');
    expect(rows(l)).toEqual(['aaaa bbbb', 'cc']);
    expect(l.lines).toBe(2);
  });
  test('境界の数 (bounds) も折り返した行で数える', async () => {
    const [m] = await mtexts('0\nMTEXT\n8\n0\n10\n0\n20\n0\n40\n1\n41\n3\n71\n1\n1\naaaa bbbb cccc dddd\n');
    const b: any = m.bounds();
    expect(b.maxY - b.minY).toBeGreaterThan(3);
  });
});
describe('I2 段組み', () => {
  test('段の高さで次の段へ、段の x は段の幅 + 間', () => {
    const l = lay('a\\Pb\\Pc\\Pd', { columns: { type: 2, count: 2, width: 4, gutter: 1, heights: [2.5], auto: false } });
    const xs = [...new Set(l.items.map(p => p.x))].sort((a, b) => a - b);
    expect(xs).toEqual([0, 5]);
  });
  test('\\N は次の段', () => {
    const l = lay('a\\Nb', { columns: { type: 2, count: 2, width: 4, gutter: 1, heights: [], auto: false } });
    expect(l.items.map(p => [p.it.k === 'text' ? p.it.s : '', p.x])).toEqual([['a', 0], ['b', 5]]);
  });
  test('R2007 の段組みの欄 (75〜79・48・49・50) を読む', async () => {
    const [m] = await mtexts('0\nMTEXT\n8\n0\n10\n0\n20\n0\n40\n1\n41\n4\n46\n10\n71\n1\n1\na\\Nb\n75\n2\n76\n2\n78\n0\n79\n0\n48\n4\n49\n1\n50\n2\n50\n3\n50\n4\n');
    expect(m.cols).toMatchObject({ type: 2, count: 2, width: 4, gutter: 1, heights: [3, 4] });
    expect(m.rotation()).toBe(0);
  });
  test('R2018 の埋め込みの物 (101) の段組みを読む', async () => {
    const [m] = await mtexts('0\nMTEXT\n8\n0\n10\n0\n20\n0\n40\n1\n41\n20\n46\n100\n71\n1\n1\nabc\n101\nEmbedded Object\n70\n1\n10\n1\n20\n0\n11\n0\n21\n0\n40\n20\n41\n100\n71\n1\n72\n3\n44\n20\n45\n1\n73\n0\n74\n0\n');
    expect(m.cols).toMatchObject({ type: 1, count: 3, width: 20, gutter: 1 });
    expect(m.rotation()).toBe(0);
  });
  test('続きの段を別の MTEXT に分けた段組み (ACAD_MTEXT_COLUMNS) は、どちらも段の幅で折る', async () => {
    const x = '1001\nACAD\n1000\nACAD_MTEXT_COLUMN_INFO_BEGIN\n1070\n75\n1070\n1\n1070\n76\n1070\n2\n1070\n48\n1040\n5\n1070\n49\n1040\n1\n1000\nACAD_MTEXT_COLUMN_INFO_END\n1000\nACAD_MTEXT_COLUMNS_BEGIN\n1070\n47\n1070\n2\n1005\nA1\n1000\nACAD_MTEXT_COLUMNS_END\n';
    const ms = await mtexts('0\nMTEXT\n5\nA0\n8\n0\n10\n0\n20\n0\n40\n1\n41\n11\n71\n1\n1\nabc\n' + x + '0\nMTEXT\n5\nA1\n8\n0\n10\n6\n20\n0\n40\n1\n41\n11\n71\n1\n1\ndef\n');
    expect(ms.map(m => [m.refW, !!m.cols])).toEqual([[5, false], [5, false]]);
  });
  test('R2000 の拡張データ ACAD_MTEXT_COLUMN_INFO を読む', async () => {
    const x = '1001\nACAD\n1000\nACAD_MTEXT_COLUMN_INFO_BEGIN\n1070\n75\n1070\n2\n1070\n79\n1070\n0\n1070\n76\n1070\n3\n1070\n78\n1070\n0\n1070\n48\n1040\n5\n1070\n49\n1040\n0.5\n1070\n50\n1070\n2\n1040\n6\n1040\n7\n1000\nACAD_MTEXT_COLUMN_INFO_END\n';
    const [m] = await mtexts('0\nMTEXT\n8\n0\n10\n0\n20\n0\n40\n1\n41\n5\n71\n1\n1\nabc\n' + x);
    expect(m.cols).toMatchObject({ type: 2, count: 3, width: 5, gutter: 0.5, heights: [6, 7] });
  });
});
describe('I3 揃え・字下げ・タブ', () => {
  test('\\pqc は中・\\pqr は右に寄せる', () => {
    const c = lay('\\pqc;ab', { width: 4 }), r = lay('\\pqr;ab', { width: 4 });
    expect(c.items[0].x).toBeCloseTo(1.5);
    expect(r.items[0].x).toBeCloseTo(3);
  });
  test('1 行目の字下げと左の字下げ (\\pi・\\pl)', () => {
    const l = lay('\\pi-1,l2;aaaa bbbb', { width: 5 });
    expect(l.items.filter(p => p.it.k === 'text' && p.it.s.trim()).map(p => p.x)).toEqual([1, 2]);
  });
  test('タブは \\pt の位置へ、無ければ高さ × 4 ごと', () => {
    expect(lay('a\tb').items.map(p => p.x).at(-1)).toBeCloseTo(4);
    expect(lay('\\pt3;a\tb').items.map(p => p.x).at(-1)).toBeCloseTo(3);
  });
});
describe('I4・I5 字ごとの書式と積み上げ', () => {
  test('色・高さの書式は並びごとに持つ', () => {
    const l = lay('a{\\C1;\\H2x;b}c');
    const b = l.items.find(p => p.it.k === 'text' && p.it.s === 'b')!;
    expect(b.it.st.aci).toBe(1);
    expect(b.it.st.h).toBe(2);
  });
  test('行の高さは一番高い字', () => {
    const l = lay('a{\\H3x;b}\\Pc');
    const ys = l.items.map(p => p.y);
    expect(ys[0]).toBeCloseTo(3);
    expect(Math.max(...ys)).toBeCloseTo(3 * 1.2 + 1);   // 行送りは上の行の高さ × 1.2、次の行はその下に自分の高さ
  });
  test('積み上げは 1 つの並びとして置く', () => {
    const l = lay('x\\S1/2;y');
    expect(l.items.map(p => p.it.k)).toEqual(['text', 'stack', 'text']);
  });
});
describe('I6 文字スタイルの幅係数・斜体', () => {
  test('STYLE の 41・50 を MTEXT に渡す', async () => {
    const st = '0\nTABLE\n2\nSTYLE\n0\nSTYLE\n2\nNARROW\n70\n0\n40\n0\n41\n0.7\n50\n15\n0\nENDTAB\n';
    const [m] = await mtexts('0\nMTEXT\n8\n0\n10\n0\n20\n0\n40\n1\n7\nNarrow\n71\n1\n1\nabc\n', st);
    expect(m.styleWf).toBeCloseTo(0.7);
    expect(m.styleObl).toBeCloseTo(15);
  });
});
describe('裏から見た MTEXT', () => {
  test('押し出し (0,0,-1) は back、範囲は位置の上へ伸びる', async () => {
    const [m] = await mtexts('0\nMTEXT\n8\n0\n10\n0\n20\n0\n40\n1\n71\n1\n1\na\\Pb\n210\n0\n220\n0\n230\n-1\n');
    expect(m.back).toBe(true);
    const b: any = m.bounds();
    expect(b.minY).toBeCloseTo(0);
    expect(b.maxY).toBeGreaterThan(1);
  });
});
test('描く側は組み版を使う', () => {
  const src = fs.readFileSync('src/app/formats/cad/cad-renderer.ts', 'utf8');
  expect(src).toContain('_paintMtext(ent, layerColor)');
  expect(src).toContain('layoutMtext(');
});
test('MTEXT の中の %%u・%%o・%%k は下線・上線・取り消し線の切り替え (%%% は % の字)', () => {
  const [p] = parseMtext('a%%ub%%uc%%%d', decodeCadTextCodes);
  expect(p.items.map(it => (it.k === 'text' ? [it.s, it.st.ul] : null))).toEqual([['a', false], ['b', true], ['c%d', false]]);
});
