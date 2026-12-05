// 【追加 0.653】0.630 の広範囲詳細レビュー (reports/コードレビュー_Qolédé0630_広範囲詳細_20261107.md) の W04・W05。点群の読み取り (PTX・OBJ)。
// 入力はレビューの台本 (reports/review-0630-wide-check.cjs) と同じ形。
import { describe, expect, test } from 'vitest';
import { PointRead, PointSet } from '../../src/app/formats/points/point-read';

(globalThis as unknown as { window: unknown }).window = globalThis;
const file = (s: string, name: string) => new File([s], name);
const pts = (ps: PointSet | null) => {
  const out: number[][] = [];
  if (!ps) return out;
  for (let i = 0; i < ps.n; i++) out.push([0, 1, 2].map(k => Math.round((ps.org[k] + ps.pos[i * 3 + k]) * 1000) / 1000));
  return out;
};
const cols = (ps: PointSet | null) => (ps && ps.col ? Array.from(ps.col) : null);

describe('W04 PTX の色の有無は赤・緑・青のどれかで見る', () => {
  // 1 列 × n 行、単位行列の見出し
  const ptx = (lines: string[]) => [String(1), String(lines.length), '0 0 0', '1 0 0', '0 1 0', '0 0 1', '1 0 0 0', '0 1 0 0', '0 0 1 0', '0 0 0 1', ...lines].join('\n') + '\n';
  test('赤が全点 0 でも、緑・青の色を残す', async () => {
    expect(cols(await PointRead.read(file(ptx(['1 2 3 0.5 0 255 0']), 'a.ptx'), { cap: 100 }))).toEqual([0, 255, 0]);
    expect(cols(await PointRead.read(file(ptx(['1 2 3 0.5 0 0 255']), 'a.ptx'), { cap: 100 }))).toEqual([0, 0, 255]);
    expect(cols(await PointRead.read(file(ptx(['1 2 3 0.5 0 255 255', '4 5 6 0.5 0 128 64']), 'a.ptx'), { cap: 100 }))).toEqual([0, 255, 255, 0, 128, 64]);
  });
  test('赤があるもの・色の欄の無いもの・全点黒は今までどおり', async () => {
    expect(cols(await PointRead.read(file(ptx(['1 2 3 0.5 1 255 0']), 'a.ptx'), { cap: 100 }))).toEqual([1, 255, 0]);
    expect(cols(await PointRead.read(file(ptx(['1 2 3 0.5']), 'a.ptx'), { cap: 100 }))).toBeNull();
    expect(cols(await PointRead.read(file(ptx(['1 2 3 0.5 0 0 0']), 'a.ptx'), { cap: 100 }))).toBeNull();
  });
});

describe('W05 OBJ の v の後ろがタブでも頂点として読む', () => {
  test('空白・タブ・字下げ・CRLF のどれでも同じ座標と色', async () => {
    const ps = await PointRead.read(file('v 1 2 3\nv\t4 5 6\n  v 7 8 9\r\n\tv\t10\t11\t12\n', 'a.obj'), { cap: 100 });
    expect(pts(ps)).toEqual([[1, 2, 3], [4, 5, 6], [7, 8, 9], [10, 11, 12]]);
  });
  test('vn・vt は点にしない。f はタブでも面として数える。色付きの頂点もタブで読む', async () => {
    const ps = await PointRead.read(file('vn\t0 0 1\nvt 0 0\nv\t1 2 3 1 0 0\nv 4 5 6 0 1 0\nf\t1 2 1\n', 'a.obj'), { cap: 100 });
    expect(pts(ps)).toEqual([[1, 2, 3], [4, 5, 6]]);
    expect(cols(ps)).toEqual([255, 0, 0, 0, 255, 0]);
    expect(ps?.notes[0]).toBe('OBJ は頂点だけを点として表示しています (面 1 個は描きません)');
  });
});
