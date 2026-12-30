import { describe, expect, it } from 'vitest';
import { JwwReader } from '../../src/cad-engine/jww/reader';
import { CadColor, CadText, EntityProperties, Point2D } from '../../src/cad-engine/common/model';

describe('JWW の文字の倍率の写し', () => {
  it('特殊文字・埋め込み文字・太字・斜体を残す', () => {
    const p = EntityProperties.of('0', CadColor.byIndex(7), '', 0);
    const t = new CadText(new Point2D(0, 0), 3, 'A^u2', 0, 1, '', 0, 0, null, p);
    t.jwwGlyphs = [{ t: 'A', w: 0.5, adv: true, s: 1, y: 0 }];
    t.jwwEmbed = 1;
    t.bold = true;
    t.oblique = 15;
    const list = [t];
    JwwReader.scaleTexts(list, 10);
    const n = list[0];
    expect(n).not.toBe(t);
    expect(n.height()).toBe(30);
    expect(n.jwwGlyphs).toBe(t.jwwGlyphs);
    expect(n.jwwEmbed).toBe(1);
    expect(n.bold).toBe(true);
    expect(n.oblique).toBe(15);
  });
});
