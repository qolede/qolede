// 【追加 0.1076】点群の切り出しと書き出し (formats/points/point-crop) の試験
import { describe, expect, test } from 'vitest';
import { epsgOf, insidePolygon, lasBytes, pointsCsv, polygonMask } from '../../src/app/formats/points/point-crop';
import { PointRead } from '../../src/app/formats/points/point-read';
import type { PointSet } from '../../src/app/formats/points/point-read';
// WKT の一番外の識別子 (本物は point-view の wktRootEpsg。ここでは画面の部品を読まないよう、最後の AUTHORITY を採る)
const wktRootEpsg = (w: string) => (/AUTHORITY\["EPSG","(\d+)"\]\]$/.exec(w) || [])[1] || '';

describe('多角形の内外', () => {
  const sq = [0, 0, 10, 0, 10, 10, 0, 10];
  test('四角', () => {
    expect(insidePolygon(5, 5, sq)).toBe(true);
    expect(insidePolygon(11, 5, sq)).toBe(false);
    expect(insidePolygon(-1, -1, sq)).toBe(false);
  });
  test('へこんだ形 (コの字)', () => {
    const u = [0, 0, 10, 0, 10, 10, 7, 10, 7, 3, 3, 3, 3, 10, 0, 10];
    expect(insidePolygon(5, 8, u)).toBe(false);
    expect(insidePolygon(1, 8, u)).toBe(true);
    expect(insidePolygon(5, 1, u)).toBe(true);
  });
});

describe('画面の多角形に写る点', () => {
  // 単位行列 (x, y が −1〜1 の正射影)。画面 200 × 100 で、x = 0 は 100 px、y = 0 は 50 px
  const I = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
  const pos = new Float32Array([0, 0, 0, 0.9, 0, 0, 0, 0.9, 0, -0.5, -0.5, 0]);
  test('真ん中の四角 (50〜150 px、25〜75 px) は 1 点目と 4 点目', () => {
    expect(Array.from(polygonMask(pos, 4, I, false, 200, 100, [50, 25, 150, 25, 150, 75, 50, 75]))).toEqual([1, 0, 0, 0]);
    // −0.5, −0.5 は画面の (50, 75) で縁。少し広げると入る
    expect(Array.from(polygonMask(pos, 4, I, false, 200, 100, [40, 20, 160, 20, 160, 80, 40, 80]))).toEqual([1, 0, 0, 1]);
  });
  test('X↔Y を入れていると、入れ替えた位置で見る', () => {
    // 右の端 (x = 0.9 → 190 px) の四角: 入れ替えなしなら 2 点目、入れ替えると 3 点目
    const right = [180, 40, 199, 40, 199, 60, 180, 60];
    expect(Array.from(polygonMask(pos, 4, I, false, 200, 100, right))).toEqual([0, 1, 0, 0]);
    expect(Array.from(polygonMask(pos, 4, I, true, 200, 100, right))).toEqual([0, 0, 1, 0]);
  });
  test('カメラの後ろ (w ≦ 0) の点は外', () => {
    const back = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, -1];
    expect(Array.from(polygonMask(pos, 4, back, false, 200, 100, [0, 0, 200, 0, 200, 100, 0, 100]))).toEqual([0, 0, 0, 0]);
  });
});

function set(): PointSet {
  const pos = new Float32Array([0, 0, 0, 1.2345, 2.5, 3.25, -4, 5, 6.001]);
  return {
    n: 3, total: 3, pos, col: new Uint8Array([255, 0, 0, 0, 128, 0, 1, 2, 3]), inten: new Float32Array([0, 0.5, 1]), cls: new Uint8Array([2, 6, 40]),
    org: [-12000, -36000, 30], min: [-12004, -36000, 30], max: [-11998.7655, -35995, 36.001], format: 'test', notes: [], cs: 'EPSG:6677'
  };
}
describe('LAS に書く', () => {
  test('読み直すと同じ点 (1 mm 刻み)・色・強度・分類・EPSG', async () => {
    const ps = set();
    const u8 = lasBytes(ps, new Uint8Array([0, 1, 1]), epsgOf(ps.cs, wktRootEpsg));
    expect(String.fromCharCode(...u8.slice(0, 4))).toBe('LASF');
    expect(u8[104]).toBe(2);
    const back = await PointRead.read(new File([u8], 'x.las'));
    expect(back).not.toBeNull();
    const b = back as PointSet;
    expect(b.n).toBe(2);
    expect(b.cs).toBe('EPSG:6677');
    const xyz = (p: PointSet, i: number) => [0, 1, 2].map(a => Math.round((p.pos[i * 3 + a] + p.org[a]) * 1000) / 1000);
    expect(xyz(b, 0).slice(1)).toEqual([-35997.5, 33.25]);
    expect(Math.abs(xyz(b, 0)[0] - (1.2345 - 12000))).toBeLessThan(0.0011);
    expect(xyz(b, 1)).toEqual([-12004, -35995, 36.001]);
    expect(Array.from(b.col!.slice(0, 6))).toEqual([0, 128, 0, 1, 2, 3]);
    expect(b.cls![0]).toBe(6);
    expect(b.cls![1]).toBe(1);   // 32 以上は未分類 (1) に
    expect(b.inten![1]).toBeGreaterThan(b.inten![0]);   // 読み取りは強度を広げてそろえるので、大小だけ見る
  });
  test('色が無ければ点形式 0、EPSG が無ければ VLR なし', () => {
    const ps = { ...set(), col: null, cs: '' };
    const u8 = lasBytes(ps, null);
    expect(u8[104]).toBe(0);
    expect(new DataView(u8.buffer).getUint32(100, true)).toBe(0);
    expect(u8.length).toBe(227 + 3 * 20);
  });
  test('EPSG の番号', () => {
    expect(epsgOf('EPSG:6677', wktRootEpsg)).toBe(6677);
    expect(epsgOf('PROJCS["JGD2011 / Japan Plane Rectangular CS IX",GEOGCS["JGD2011",AUTHORITY["EPSG","6668"]],AUTHORITY["EPSG","6677"]]', wktRootEpsg)).toBe(6677);
    expect(epsgOf('', wktRootEpsg)).toBe(0);
  });
});
describe('CSV に書く', () => {
  test('見出しと列 (差は比べられない点を空に)', () => {
    const ps = set();
    const diff = new Float32Array([0.0123, 3e38, -0.5]);
    const csv = pointsCsv(ps, new Uint8Array([1, 0, 1]), 'm', diff).map(x => typeof x === 'string' ? x : new TextDecoder().decode(x as Uint8Array)).join('');   // 【変更 0.9191】印の並び・バイト
    const rows = csv.split('\r\n');
    expect(rows[0]).toBe('x (m),y (m),z (m),強度 (0〜1),分類,R,G,B,差 (m)');
    expect(rows[1]).toBe('-12000.000,-36000.000,30.000,0,2,255,0,0,0.012');
    expect(rows[2]).toBe('-12004.000,-35995.000,36.001,1,40,1,2,3,-0.500');
    expect(rows.length).toBe(4);
  });
});
