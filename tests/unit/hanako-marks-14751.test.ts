// @vitest-environment happy-dom
// 【追加 0.14751】花子の下線 0x0C・0x0E・0x33 と、囲み線 3・0x0C・0x0E
import { expect, test } from 'vitest';
import { textEl } from '../../src/office-core/old/jhd';

const draw = (k: { u?: number; bx?: number }) => textEl({ t: 1, x: 0, y: 0, w: 200, h: 100, r: 0, v: 0, l: [[0, 0, 200, 100, [['ab', 80, 0, 0, k]]]] }, ['MS 明朝']);
const paths = (k: { u?: number; bx?: number }) => [...draw(k).querySelectorAll('path')].map(p => p.getAttribute('d')!);

test('下線の波線 1 本・2 本と、上下の太線', () => {
  expect(paths({ u: 0x0C }).map(d => [d.match(/M/g)!.length, d.includes('Q')])).toEqual([[1, true]]);
  expect(paths({ u: 0x0E }).map(d => d.match(/M/g)!.length)).toEqual([2]);
  expect([...draw({ u: 0x33 }).querySelectorAll('path')].map(p => p.getAttribute('stroke-width'))).toEqual(['12', '12']);
});

test('非常に太い枠と、波線の枠・二重の波線の枠', () => {
  expect(draw({ bx: 3 }).querySelector('rect')!.getAttribute('stroke-width')).toBe('24');
  expect(paths({ bx: 0x0C }).length).toBe(4);
  expect(paths({ bx: 0x0E }).length).toBe(8);
});
