// 【追加 0.1353】距離の向きつきの ΔX・ΔY と角度 (dxf-viewer の案 3)
import { describe, expect, test } from 'vitest';
import { fmtAngle, fmtSigned } from '../../src/cad-engine/common/measure';

describe('向きつきの長さと角度', () => {
  test('ΔX・ΔY', () => {
    expect(fmtSigned(1500)).toBe('+1.500 m');
    expect(fmtSigned(-12.34)).toBe('−12.3 mm');
    expect(fmtSigned(0)).toBe('0.0 mm');
  });
  test('X 軸から反時計回りの角度', () => {
    expect(fmtAngle(1, 0)).toBe('0°');
    expect(fmtAngle(0, 1)).toBe('90°');
    expect(fmtAngle(-1, 0)).toBe('180°');
    expect(fmtAngle(1, -1)).toBe('315°');
    expect(fmtAngle(3, 4)).toBe('53.13°');
    expect(fmtAngle(0, 0)).toBe('—');
  });
});
