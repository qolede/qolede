// 【追加 0.13911】ハッチの楕円弧の辺の角度 (50・51) は、楕円の媒介変数ではなく、中心から見た角度。
//   長軸 10・比 0.5 の楕円の 0° から 45° の弧の終わりは、45° の向きの楕円の上の点 (x = y)
import { describe, expect, it } from 'vitest';
import { DxfReader } from '../../src/cad-engine/dxf';
import { CadHatch } from '../../src/cad-engine/common/model';
const dxfText = (p: Array<[number, string | number]>) => new TextEncoder().encode(p.map(([c, v]) => c + '\n' + v).join('\n') + '\n').buffer as ArrayBuffer;

describe('ハッチの楕円弧の辺の角度', () => {
  for (const ccw of [1, 0]) {
    it((ccw ? '反時計回り' : '時計回り') + 'の辺の端は角度の向きにある', async () => {
      const pairs: Array<[number, string | number]> = [[0, 'SECTION'], [2, 'ENTITIES'],
        [0, 'HATCH'], [8, '0'], [2, 'SOLID'], [70, 1], [91, 1], [92, 1], [93, 2],
        [72, 3], [10, 0], [20, 0], [11, 10], [21, 0], [40, 0.5], [50, 0], [51, 45], [73, ccw],
        [72, 1], [10, 4.4721359549995796], [20, ccw ? 4.4721359549995796 : -4.4721359549995796], [11, 10], [21, 0],
        [97, 0], [75, 0], [76, 1], [98, 0], [0, 'ENDSEC'], [0, 'EOF']];
      const doc = await DxfReader.parse(dxfText(pairs));
      const h = doc.entities().find(e => e instanceof CadHatch) as CadHatch;
      const loop = h.boundariesArr[0];
      const k = 4.4721359549995796, y = ccw ? k : -k;
      expect(Math.min(...loop.map(p => Math.hypot(p.x - k, p.y - y)))).toBeLessThan(1e-9);
      // 弧の終わりと次の線の始まりが同じ点なので、間に余分な点が入らない
      expect(loop.filter(p => Math.hypot(p.x - k, p.y - y) < 1e-6).length).toBe(1);
    });
  }
});

describe('MTEXT の本体に無い値は、埋め込みの物 (101) から拾わない', () => {
  it('背景で隠す MTEXT の枠は、45 が無ければ 1.5 倍 (段の間の 45 を使わない)', async () => {
    const pairs: Array<[number, string | number]> = [[0, 'SECTION'], [2, 'ENTITIES'],
      [0, 'MTEXT'], [8, '0'], [10, 20], [20, 45], [40, 5], [41, 80], [71, 1], [1, 'MASK'], [90, 2],
      [101, 'Embedded Object'], [70, 1], [10, 1], [20, 0], [11, 20], [21, 45], [40, 80], [41, 0], [71, 2], [72, 1], [44, 80], [45, 25], [73, 0], [74, 0], [46, 0],
      [0, 'ENDSEC'], [0, 'EOF']];
    const doc = await DxfReader.parse(dxfText(pairs));
    const xs = doc.entities().map(e => e.bounds().minX);
    expect(Math.min(...xs)).toBeCloseTo(17.5, 6);
  });
});
