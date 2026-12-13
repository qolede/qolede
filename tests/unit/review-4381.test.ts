// @vitest-environment happy-dom
// 【追加 0.4381】66 回目のコード全体レビュー (誤り・安定 2/2)。R1 測って覚える書体を 256 までにする
import { describe, expect, test } from 'vitest';
import { CadRenderer } from '../../src/app/formats/cad/cad-renderer';

describe('R1 CadRenderer.cadFace の覚えは 256 まで', () => {
  test('書体名が何百あっても覚えは 256 を超えず、超えた書体は Arial の大文字の高さの倍率。よく使う書体は表の値', () => {
    CadRenderer._faceK.clear();
    for (let i = 0; i < 600; i++) {
      const f = CadRenderer.cadFace('Font' + i);
      expect(f.css).toContain("'Font" + i + "'");
      expect(f.k).toBeCloseTo(1 / 0.716, 6);
    }
    expect(CadRenderer._faceK.size).toBe(256);
    expect(CadRenderer.cadFace('Times New Roman').k).toBeCloseTo(1 / 0.662, 6);
    expect(CadRenderer.cadFace(null)).toBe(CadRenderer.DEFAULT_FACE);
    CadRenderer._faceK.clear();
  });
});
