// @vitest-environment happy-dom
// 【追加 0.851】中身を見て決める見分けの表 (formats/text/text-view の TEXT_SNIFFS・sniffText) の試験。リファクタリング提案 N7。
// 表にする前 (0.850) の書き方をここに写し、同じ答えになることを確かめる。
import { describe, expect, test } from 'vitest';
import { GEOJSON_SNIFF_BYTES } from '../../src/common/limits';
import { sniffText, TEXT_SNIFFS } from '../../src/app/formats/text/text-view';
import { DataTree } from '../../src/app/formats/data/data-tree';
import { GeoMap } from '../../src/app/formats/geo/geo-map';
import { LandXmlDraw } from '../../src/app/formats/landxml/landxml-draw';
import { BoringDraw } from '../../src/app/formats/geotech/boring-draw';
import { SoilTable } from '../../src/app/formats/geotech/soil-table';
import { PointRead } from '../../src/app/formats/points/point-read';
import { GridRead } from '../../src/app/formats/geo/grid-read';

const enc = (s: string) => new TextEncoder().encode(s);
const head = (u8: Uint8Array, n: number) => new TextDecoder('utf-8').decode(u8.subarray(0, n));

/** 0.850 までの TextView.show の中の書き方 */
function before(ext: string, u8: Uint8Array) {
  const treeFmt = DataTree.formatOf(ext);
  const isGeo = !!treeFmt && GeoMap.isGeo(ext, head(u8, ext === 'xml' ? 65536 : ext === 'json' ? GEOJSON_SNIFF_BYTES : 4096));
  const isLx = ext === 'xml' && LandXmlDraw.isLandXml(head(u8, 8192));
  const isBed = ext === 'xml' && !isLx && BoringDraw.isBed(head(u8, 8192));
  const soilKind = ext === 'xml' && !isLx && !isBed ? SoilTable.kindOf(head(u8, 8192)) : null;
  const isPts = ['csv', 'tsv', 'tab', 'txt'].includes(ext) && PointRead.looksLikePoints(head(u8, 16384));
  // 【追加 0.958】グリッドデータ (後から足した見分け。LandXML・柱状図・土質試験のときは見ない)
  const gridKind = ['xml', 'gml', 'asc', 'csv', 'tsv', 'tab', 'txt', 'dat'].includes(ext) && !isLx && !isBed && !soilKind ? GridRead.sniff(ext, head(u8, ext === 'xml' || ext === 'gml' ? 65536 : 16384)) : null;
  return { isGeo, isLx, isBed, soilKind, isPts, gridKind };
}

const SAMPLES: [string, string][] = [
  ['xml', '<?xml version="1.0" encoding="UTF-8"?>\n<LandXML xmlns="http://www.landxml.org/schema/LandXML-1.2" version="1.2"><Units/></LandXML>'],
  ['xml', '<?xml version="1.0" encoding="Shift_JIS"?>\n<!DOCTYPE ボーリング情報 SYSTEM "BED0400.DTD">\n<ボーリング情報 DTD_version="4.00"></ボーリング情報>'],
  ['xml', '<?xml version="1.0"?>\n<gml:FeatureCollection xmlns:gml="http://www.opengis.net/gml/3.2"><gml:featureMember/></gml:FeatureCollection>'],
  ['xml', '<?xml version="1.0"?>\n<root><a>1</a></root>'],
  ['xml', '<?xml version="1.0" encoding="Shift_JIS"?>\n<!DOCTYPE SOILTESTLIST SYSTEM "SOILTEST0300.DTD">\n<SOILTESTLIST></SOILTESTLIST>'],
  ['json', '{"type":"FeatureCollection","features":[]}'],
  ['json', '{"name":"x"}'],
  ['kml', '<kml xmlns="http://www.opengis.net/kml/2.2"></kml>'],
  ['csv', '1.0,2.0,3.0\n4.0,5.0,6.0\n7.0,8.0,9.0\n10.0,11.0,12.0\n13,14,15\n'],
  ['txt', '12.5 33.1 4.2\n12.6 33.2 4.3\n12.7 33.3 4.4\n12.8 33.4 4.5\n12.9 33.5 4.6\n'],
  ['txt', 'ただの文字です。\n2 行目\n'],
  ['csv', '名前,値\nあ,1\n'],
  ['yaml', 'type: Feature\n'],
  ['md', '# 見出し'],
  ['xml', '<?xml version="1.0"?>\n<Dataset><DEM><coverage><gml:gridDomain><gml:Grid dimension="2"></gml:Grid></gml:gridDomain></coverage></DEM></Dataset>'],
  ['asc', 'ncols 2\nnrows 2\nxllcorner 0\nyllcorner 0\ncellsize 1\n1 2\n3 4\n'],
];

describe('表にする前と同じ答え', () => {
  for (const [ext, s] of SAMPLES) {
    test(ext + ': ' + s.slice(0, 40).replaceAll('\n', ' '), () => {
      const u8 = enc(s);
      expect(sniffText(ext, u8, DataTree.formatOf(ext))).toEqual(before(ext, u8));
    });
  }
});

test('表の順と、見る拡張子・先頭の長さ', () => {
  expect(TEXT_SNIFFS.map(d => d.key)).toEqual(['isGeo', 'isLx', 'isBed', 'soilKind', 'isPts', 'isPts', 'gridKind']);   // 【変更 0.11202】.json の isPts (展開した SOG の meta.json) を足した
  expect(TEXT_SNIFFS.map(d => d.head('xml'))).toEqual([65536, 8192, 8192, 8192, 16384, 1 << 20, 65536]);
  expect(TEXT_SNIFFS[0].head('json')).toBe(GEOJSON_SNIFF_BYTES);
  expect(TEXT_SNIFFS[0].head('kml')).toBe(4096);
});
test('見本で、どの見分けも 1 度は当たる (同じ答えが「どれも外れ」だけで揃っていない)', () => {
  const hit = { isGeo: 0, isLx: 0, isBed: 0, soilKind: 0, isPts: 0, gridKind: 0 } as Record<string, number>;
  for (const [ext, s] of SAMPLES) for (const [k, v] of Object.entries(sniffText(ext, enc(s), DataTree.formatOf(ext)))) if (v) hit[k]++;
  expect(hit).toEqual({ isGeo: 2, isLx: 1, isBed: 1, soilKind: 1, isPts: 2, gridKind: 2 });
});