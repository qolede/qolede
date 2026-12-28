// 【追加 0.13031】.xls の「###」の対象
import { expect, test } from 'vitest';
import { xlsMayHash } from '../../src/office-core/sheet-view';

test('数のうち、折り返し・縮小・選択範囲内で中央と、標準の形式の小数は対象外', () => {
  expect(xlsMayHash(1000, 'General', {})).toBe(true);
  expect(xlsMayHash(1.5, '0.0_ ', {})).toBe(true);
  expect(xlsMayHash(1.5, 'General', {})).toBe(false);
  expect(xlsMayHash(45000, 'yyyy/m/d', { h: 'centerContinuous' })).toBe(false);
  expect(xlsMayHash(1000, '0', { wrap: true })).toBe(false);
  expect(xlsMayHash(1000, '0', { shrink: true })).toBe(false);
});
