import { describe, expect, it } from 'vitest';
import { CadRenderer } from '../../src/app/formats/cad/cad-renderer';

describe('文字スタイル名の無い文字は STANDARD の書体で描く', () => {
  const r = { doc: { _textFonts: { STANDARD: 'Arial', NOTE: 'Verdana' } } } as unknown as CadRenderer;
  it('DXF は STANDARD の 7 を書かない', () => {
    expect(CadRenderer.prototype._styleFamily.call(r, '')).toBe('Arial');
    expect(CadRenderer.prototype._styleFamily.call(r, 'note')).toBe('Verdana');
    expect(CadRenderer.prototype._styleFamily.call(r, 'OTHER')).toBeNull();
  });
});
