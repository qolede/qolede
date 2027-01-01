// @vitest-environment happy-dom
import { describe, expect, test } from 'vitest';
import { CadRenderer } from '../../src/app/formats/cad/cad-renderer';

describe('SXF の小さい字', () => {
  const min = (doc: unknown, px: number) => CadRenderer.prototype._textMinPx.call({ doc, _minFontPx: CadRenderer.prototype._minFontPx }, px);
  test('SXF は 2 画素に満たない字を大きくしない。ほかは 4 画素まで大きくする', () => {
    expect(min({ _sxfCheck: [] }, 0.6)).toBe(0.05);
    expect(min({ _sxfCheck: [] }, 2.5)).toBe(4);
    expect(min({}, 0.6)).toBe(4);
  });
});
