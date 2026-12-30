import { describe, it, expect } from 'vitest';
import { NO_DIFF, diffShownMask } from '../../src/app/formats/points/point-compare';

describe('差の絞り込みで画面に出る点', () => {
  const diff = new Float32Array([0.01, -0.2, NO_DIFF, 0.05, 0.3]);
  it('比べられない点を隠す', () => {
    expect([...diffShownMask(diff, 1, 0.05, null)]).toEqual([1, 1, 0, 1, 1]);
  });
  it('規格値の内も隠し、ほかで隠した点は残さない', () => {
    expect([...diffShownMask(diff, 2, 0.05, new Uint8Array([1, 1, 1, 1, 0]))]).toEqual([0, 1, 0, 0, 0]);
  });
});
