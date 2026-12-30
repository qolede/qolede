// 【追加 0.13901】MTEXT の行間の型 (73) が 2 = 正確に。大きい字がある行も行送りを広げない
import { describe, expect, it } from 'vitest';
import { DxfReader } from '../../src/cad-engine/dxf';
import { CadMtext } from '../../src/cad-engine/common/model';
const file = (style: number) => new TextEncoder().encode(([[0, 'SECTION'], [2, 'ENTITIES'], [0, 'MTEXT'], [8, '0'], [10, 0], [20, 0], [40, 1], [1, 'a\\Pb'], [73, style], [44, 1], [0, 'ENDSEC'], [0, 'EOF']] as Array<[number, string | number]>).map(([c, v]) => c + '\n' + v).join('\n') + '\n').buffer as ArrayBuffer;
const read = async (style: number) => (await DxfReader.parse(file(style))).entities().find(e => e instanceof CadMtext) as CadMtext;
describe('MTEXT の行間の型', () => {
  it('2 なら「正確に」', async () => {
    expect((await read(2)).spacingExact).toBe(true);
    expect((await read(1)).spacingExact).toBeUndefined();
  });
});
