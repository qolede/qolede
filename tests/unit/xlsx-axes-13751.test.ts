import { describe, it, expect } from 'vitest';
import { fixChartAxes } from '../../src/office-core/ooxml/xlsx-axes';

const val = (pos: string, crosses: string) => `<c:valAx><c:axPos val="${pos}"/><c:crosses val="${crosses}"/></c:valAx>`;
const chart = (a: string, b: string) => `<c:barChart/><c:lineChart/>${a}${b}`;

describe('.xlsx の第 2 軸の置き場所の書き直し (0.13751)', () => {
  it('値の軸が 2 本とも右の時は、第 1 を左・第 2 を右にする', () => {
    expect(fixChartAxes(chart(val('r', 'autoZero'), val('r', 'max')))).toBe(chart(val('l', 'autoZero'), val('r', 'max')));
  });
  it('左右に分かれた図と、棒と線でない図は変えない', () => {
    expect(fixChartAxes(chart(val('l', 'autoZero'), val('r', 'max')))).toBeNull();
    expect(fixChartAxes(val('r', 'autoZero') + val('r', 'max'))).toBeNull();
  });
});

it('【追加 0.13801】値の軸に題のある横棒は、項目の軸を下・値の軸を左と書き直す', () => {
  const ax = (k: string, p: string) => `<c:${k}><c:axPos val="${p}"/><c:title/></c:${k}>`;
  const bar = '<c:barChart><c:barDir val="bar"/></c:barChart>';
  for (const [c, v] of [['l', 'b'], ['l', 'l'], ['r', 't']] as const) expect(fixChartAxes(bar + ax('catAx', c) + ax('valAx', v))).toBe(bar + ax('catAx', 'b') + ax('valAx', 'l'));
  expect(fixChartAxes(bar + ax('catAx', 'b') + ax('valAx', 'l'))).toBeNull();
  expect(fixChartAxes(bar + ax('catAx', 'l') + '<c:valAx><c:axPos val="b"/></c:valAx>')).toBeNull();
  expect(fixChartAxes(bar.replace('val="bar"', 'val="col"') + ax('catAx', 'l') + ax('valAx', 'b'))).toBeNull();
});
