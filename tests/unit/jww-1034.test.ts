// 【追加 0.1034】JWW の見出しの線種 (ビットの形・SXF 対応線種) と、線色ごとのプリンタ出力の線幅。ezjww (MIT) の読み方と同じ。
import fs from 'node:fs';
import path from 'node:path';
import { JwwReader as JwwRef } from './ref/jww-9851-ts'
import { describe, expect, test } from 'vitest';
import { JwwReader } from '../../src/cad-engine/jww/reader';
import { base, buf, dw, fullHeader, line, newClass, w } from './jww-make';

const all = (doc: any) => [...(doc._paperLayouts?.length ? doc._paperLayouts.flatMap((p: any) => p.entitiesArr) : doc._entities)];
const r6 = (a: number[]) => a.map(v => Math.round(v * 1e6) / 1e6);

describe('線種のビットの形', () => {
  test('点線 (0x99999999・4 ビット・プリンタのピッチ 5): 線 2 ビット・空き 2 ビット、1 ビットは 5/32 mm', () => {
    expect(r6((JwwRef as any).patternMm({ pattern: 0x99999999, unit: 4, pitch: 5, printerPitch: 5 }))).toEqual([0.3125, -0.3125]);
  });
  test('一点鎖線は一番長い線を先頭にする (単位の切れ目をまたぐ線は 1 本)', () => {
    // 単位の始まりと終わりにまたがる長い線が 1 本になり、先頭に来て、合計が 32 ビットになることを確かめる
    const p = 0xFFCCFFFF >>> 0;
    const mm = (JwwRef as any).patternMm({ pattern: p, unit: 32, pitch: 10, printerPitch: 32 });
    expect(mm[0]).toBe(Math.max(...mm));
    expect(mm.reduce((a, v) => a + Math.abs(v), 0)).toBe(32);
    expect(mm.length % 2).toBe(0);
  });
  test('実線・空きだけ・ピッチ 0・単位のおかしいものは空', () => {
    expect((JwwRef as any).patternMm({ pattern: 0xFFFFFFFF, unit: 32, pitch: 1, printerPitch: 1 })).toEqual([]);
    expect((JwwRef as any).patternMm({ pattern: 0, unit: 8, pitch: 1, printerPitch: 1 })).toEqual([]);
    expect((JwwRef as any).patternMm({ pattern: 0x0F, unit: 8, pitch: 1, printerPitch: 0 })).toEqual([]);
    expect((JwwRef as any).patternMm({ pattern: 0x0F, unit: 33, pitch: 1, printerPitch: 1 })).toEqual([]);
  });
});

describe('見出しの線種と線幅で描く', () => {
  const drawing = (h: number[], bases: number[][]) => buf([...h, ...w(bases.length), ...newClass('CDataSen'), ...line(0, 0, 10, 10, bases[0]),
    ...bases.slice(1).flatMap(b => [...w(0x8001), ...line(0, 0, 10, 10, b)]), ...w(0), ...dw(0)]);
  test('線種 2 は見出しの形、SXF 対応線種 32 (dashed) は決まった模様', async () => {
    const h = fullHeader({ lineTypes: { 2: [0x99999999, 4, 5, 5] }, sxf: { 32: { name: 'dashed', mm: [6, 1.5] } } });
    const doc: any = await JwwReader.parse(drawing(h, [base({ style: 2 }), base({ style: 32 }), base({ style: 33 })]));
    const ents = all(doc);
    expect(ents.map((e: any) => e._props.lineTypeName)).toEqual(['JWW_DOT1', 'JWW_SXF2', 'JWW_SXF3']);   // 【変更 0.14351】31〜46 はファイルの値を使わない
    expect(r6(doc._lineTypes.JWW_DOT1)).toEqual([0.3125, -0.3125]);
    expect(doc._lineTypes.JWW_SXF2).toEqual([6.09375, -1.40625]);   // プリンタのピッチ 15 ÷ 32 mm × 13・3 ビット
    expect(doc._lineTypes.JWW_CHAIN1).toEqual([6.0, -1.0, 0.5, -1.0]);   // 見出しに形の無いものは今までの形
  });
  test('1/100mm 単位の図面は線色の線幅 ÷ 100 mm', async () => {
    const h = fullHeader({ maxDraw: -101, pens: [0, 13, 18, 25, 35, 50, 70, 100, 40, 13], extPens: { 1: 30 } });
    const doc: any = await JwwReader.parse(drawing(h, [base({ color: 2 }), base({ color: 7 }), base({ color: 101 })]));
    expect(all(doc).map((e: any) => e._props.lineWeightMm)).toEqual([0.18, 1, 0.3]);
  });
  test('ドットの図面は記録した dpi で換算する (300 dpi で 2 ドット = 0.169 mm)', async () => {
    const h = fullHeader({ pens: [1, 1, 2, 3, 4, 5, 6, 7, 8, 1], dpiFlag: 10 });
    const doc: any = await JwwReader.parse(drawing(h, [base({ color: 2 }), base({ color: 8 })]));
    expect(r6(all(doc).map((e: any) => e._props.lineWeightMm))).toEqual(r6([2 * 25.4 / 300, 8 * 25.4 / 300]));
  });
  test('dpi の分からないドットの図面は今までの太さ', async () => {
    const h = fullHeader({ pens: [1, 1, 2, 3, 4, 5, 6, 7, 8, 1], dpiFlag: 0 });
    const doc: any = await JwwReader.parse(drawing(h, [base({ color: 2 }), base({ color: 6 })]));
    expect(all(doc).map((e: any) => e._props.lineWeightMm)).toEqual([0.18, 0.70]);
  });
});

const CG = path.resolve(__dirname, '../fixtures/cgts');
describe.skipIf(!fs.existsSync(path.join(CG, 'jww/sample_plan_golden.jww')))('cad-geometry-test-suite の JWW (見出し)', () => {
  test('sample_plan_golden.jww: SXF 対応線種の長さを読む', () => {
    const b = fs.readFileSync(path.join(CG, 'jww/sample_plan_golden.jww'));
    const h = (JwwRef as any).readHeader(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer);
    expect(h.lineTypes[32]).toEqual([6, -1.5]);
    expect(h.lineTypeNames[32]).toBe('dashed');
    expect(h.penMm?.length).toBe(10);
  });
});
