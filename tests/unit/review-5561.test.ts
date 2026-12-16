// @vitest-environment happy-dom
// 【追加 0.5561】誤り・安定のレビュー 13 巡目の 5 回目 (121 回目)
//   S1 ESRI ASCII グリッドの「NODATA_value nan」を見出しと読まず、値が 2 升ずれた
//   S2 ESRI ASCII グリッドの値なしの印を書かれた桁のまま比べ、桁数の違う -3.4e38 が値になった
//   S3 32 ビットに収まらない値 (無限大) を値と数え、X・Y・Z の格子の -9999 を高さと読んだ
import { describe, expect, test } from 'vitest';
import { GridRead, XyzGrid } from '../../src/app/formats/geo/grid-read';

const asc = (nod: string, rows: string) => GridRead.parseAsc('ncols 3\nnrows 2\nxllcorner 100\nyllcorner 200\ncellsize 1\n' + (nod ? 'NODATA_value ' + nod + '\n' : '') + rows);

describe('S1 見出しの nan・inf', () => {
  test.each(['nan', 'NaN', '-nan', 'inf', '-Infinity'])('NODATA_value %s でも値はずれない', nod => {
    const g = asc(nod, '1 2 3\n4 5 6\n');
    expect(Array.from(g.z)).toEqual([1, 2, 3, 4, 5, 6]);
    expect(g.notes).toEqual([]);
  });
  test('ふつうの見出しはそのまま', () => {
    const g = asc('-9999', '1 -9999 3\n4 5 6\n');
    expect(Array.from(g.z).map(v => Number.isNaN(v) ? null : v)).toEqual([1, null, 3, 4, 5, 6]);
    expect(g.aff.c).toBe(100);
  });
});

describe('S2 値なしの印は 32 ビットに丸めて比べる', () => {
  test('見出し -3.402823466e+38 と値 -3.4028234663852886e+38', () => {
    const g = asc('-3.402823466e+38', '1 2 3\n4 5 -3.4028234663852886e+38\n');
    expect(Number.isNaN(g.z[5])).toBe(true);
    expect(g.zmin).toBe(1);
    expect(g.valid).toBe(5);
  });
  test('値なしの印に近いだけの値は残す', () => {
    const g = asc('-9999', '1 2 3\n4 5 -9998.99\n');
    expect(g.z[5]).toBeCloseTo(-9998.99, 2);
  });
});

describe('S3 無限大と X・Y・Z の値なし', () => {
  test('32 ビットに収まらない値は値なし', () => {
    const g = asc('', '1 2 3\n4 5 1e39\n');
    expect(Number.isNaN(g.z[5])).toBe(true);
    expect(g.zmax).toBe(5);
  });
  test('X・Y・Z の -9999 と -3.4e38 は値なしにして知らせる', () => {
    const c = new XyzGrid();
    const lines: string[] = [];
    for (let j = 0; j < 4; j++) for (let i = 0; i < 4; i++) lines.push((1000 + i * 5) + ' ' + (2000 + j * 5) + ' ' + (i === 1 && j === 1 ? '-9999' : i === 2 && j === 2 ? '-3.4028235e+38' : String(10 + i + j)));
    c.push(lines.join('\n'), true);
    const g = c.finish()!;
    expect(g).not.toBeNull();
    expect(g.valid).toBe(14);
    expect(g.zmin).toBe(10);
    expect(g.notes.join()).toContain('値なしの印 (-9999 など) の点 2 点');
  });
});
