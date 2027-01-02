// DXF の用紙空間: 用紙の寸法の *D はモデルに出さない。用紙のブロックの名前は大文字・小文字を区別しない
import { describe, expect, test } from 'vitest';
import { DxfReader } from '../../src/cad-engine/dxf';

const g = (...a: (string | number)[]) => a.join('\n');
const line = (x: number, ...more: (string | number)[]) => g(0, 'LINE', 8, '0', ...more, 10, 0, 20, 0, 11, x, 21, x);
const block = (name: string, ...body: string[]) => g(0, 'BLOCK', 8, '0', 2, name, 70, 0, 10, 0, 20, 0, ...body, 0, 'ENDBLK', 8, '0');
const text = g(0, 'SECTION', 2, 'BLOCKS', block('*D1', line(5)), block('*PAPER_SPACE25', line(300, 67, 1)), 0, 'ENDSEC',
  0, 'SECTION', 2, 'ENTITIES', line(100), g(0, 'DIMENSION', 67, 1, 8, '0', 2, '*D1', 10, 5, 20, 5, 11, 2, 21, 2, 70, 32), 0, 'ENDSEC', 0, 'EOF') + '\n';

describe('DXF の用紙空間', () => {
  test('用紙の寸法はモデルに混ざらず、大文字の名前の用紙もシートになる', async () => {
    const doc = await DxfReader.parse(new TextEncoder().encode(text).buffer as ArrayBuffer, 'x.dxf');
    expect(doc.entities().length).toBe(1);
    expect(doc.paperLayouts().length).toBe(2);
  });
});
