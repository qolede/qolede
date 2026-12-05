// @vitest-environment happy-dom
// 【追加 0.969】ESRI Shapefile Technical Description (1998) と突き合わせた直しの試験
//   面の内側は輪の向き (巻き数)・空の Shapefile・ヘッダーと違う種類の記録・記録の番号・閉じていない輪・M の範囲 (値なし)、
//   .dbf の日付の値なし・文字の項目の小数の桁、.cpg の ISO 8859
import { describe, expect, test } from 'vitest';
import { ParseWarn, ShpReader } from '../../src/cad-engine/index';
import { UserError } from '../../src/common/errors';
import { Dbf, ShpEncoding, ShpView, windingOf } from '../../src/app/formats/geo/shapefile-view';
import { makeDbf, makeShp } from './shp-make';
import type { Pt } from './shp-make';

const buf = (u8: Uint8Array) => u8.buffer.slice(u8.byteOffset, u8.byteOffset + u8.byteLength) as ArrayBuffer;
const stOf = (u8: Uint8Array, base: number) => {
  const doc = ShpReader.parse(buf(u8), 's.shp');
  const byRec = new Map<number, any[]>();
  for (const e of doc.entities()) { const k = Number(e.properties().handle); byRec.set(k, [...(byRec.get(k) || []), e]); }
  return { byRec, base } as any;
};
// 規格の向き: 外の輪は時計回り (y が上向きの座標で)、穴は反時計回り
const CW = (x0: number, y0: number, x1: number, y1: number): Pt[] => [[x0, y0], [x0, y1], [x1, y1], [x1, y0], [x0, y0]];
const CCW = (x0: number, y0: number, x1: number, y1: number): Pt[] => [[x0, y0], [x1, y0], [x1, y1], [x0, y1], [x0, y0]];

describe('巻き数 (windingOf)', () => {
  test('反時計回りは +1、時計回りは -1、外は 0', () => {
    const sq = (pts: Pt[]) => pts.slice(0, 4).map(([x, y]) => ({ x, y }));
    expect(windingOf(sq(CCW(0, 0, 10, 10)), 5, 5)).toBe(1);
    expect(windingOf(sq(CW(0, 0, 10, 10)), 5, 5)).toBe(-1);
    expect(windingOf(sq(CW(0, 0, 10, 10)), 15, 5)).toBe(0);
  });
});

describe('面の内側は輪の向きで決める (規格の「右手側が内側」)', () => {
  test('正しい向きの穴は抜ける', () => {
    const st = stOf(makeShp(5, [[CW(0, 0, 100, 100), CCW(40, 40, 60, 60)]]), 5);
    expect(ShpView.pick(st, 20, 20, 1)).toBe(0);
    expect(ShpView.pick(st, 50, 50, 1)).toBe(-1);
  });
  test('穴が外の輪と同じ向き (規格の言う「汚れた面」) なら、内側が重なるので塗られた所 (選べる)', () => {
    const st = stOf(makeShp(5, [[CW(0, 0, 100, 100), CW(40, 40, 60, 60)]]), 5);
    expect(ShpView.pick(st, 50, 50, 1)).toBe(0);
  });
  test('外の輪をいくつも持つ面 (飛び地) はどちらの中でも選べる', () => {
    const st = stOf(makeShp(5, [[CW(0, 0, 10, 10), CW(20, 0, 30, 10)]]), 5);
    expect(ShpView.pick(st, 5, 5, 1)).toBe(0);
    expect(ShpView.pick(st, 25, 5, 1)).toBe(0);
    expect(ShpView.pick(st, 15, 5, 1)).toBe(-1);
  });
  test('ぜんぶ逆向き (外が反時計回り・穴が時計回り) でも穴は抜ける', () => {
    const st = stOf(makeShp(5, [[CCW(0, 0, 100, 100), CW(40, 40, 60, 60)]]), 5);
    expect(ShpView.pick(st, 20, 20, 1)).toBe(0);
    expect(ShpView.pick(st, 50, 50, 1)).toBe(-1);
  });
});

