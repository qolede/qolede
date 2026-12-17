// 【追加 0.7431】Jw_cad を扱う OSS との突き合わせ (2026-12-17) で見つけた直しの試験。
//   0.7431 用紙が縦にも並ぶ図面を行ごとに分け、どの用紙にも入らない図形も捨てない (OSS の見本で 9 万 4 千個のうち 8 万個が消えていた)
import { describe, expect, test } from 'vitest';
import { JwwReader } from '../../src/cad-engine/jww';
import { CadLine, CadPoint, EntityProperties, Point2D } from '../../src/cad-engine/model';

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
