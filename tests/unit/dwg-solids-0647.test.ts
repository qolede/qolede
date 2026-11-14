// 0.647: R2007 以降の DWG のクラス表 (AcDb:Classes) を読めること、3D のソリッド・サーフェスだけの図面の件数を数えること。
// 見本は QD_DWG_SAMPLES (既定は電子成果品ビューワーの samples\dwg)。無ければ飛ばす。
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, test } from 'vitest';
import { ParseWarn } from '../../src/cad-engine/00-model';
import { DwgReader } from '../../src/cad-engine/index';

const DIR = process.env.QD_DWG_SAMPLES || path.resolve(__dirname, '../../../samples/dwg');
async function load(name: string) {
  const f = path.join(DIR, name);
  if (!fs.existsSync(f)) return null;
  const b = fs.readFileSync(f);
  ParseWarn.reset();
  const doc: any = await DwgReader.parse(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength), name);
  return doc;
}
describe('3D のソリッド・サーフェス (0.647)', () => {
  for (const [name, min] of [['visualization_-_aerial.dwg', 5], ['3D slide.dwg', 100], ['visualization_-_sun_and_sky_demo.dwg', 10]] as const) {
    test(name + ' は描けない 3D 図形を数える', async () => {
      const doc = await load(name);
      if (!doc) return;
      expect(doc.entities().length).toBeLessThan(20);
      expect(ParseWarn.solids).toBeGreaterThanOrEqual(min);
    });
  }
});
