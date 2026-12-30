// 【追加 0.13891】POINT の 50 (描いた時の UCS の X 軸の角度) は、$PDMODE の印の向き
import { describe, expect, it } from 'vitest';
import { DxfReader } from '../../src/cad-engine/dxf';
const dxfText = (p: Array<[number, string | number]>) => new TextEncoder().encode(p.map(([c, v]) => c + '\n' + v).join('\n') + '\n').buffer as ArrayBuffer;

describe('点の印の角度 (POINT の 50)', () => {
  it('$PDMODE の印は 50 の角度だけ右に回る', async () => {
    const pairs: Array<[number, string | number]> = [[0, 'SECTION'], [2, 'HEADER'], [9, '$PDMODE'], [70, 2], [9, '$PDSIZE'], [40, 2], [0, 'ENDSEC'],
      [0, 'SECTION'], [2, 'ENTITIES'], [0, 'POINT'], [8, '0'], [10, 0], [20, 0], [50, 30], [0, 'ENDSEC'], [0, 'EOF']];
    const doc = await DxfReader.parse(dxfText(pairs));
    const ends = doc.entities().map(e => e.bounds()).map(b => [b.maxX, b.maxY]);
    expect(ends[0][0]).toBeCloseTo(Math.cos(Math.PI / 6), 9);
    expect(ends[0][1]).toBeCloseTo(0.5, 9);
  });
});