describe('ヘッダーと記録 (.shp)', () => {
  test('記録が 1 件も無い Shapefile は「空」と知らせる。後ろに余分なバイトがあっても読まない', () => {
    const empty = makeShp(5, []);
    expect(empty.length).toBe(100);
    expect(() => ShpReader.parse(buf(empty), 'e.shp')).toThrow(UserError);
    expect(() => ShpReader.parse(buf(empty), 'e.shp')).toThrow(/空/);
    const junk = new Uint8Array(140); junk.set(empty); junk.set(makeShp(1, [[1, 2]]).subarray(100, 128), 100);
    expect(() => ShpReader.parse(buf(junk), 'e.shp')).toThrow(/空/);
  });
  test('ヘッダーと違う種類の記録・番号の飛び・閉じていない輪を数える (描くのは今までどおり)', () => {
    ParseWarn.reset();
    const a = makeShp(3, [[[[0, 0], [1, 1]]], [[[2, 2], [3, 3]]]]);
    const b = makeShp(13, [[[[5, 5], [6, 6]]]]);
    // 2 番目の記録を Z 付きの線に差し替える (長さが違うので組み直す)
    const rec1 = a.subarray(100, 100 + 8 + new DataView(a.buffer).getInt32(104, false) * 2);
    const recZ = b.subarray(100);
    const out = new Uint8Array(100 + rec1.length + recZ.length);
    out.set(a.subarray(0, 100)); out.set(rec1, 100); out.set(recZ, 100 + rec1.length);
    const dv = new DataView(out.buffer);
    dv.setInt32(24, out.length / 2, false);
    dv.setInt32(100 + rec1.length, 7, false);   // 番号を 2 でなく 7 に
    const d = ShpReader.parse(buf(out), 'm.shp');
    expect(d.entities()).toHaveLength(2);
    expect(d._shp).toMatchObject({ typeMismatch: 1, numberGaps: 1, openRings: 0 });
    const open = ShpReader.parse(buf(makeShp(5, [[[[0, 0], [10, 0], [10, 10], [0, 10]]]])), 'o.shp');
    expect(open._shp!.openRings).toBe(1);
    expect(open.entities()).toHaveLength(1);
    const ok = ShpReader.parse(buf(makeShp(5, [[CW(0, 0, 1, 1)]])), 'k.shp');
    expect(ok._shp).toMatchObject({ typeMismatch: 0, numberGaps: 0, openRings: 0 });
    expect(ParseWarn.count).toBe(0);
  });
  test('M の範囲: M を持つ種類だけ。-10^38 より小さい値は「値なし」(null)', () => {
    const m = makeShp(23, [[[[0, 0], [1, 1]]]]);
    const dv = new DataView(m.buffer);
    dv.setFloat64(84, -1e39, true); dv.setFloat64(92, 5, true);
    expect(ShpReader.parse(buf(m), 'm.shp')._shp!.mRange).toEqual([null, 5]);
    expect(ShpReader.parse(buf(makeShp(3, [[[[0, 0], [1, 1]]]])), 'l.shp')._shp!.mRange).toBeNull();
    expect(ShpReader.parse(buf(makeShp(13, [[[[0, 0], [1, 1]]]])), 'z.shp')._shp!.mRange).toEqual([0, 0]);
  });
});

describe('.dbf (dBASE)', () => {
  test('日付の 00000000 は値なし (空)', () => {
    const d = makeDbf([{ name: 'DAY', type: 'D', len: 8 }], [['00000000'], ['20261204']]);
    expect(Dbf.toCsv(d, 'utf-8').csv).toBe('DAY\r\n\r\n2026-12-04\r\n');
  });
  test('文字の項目の小数の桁に 0 でない値があっても、1 行の長さに合う読み方をする', () => {
    // 規格どおりの長さ (小数の桁は長さに含めない) で 1 行が組まれている
    const d = makeDbf([{ name: 'A', type: 'C', len: 4, dec: 1 }, { name: 'B', type: 'C', len: 3 }], [['abcd', 'xyz']]);
    const h = Dbf.head(d);
    expect(h.fields.map(f => f.len)).toEqual([4, 3]);
    expect(Dbf.toCsv(d, 'utf-8').csv).toBe('A,B\r\nabcd,xyz\r\n');
  });
  test('長い文字の項目 (小数の桁が長さの上位) は今までどおり', () => {
    const d = makeDbf([{ name: 'A', type: 'C', len: 4 }], [['abcd']]);
    // 長さ 260 (= 4 + 1 × 256) の項目に作り直す
    const big = new Uint8Array(d.length + 256);
    big.set(d.subarray(0, 65)); big[32 + 17] = 1;
    new DataView(big.buffer).setUint16(10, 261, true);
    big.fill(0x20, 65, 65 + 261); big.set(new TextEncoder().encode('abcd'), 66);
    expect(Dbf.head(big).fields[0].len).toBe(260);
  });
});

describe('.cpg', () => {
  test('ISO 8859 の書き方', () => {
    expect(ShpEncoding.fromCpg('88591')).toBe('windows-1252');   // ブラウザーは ISO-8859-1 を windows-1252 として読む
    expect(ShpEncoding.fromCpg('8859_5')).toBe('iso-8859-5');
    expect(ShpEncoding.fromCpg('ISO-8859-2')).toBe('iso-8859-2');
  });
});
