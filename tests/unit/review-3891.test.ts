// @vitest-environment happy-dom
// 【追加 0.3891】62 回目のコード全体レビュー (誤り・安定 4/10: Exif・ZIP・DXF の文字をほかの実装と突き合わせ) で直した所の試験
import { describe, expect, test } from 'vitest';
import { Exif } from '../../src/app/formats/image/exif';

// 【変更 0.9401】向きの名前は rust/kernels の exif.rs (Exif._pretty は移した)。向き 1 つだけの TIFF を作って読む
const orientTiff = (v: number) => new Uint8Array([0x49, 0x49, 42, 0, 8, 0, 0, 0, 1, 0, 0x12, 0x01, 3, 0, 1, 0, 0, 0, v, 0, 0, 0, 0, 0, 0, 0]).buffer;
describe('Exif の向き (Orientation) の名前', () => {
  test('8 通りすべてに名前がある', () => {
    expect([1, 2, 3, 4, 5, 6, 7, 8].map(v => Exif.fromTiff(orientTiff(v))!['向き(Orientation)']))
      .toEqual(['通常', '左右反転', '180°回転', '上下反転', '左右反転・反時計回り90°', '時計回り90°', '左右反転・時計回り90°', '反時計回り90°']);
  });
  test('範囲の外の値は数のまま', () => {
    expect(Exif.fromTiff(orientTiff(9))!['向き(Orientation)']).toBe(9);
  });
});
