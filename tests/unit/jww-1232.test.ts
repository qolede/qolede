// 【追加 0.1232】JWW の文字の背景・斜体太字・実点の半径・版 3.00 前の線幅・交わるソリッドの角の並べ直し・FF FF + 小さい件数
//   (JwwExchange・jwwkit の観察と jwdatafmt.txt の見出しの並び)
import { JwwReader as JwwRef } from './ref/jww-9851-ts'
import { describe, expect, test } from 'vitest';
import { Point2D } from '../../src/cad-engine/common/model';
import { JwwReader } from '../../src/cad-engine/jww/reader';
import { ascii, base, buf, d, dw, fullHeader, header, line, newClass, text, w } from './jww-make';

const LT = { 2: [0x99999999, 4, 5, 5] as [number, number, number, number] };
const allEntities = (doc: any): any[] => doc._paperLayouts?.length ? doc._paperLayouts.flatMap((p: any) => p.entitiesArr) : doc._entities;
const hdrOf = (opt: Parameters<typeof fullHeader>[0]) => (JwwRef as any).readHeader(buf(fullHeader({ lineTypes: LT, ...opt })));

describe('見出し', () => {
  test('文字の背景 (一位 2 輪郭・3 範囲) と増寸法', () => {
    expect(hdrOf({ mojiBG: 3, mojiPad: 0.5 }).textBg).toEqual({ mode: 3, pad: 0.5 });
    expect(hdrOf({ mojiBG: 12 }).textBg).toEqual({ mode: 2, pad: 0 });
    expect(hdrOf({ mojiBG: 1 }).textBg).toBeUndefined();
    expect(hdrOf({ mojiBG: 3, mojiPad: 1e9 }).textBg).toBeUndefined();
  });
  test('実点の半径は「指定半径で書く」(11 個の 2 番目) のときだけ', () => {
    const tenMm = [0, 0.3, 0.5, 0.7, 1, 1, 1, 1, 1, 1];
    expect(hdrOf({ tenMm, flags: { 1: 1 } }).pointMm).toEqual(tenMm);
    expect(hdrOf({ tenMm }).pointMm).toBeUndefined();
  });
  test('版 3.00 より前でも線色ごとの線幅を読む', () => {
    const h = hdrOf({ version: 230, pens: [0, 50, 0, 0, 0, 0, 0, 0, 0, 0], maxDraw: -300 });   // 【変更 0.7432】-1 は 1/1 mm 単位なので、Jw_cad が「1/100mm 単位」で書く -300 に
    expect(h.penMm?.[1]).toBe(0.5);   // 1/100mm 単位
    expect(h.lineTypes[2]).toBeDefined();
  });
});

describe('図形', () => {
  test('文字種 +10000 は斜体、+20000 は太字', async () => {
    const mk = (kind: number) => buf([...header(), ...w(1), ...newClass('CDataMoji'), ...text(ascii('A'), { kind }), ...w(0)]);
    const t = async (kind: number) => allEntities(await JwwReader.parse(mk(kind)))[0];
    expect((await t(1)).oblique || 0).toBe(0);
    expect((await t(1)).bold).toBeFalsy();
    expect((await t(10001)).oblique).toBe(15);
    expect((await t(20001)).bold).toBe(true);
    const both = await t(30005);
    expect(both.oblique).toBe(15);
    expect(both.bold).toBe(true);
  });
  // 【変更 0.3402】交わる 4 点のソリッドを並べ直す試験は外した (並べ直しは誤りだった。ファイルの順に結ぶ試験は jww-3402.test.ts)
  test('件数が FF FF + 小さい DWORD でも図形を読む (版 600)', async () => {
    const normal = buf([...header(600), ...w(1), ...newClass('CDataSen'), ...line(0, 0, 1, 1), ...w(0)]);
    const escaped = buf([...header(600), 0xff, 0xff, ...dw(1), ...newClass('CDataSen'), ...line(0, 0, 1, 1), ...w(0)]);
    expect(allEntities(await JwwReader.parse(normal)).length).toBe(1);
    expect(allEntities(await JwwReader.parse(escaped)).length).toBe(1);
  });
  test('図面全体: 文字の背景が doc._jww.textBg に、点に半径が入る', async () => {
    const h = fullHeader({ lineTypes: LT, mojiBG: 3, mojiPad: 0.4, tenMm: [0, 0, 0.6, 0, 0, 0, 0, 0, 0, 0], flags: { 1: 1 } });
    const ten = [...base({ color: 2 }), ...d(5), ...d(5), ...dw(0)];
    const doc: any = await JwwReader.parse(buf([...h, ...w(1), ...newClass('CDataTen'), ...ten, ...w(0), ...dw(0)]));
    expect(doc._jww.textBg).toEqual({ mode: 3, pad: 0.4 });
    const all = allEntities(doc);
    expect(all.length).toBe(1);
    expect(all[0].properties().pointMm).toBe(0.6);
  });
});
