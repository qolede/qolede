// 【追加 0.4162】DXF・DWG の画像 (IMAGE) の本体を、SXF・JWW のラスタと同じ経路で描けるようにする (dxf-oss-1212 の B2)
import { expect, test } from 'vitest';
import { CadPolyline, CadText, DxfReader } from '../../src/cad-engine/index';
import { DwgHelpers } from '../../src/cad-engine/dwg/helpers';
import { CadColor, EntityProperties } from '../../src/cad-engine/common/model';
import type { SxfRaster } from '../../src/cad-engine/common/model';

const enc = (s: string) => new TextEncoder().encode(s).buffer as ArrayBuffer;
const img = (h: string, def: string, fl: number, clip = '') => `0\nIMAGE\n5\n${h}\n8\n0\n100\nAcDbRasterImage\n10\n0\n20\n0\n30\n0\n11\n0.1\n21\n0\n31\n0\n12\n0\n22\n0.1\n32\n0\n13\n200\n23\n100\n340\n${def}\n70\n${fl}\n280\n${clip ? 1 : 0}\n${clip}`;
const def = (h: string, file: string) => `0\nIMAGEDEF\n5\n${h}\n100\nAcDbRasterImageDef\n1\n${file}\n10\n200\n20\n100\n`;
async function parse(ents: string, defs: string) {
  return await DxfReader.parse(enc(`0\nSECTION\n2\nENTITIES\n${ents}0\nENDSEC\n0\nSECTION\n2\nOBJECTS\n${defs}0\nENDSEC\n0\nEOF\n`), 'a.dxf') as any;
}
test('画像の枠 (左下・左上・右上・右下) と名札に同じ番号、ファイル名は道を除く', async () => {
  const doc = await parse(img('A1', 'D1', 7), def('D1', 'C:\\work\\photo.png'));
  const rs: SxfRaster[] = doc._sxfRasters;
  expect(rs.length).toBe(1);
  expect(rs[0].file).toBe('photo.png');
  expect(rs[0].dir).toBeUndefined();
  const es = doc.entities();
  const fr = es.find((e: any) => e instanceof CadPolyline);
  expect(fr.properties().rasterIdx).toBe(0);
  expect(fr.vertices().map((v: any) => [v.point.x, v.point.y]).flat().map((v: number) => Math.round(v * 1e6) / 1e6)).toEqual([0, 0, 0, 10, 20, 10, 20, 0]);
  expect(es.find((e: any) => e instanceof CadText).properties().rasterIdx).toBe(0);
});
test('四角の切り抜きは画像のその部分 (crop) を枠に、相対の道は下のフォルダー', async () => {
  const doc = await parse(img('A1', 'D1', 7, '71\n1\n91\n2\n14\n-0.5\n24\n-0.5\n14\n99.5\n24\n49.5\n'), def('D1', '.\\img\\photo.png'));
  const r: SxfRaster = doc._sxfRasters[0];
  expect(r.dir).toBe('img/');
  expect(r.crop).toEqual({ left: 0, bottom: 0.25, width: 0.5, aspect: 0.5 });
  const fr = doc.entities().find((e: any) => e instanceof CadPolyline);
  expect(fr.vertices().map((v: any) => [v.point.x, v.point.y]).flat().map((v: number) => Math.round(v * 1e6) / 1e6)).toEqual([0, 5, 0, 10, 10, 10, 10, 5]);
});
test('画像を隠す印 (70 の 1 が無い)・四角でない切り抜き・上のフォルダーは今までどおり枠だけ', async () => {
  expect((await parse(img('A1', 'D1', 6), def('D1', 'photo.png')))._sxfRasters).toBeUndefined();
  const tri = '71\n2\n91\n3\n14\n0\n24\n0\n14\n100\n24\n0\n14\n0\n24\n50\n';
  const d2 = await parse(img('A1', 'D1', 7, tri), def('D1', 'photo.png'));
  expect(d2._sxfRasters).toBeUndefined();
  expect(d2.entities().find((e: any) => e instanceof CadPolyline).vertices().length).toBe(3);
  expect((await parse(img('A1', 'D1', 7), def('D1', '..\\x\\photo.png')))._sxfRasters[0].dir).toBeUndefined();
});
test('DWG と分け合う組み立て (rasters が無ければ今までどおり)', () => {
  const p = EntityProperties.of('1', '0', CadColor.byIndex(1), '', -1);
  const out = DwgHelpers.imageEntities([0, 0], [1, 0], [0, 1], [4, 2], 'a.jpg', null, true, p, null);
  expect(out.every(e => e.properties().rasterIdx === undefined)).toBe(true);
});
