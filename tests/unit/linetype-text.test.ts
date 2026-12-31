// 字や図形の入る線種 (DXF の LTYPE の 74) の切れ目と、線の中の字
import { describe, expect, it } from 'vitest';
import { DxfReader } from '../../src/cad-engine/dxf';
import { lineTexts, lineTextBudget, normalizeDashes } from '../../src/cad-engine/common/linetype-text';
type P = Array<[number, string | number]>;
const lt = (name: string, els: P): P => [[0, 'LTYPE'], [2, name], ...els];
const text: P = [[49, 12], [74, 0], [49, -6], [74, 2], [75, 0], [340, 'A1'], [46, 2.5], [50, 0], [44, -2], [45, -1], [9, 'GAS'], [49, -12], [74, 0]];
const zigzag: P = [[49, 0.01], [74, 0], [49, -5], [74, 4], [75, 131], [46, 5], [49, -5], [74, 0]];
const file = new TextEncoder().encode(([[0, 'SECTION'], [2, 'HEADER'], [9, '$LTSCALE'], [40, 2], [0, 'ENDSEC'], [0, 'SECTION'], [2, 'TABLES'], [0, 'TABLE'], [2, 'LTYPE'], ...lt('GAS', text), ...lt('ZIG', zigzag), [0, 'ENDTAB'],
  [0, 'TABLE'], [2, 'STYLE'], [0, 'STYLE'], [5, 'A1'], [2, 'KANJI'], [40, 0], [0, 'ENDTAB'], [0, 'ENDSEC'],
  [0, 'SECTION'], [2, 'ENTITIES'], [0, 'LINE'], [8, '0'], [6, 'GAS'], [10, 0], [20, 0], [11, 100], [21, 0], [0, 'ENDSEC'], [0, 'EOF']] as P).map(([c, v]) => c + '\n' + v).join('\n') + '\n').buffer as ArrayBuffer;
describe('字の入る線種', () => {
  it('同じ符号が続く空きはまとめる', () => expect(normalizeDashes([12, -6, -12])).toEqual({ dashes: [12, -18], shift: 0 }));
  it('線で終わる模様は先頭の線につなぐ', () => expect(normalizeDashes([6, -2, -2, 25])).toEqual({ dashes: [31, -4], shift: 25 }));
  it('字は要素の終わりに、$LTSCALE を掛けて置く', async () => {
    const d = await DxfReader.parse(file.slice(0));
    expect(d.lineTypes().GAS).toEqual([24, -36]);
    const t = d._lineTexts!.GAS;
    expect(t.period).toBe(60);
    expect(t.items[0]).toMatchObject({ at: 36, text: 'GAS', height: 5, x: -4, y: -2, style: 'KANJI' });
    const out = lineTexts(d.entities()[0], t, 1, lineTextBudget());
    expect(out.map(e => [e.pos.x, e.pos.y])).toEqual([[32, -2], [92, -2]]);
  });
  it('図形で線の形を作る線種は、描けないので実線にする', async () => {
    const d = await DxfReader.parse(file.slice(0));
    expect(d.lineTypes().ZIG).toBeUndefined();
    expect(d._lineTexts!.ZIG).toBeUndefined();
  });
});
