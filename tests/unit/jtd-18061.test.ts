// @vitest-environment happy-dom
// 【追加 0.18101】表の横罫を上げる量
import { expect, test } from 'vitest';
import { rowLift } from '../../src/office-core/jtd/layout';

test('行の高さと字の大きさの差の半分。行の高さが決まらなければ 0', () => {
  const p = document.createElement('p');
  p.style.fontSize = '14px';
  p.style.lineHeight = '22px';
  document.body.appendChild(p);
  expect(rowLift(p)).toBe(4);
  p.style.lineHeight = 'normal';
  expect(rowLift(p)).toBe(0);
  p.remove();
});
