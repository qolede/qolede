// @vitest-environment happy-dom
// 【追加 0.787】0.680 のレビューの IFC 半透明描画順。半透明のバッチを物ごとの範囲に分け、目から遠い順に描く。
// レビューの台本は 0.762 からの組み立てでは中を取り出せないので、同じ条件 (同じ透明度の赤と青の平面、手前と奥の入れ替え) をここで作る
import { describe, expect, test } from 'vitest';
import { IFC_VERTEX_BYTES } from '../../src/app/formats/ifc/ifc-geom';
import { glassPieces, sortGlass } from '../../src/app/formats/ifc/ifc-gl';

/** 物の通し番号 ord の、高さ z の 1 枚の四角 (三角形 2 つ) をバッチに書く */
function batch(planes: { ord: number; z: number }[]) {
  const nV = planes.length * 4;
  const data = new ArrayBuffer(nV * IFC_VERTEX_BYTES), f = new Float32Array(data);
  const idx: number[] = [];
  planes.forEach((p, i) => {
    const corner = [[0, 0], [1, 0], [1, 1], [0, 1]];
    corner.forEach(([x, y], k) => {
      const o = (i * 4 + k) * IFC_VERTEX_BYTES / 4;
      f[o] = x; f[o + 1] = y; f[o + 2] = p.z; f[o + 7] = p.ord;
    });
    const b = i * 4;
    idx.push(b, b + 1, b + 2, b, b + 2, b + 3);
  });
  return { data, idx: new Uint32Array(idx) };
}

describe('半透明の面を奥から描く', () => {
  const part = { vao: null, vb: null, ib: null, n: 12 };
  test('バッチを物ごとの三角形の範囲に分け、重心を持つ', () => {
    const b = batch([{ ord: 3, z: 0 }, { ord: 4, z: 10 }]);
    const ps = glassPieces(part, b.data, b.idx);
    expect(ps.map(p => [p.start, p.n])).toEqual([[0, 6], [6, 6]]);
    expect(ps[0].c[2]).toBeCloseTo(0);
    expect(ps[1].c[2]).toBeCloseTo(10);
  });
  test('登録の順によらず、目から遠い物を先に描く。目が反対へ回れば順も逆になる', () => {
    const b = batch([{ ord: 0, z: 0 }, { ord: 1, z: 10 }]);   // 赤 (0) を先、青 (1) を後に登録
    const ps = glassPieces(part, b.data, b.idx);
    expect(sortGlass(ps, [0.5, 0.5, 100]).map(p => p.start)).toEqual([0, 6]);    // 上から見る: 下の赤が奥
    expect(sortGlass(ps, [0.5, 0.5, -100]).map(p => p.start)).toEqual([6, 0]);   // 下から見る: 上の青が奥
  });
  test('三角形が無いバッチは何も返さない', () => {
    expect(glassPieces(part, new ArrayBuffer(0), new Uint32Array(0))).toEqual([]);
  });
});
