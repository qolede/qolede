// @vitest-environment happy-dom
// 【追加 0.3681】62 回目のコード全体レビュー (誤り・安定 4/10: Exif・ZIP・DXF の文字をほかの実装と突き合わせ) で直した所の試験
import { describe, expect, test } from 'vitest';
import { Exif } from '../../src/app/formats/image/exif';

describe('Exif の向き (Orientation) の名前', () => {
  test('8 通りすべてに名前がある', () => {
    expect([1, 2, 3, 4, 5, 6, 7, 8].map(v => Exif._pretty(0x0112, v)))
      .toEqual(['通常', '左右反転', '180°回転', '上下反転', '左右反転・反時計回り90°', '時計回り90°', '左右反転・時計回り90°', '反時計回り90°']);
  });
  test('範囲の外の値は数のまま', () => {
    expect(Exif._pretty(0x0112, 9)).toBe(9);
  });
});
