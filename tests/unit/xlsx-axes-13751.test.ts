import { describe, it, expect } from 'vitest';
import { fixChartAxes } from '../../src/office-core/xlsx-axes';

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
