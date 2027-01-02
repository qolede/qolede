// @vitest-environment happy-dom
// 【追加 0.14691】花子の行の字が割り付けの幅に収まらない時は、字の幅も縮める
import { expect, test } from 'vitest';
import { squeezeGlyphs } from '../../src/office-core/old/jhd';

const NS = 'http://www.w3.org/2000/svg';
function line(text: string, natural: number) {
  const t = document.createElementNS(NS, 'text') as SVGTextElement;
  t.setAttribute('textLength', '1000');
  t.textContent = text;
  (t as any).getComputedTextLength = () => (t.hasAttribute('textLength') ? 1000 : natural);
  return t;
}

test('自然な幅が広い半角を含む行だけ spacingAndGlyphs にする', () => {
  const svg = document.createElementNS(NS, 'svg') as SVGElement;
  const a = line('A50', 1100), b = line('A50', 900), c = line('漢字', 1100);
  svg.append(a, b, c);
  squeezeGlyphs(svg);
  expect([a, b, c].map(t => t.getAttribute('lengthAdjust'))).toEqual(['spacingAndGlyphs', null, null]);
  expect(a.getAttribute('textLength')).toBe('1000');
});
