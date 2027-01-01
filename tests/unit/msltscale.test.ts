// MSLTSCALE が 1 の図面は、モデルの線種に今の注釈尺度を掛ける
import { describe, expect, test } from 'vitest';
import { DxfReader } from '../../src/cad-engine/dxf';

const g = (...a: (string | number)[]) => a.join('\n');
const dxf = (ms: number | null) => g(0, 'SECTION', 2, 'OBJECTS',
  0, 'DICTIONARY', 5, 'A', 3, 'CANNOSCALE', 350, 'B', ...(ms === null ? [] : [3, 'MSLTSCALE', 350, 'C']),
  0, 'DICTIONARYVAR', 5, 'B', 280, 0, 1, '1:50', 0, 'DICTIONARYVAR', 5, 'C', 280, 0, 1, ms ?? 1,
  0, 'SCALE', 5, 'D', 300, '1:1', 140, 1, 141, 1, 0, 'SCALE', 5, 'E', 300, '1:50', 140, 1, 141, 50,
  0, 'ENDSEC', 0, 'EOF') + '\n';
const factor = async (ms: number | null) => (await DxfReader.parse(new TextEncoder().encode(dxf(ms)).buffer as ArrayBuffer, 'x.dxf'))._msLtScale;

describe('注釈の尺度の線種', () => {
  test('0 でなければ図面の単位 ÷ 用紙の単位を掛ける', async () => {
    expect(await factor(1)).toBe(50);
    expect(await factor(null)).toBe(50);
    expect(await factor(0)).toBeUndefined();
  });
});
