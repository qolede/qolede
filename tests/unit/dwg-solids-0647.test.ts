// 0.647: R2007 以降の DWG のクラス表 (AcDb:Classes) を読めること、3D のソリッド・サーフェスだけの図面の件数を数えること。
// 見本は QD_DWG_SAMPLES (既定は電子成果品ビューワーの samples\dwg)。無ければ飛ばす。
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, test } from 'vitest';
import { ParseWarn } from '../../src/cad-engine/common/model';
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
// 【変更 0.1691】0.1089 から 3D のソリッド・サーフェスを ACIS の形から辺で描くので、0.647 の「図形が 20 未満・描けない 3D 図形が多い」は
//   成り立たない (0.1089〜0.1690 はこの試験が作者の PC で落ちていた。26 回目のレビュー R2)。辺で描けた線の数と、描けずに数える 3D 図形の数の上限を確かめる
describe('3D のソリッド・サーフェス (0.647、0.1089 から辺で描く)', () => {
  for (const [name, min, solids] of [['visualization_-_aerial.dwg', 40, 1], ['3D slide.dwg', 1000, 62], ['visualization_-_sun_and_sky_demo.dwg', 300, 0]] as const) {
    test(name + ' は 3D 図形を辺で描き、描けないものだけ数える', async () => {
      const doc = await load(name);
      if (!doc) return;
      expect(doc.entities().length).toBeGreaterThanOrEqual(min);
      expect(ParseWarn.solids).toBeLessThanOrEqual(solids);
    });
  }
});
