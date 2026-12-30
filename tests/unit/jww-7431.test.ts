// 【追加 0.7431〜0.7432】Jw_cad を扱う OSS との突き合わせ (2026-12-17) で見つけた直しの試験。
//   0.7431 用紙が縦にも並ぶ図面を行ごとに分け、どの用紙にも入らない図形も捨てない (OSS の見本で 9 万 4 千個のうち 8 万個が消えていた)
//   0.7432 線幅の単位 1/N mm (線描画の最大幅 -1〜-100。jwwkit の Jw_cad 10.03.6 の見本で確かめた読み方)
import { describe, expect, test } from 'vitest';
import { JwwReader } from '../../src/cad-engine/jww/reader';
import { CadLine, CadPoint, EntityProperties, Point2D } from '../../src/cad-engine/common/model';
import { base, buf, dw, fullHeader, line, newClass, w } from './jww-make';

const props = () => EntityProperties.of('0', '#000000', '', 0.25);
const ln = (x1: number, y1: number, x2: number, y2: number) => new CadLine(new Point2D(x1, y1), new Point2D(x2, y2), props());
const pt = (x: number, y: number) => new CadPoint(new Point2D(x, y), props());
/** 中心 (cx, cy) に 400 × 280 の枠と、中の点 1 つ */
const sheet = (cx: number, cy: number) => [ln(cx - 200, cy - 140, cx + 200, cy - 140), ln(cx + 200, cy - 140, cx + 200, cy + 140),
  ln(cx + 200, cy + 140, cx - 200, cy + 140), ln(cx - 200, cy + 140, cx - 200, cy - 140), pt(cx, cy)];

describe('用紙の割り付け (0.7431)', () => {
  test('A3 の枠が 2 列 × 2 行に並ぶ図面は 4 枚に分ける (上の行から、左から)', () => {
    const es = [...sheet(0, 0), ...sheet(430, 0), ...sheet(0, -310), ...sheet(430, -310)];
    const lays = JwwReader.createPageLayouts(es, 420, 297);
    expect(lays.length).toBe(4);
    // 列の境目は外の端と内側の 2 本の中点 (-200・215・630)、行の境目は (-450・-155・140)。用紙は升目の中の図形の範囲の中央
    expect(lays.map(l => [(l.frameBds!.minX + l.frameBds!.maxX) / 2, (l.frameBds!.minY + l.frameBds!.maxY) / 2])).toEqual([[0, 0], [430, 0], [0, -310], [430, -310]]);
    // 各用紙に枠 4 本と点 1 つ。どの図形も 1 度だけ
    expect(lays.map(l => l.entitiesArr.length)).toEqual([5, 5, 5, 5]);
    const seen = new Set(lays.flatMap(l => l.entitiesArr));
    expect(seen.size).toBe(es.length);
  });
  test('図形の範囲が用紙の 1 割に届かない升目は用紙にせず、その図形は近い用紙に足す', () => {
    const stray = ln(420, -300, 440, -300);   // 右下の升目には短い線だけ
    const es = [...sheet(0, 0), ...sheet(430, 0), ...sheet(0, -310), stray];
    const lays = JwwReader.createPageLayouts(es, 420, 297);
    expect(lays.length).toBe(3);
    expect(new Set(lays.flatMap(l => l.entitiesArr)).size).toBe(es.length);
  });
  test('どの用紙にも入らない図形は、いちばん近い用紙に描く順のまま足す', () => {
    const far = pt(2000, 50), mid = pt(215, -900);
    const es = [far, ...sheet(0, 0), ...sheet(430, 0), ...sheet(860, 0), mid];
    const lays = JwwReader.createPageLayouts(es, 420, 297);
    expect(lays.length).toBe(3);
    expect(new Set(lays.flatMap(l => l.entitiesArr)).size).toBe(es.length);
    expect(lays[2].entitiesArr[0]).toBe(far);   // 右端の用紙の先頭 (元の並びで最初)
    expect(lays.some(l => l.entitiesArr[l.entitiesArr.length - 1] === mid)).toBe(true);
  });
  test('行の高さが用紙と合わない横線では行に分けない (今までどおり 1 行)', () => {
    const es = [...sheet(0, 0), ...sheet(430, 0), ...sheet(860, 0), ln(-200, -600, 200, -600), ln(-200, -1400, 200, -1400)];
    const lays = JwwReader.createPageLayouts(es, 420, 297);
    expect(lays.length).toBe(3);
    expect(new Set(lays.flatMap(l => l.entitiesArr)).size).toBe(es.length);
  });
  test('用紙ができないとき (升目が用紙の 1 割に届かない) は今までどおり空 (図形はモデル空間に残る)', () => {
    expect(JwwReader.createPageLayouts([pt(0, 0), pt(5000, 3000)], 420, 297)).toEqual([]);
  });
});

describe('線幅の単位 (0.7432)', () => {
  const drawing = (h: number[], bases: number[][]) => buf([...h, ...w(bases.length), ...newClass('CDataSen'), ...line(0, 0, 10, 10, bases[0]),
    ...bases.slice(1).flatMap(b => [...w(0x8001), ...line(0, 0, 10, 10, b)]), ...w(0), ...dw(0)]);
  const widths = async (maxDraw: number) => {
    const h = fullHeader({ maxDraw, pens: [0, 13, 26, 25, 35, 50, 70, 100, 40, 13] });
    const doc: any = await JwwReader.parse(drawing(h, [base({ color: 2 }), base({ color: 2, width: 39 })]));
    const ents = doc._paperLayouts?.length ? doc._paperLayouts.flatMap((p: any) => p.entitiesArr) : doc._entities;
    return ents.map((e: any) => Math.round(e._props.lineWeightMm * 1e6) / 1e6);
  };
  test('-13 は 1/13 mm (線色の線幅も図形ごとの線幅も)', async () => {
    expect(await widths(-13)).toEqual([2, 3]);
  });
  test('-100・-300・-450 は 1/100 mm', async () => {
    for (const v of [-100, -300, -450]) expect(await widths(v), String(v)).toEqual([0.26, 0.39]);
  });
});
