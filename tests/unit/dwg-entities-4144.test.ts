// 【追加 0.4144】形 (SHAPE) は形のファイル (.shx) が図面の外なので描けない。位置に四角の印を出し、数を読み取りの記録に出す
import fs from 'node:fs';
import path from 'node:path';
import { describe, test, expect } from 'vitest';
import { buildShapeMark } from '../../src/cad-engine/common/annot';
import { CadPolyline, DwgReader, DxfReader, EntityProperties, ParseWarn, Point2D } from '../../src/cad-engine/index';

const P = EntityProperties.of('0', '0', '#000000', 'CONTINUOUS', 0.25);
const marks = (d: any) => {
  const all = [...d.entities(), ...Object.values<any>(d.blocks()).flatMap((b: any) => b.entities())];
  return all.filter((e: any) => e instanceof CadPolyline && e.closed() && e.verticesArr.length === 4).map((e: any) => e.verticesArr.map((v: any) => [Math.round(v.point.x * 1e6) / 1e6, Math.round(v.point.y * 1e6) / 1e6]));
};

describe('0.4144 形 (SHAPE) の印', () => {
  test('挿入点から大きさの四角を、向きどおりに置く', () => {
    const [q] = buildShapeMark(new Point2D(10, 20), 2, 90, P) as CadPolyline[];
    expect(q.verticesArr.map(v => [Math.round(v.point.x * 1e9) / 1e9, Math.round(v.point.y * 1e9) / 1e9])).toEqual([[10, 20], [10, 22], [8, 22], [8, 20]]);
    expect(buildShapeMark(new Point2D(0, 0), 0, 0, P)).toBeNull();
  });
  // acad-ts (MIT) の samples: 同じ図面の DWG と DXF。0.4143 までは SHAPE を DWG・DXF とも何も出さず、数も出さなかった
  const DIR = process.env.QD_ACADTS_SAMPLES || '';
  for (const v of ['AC1018', 'AC1032']) {
    test.skipIf(!DIR || !fs.existsSync(path.join(DIR, 'sample_' + v + '.dwg')))(v + ': DWG と DXF で同じ所に印を出し、数を数える', async () => {
      const rd = (f: string) => { const b = fs.readFileSync(path.join(DIR, f)); return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength); };
      ParseWarn.reset();
      const a: any = await DwgReader.parse(rd('sample_' + v + '.dwg'), 'x');
      const na = ParseWarn.snapshot().shapes;
      ParseWarn.reset();
      const b: any = await DxfReader.parse(rd('sample_' + v + '_ascii.dxf'), 'x');
      const nb = ParseWarn.snapshot().shapes;
      expect(na).toBeGreaterThan(0);
      expect(na).toBe(nb);
      const sh = (d: any) => marks(d).filter((m: any) => JSON.stringify(m).length > 0);
      const da = JSON.stringify(sh(a).sort()), db = JSON.stringify(sh(b).sort());
      expect(da).toBe(db);
    }, 60000);
  }
});
