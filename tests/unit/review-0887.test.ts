// @vitest-environment happy-dom
// 【追加 0.887】0.875 のコードレビュー (code-review-qolede-0875.md) の 875-I1・875-I2 の直しの試験
import { describe, expect, test } from 'vitest';
import { readIfc } from '../../src/app/formats/ifc/ifc-read';
import { GeoMap } from '../../src/app/formats/geo/geo-map';

describe('875-I1 IFC: 型と物の両方に付いた同じ定義は 1 回', () => {
  const head = ['ISO-10303-21;', 'HEADER;', "FILE_SCHEMA(('IFC4'));", 'ENDSEC;', 'DATA;',
    "#1=IFCPROJECT('0000000000000000000001',$,'P',$,$,$,$,$,$);", "#10=IFCWALL('0000000000000000000002',$,'W',$,$,$,$,$,$);"];
  const read = async (lines: string[]) => (await readIfc(new Blob([[...head, ...lines, 'ENDSEC;', 'END-ISO-10303-21;'].join('\n')]), 'utf-8', () => true))!;
  test('直の方で 1 回だけ出し、型だけのものは「(型から)」で出す', async () => {
    const m = await read([
      "#21=IFCPROPERTYSINGLEVALUE('a',$,IFCLABEL('v'),$);",
      "#20=IFCPROPERTYSET('0000000000000000000003',$,'PsetA',$,(#21));",
      "#22=IFCPROPERTYSET('0000000000000000000005',$,'PsetT',$,(#21));",
      "#40=IFCWALLTYPE('0000000000000000000006',$,'WT',$,$,(#20,#22),$,$,$,.STANDARD.);",
      "#41=IFCRELDEFINESBYTYPE('0000000000000000000007',$,$,$,(#10),#40);",
      "#30=IFCRELDEFINESBYPROPERTIES('0000000000000000000004',$,$,$,(#10),#20);"]);
    const titles = m.detail(10).sections.map(s => s.title);
    expect(titles.filter(t => t.startsWith('PsetA'))).toEqual(['PsetA']);
    expect(titles).toContain('PsetT (型から)');
  });
});

describe('875-I2 GML: 座標の順は図形の全部の点で決め、決まらない図形は同じ座標系の先の結果に合わせる', () => {
  const doc = (geoms: string[]) => `<?xml version="1.0"?>
<ogr:FeatureCollection xmlns:ogr="http://ogr.maptools.org/" xmlns:gml="http://www.opengis.net/gml">
${geoms.map(g => ` <gml:featureMember><ogr:f><ogr:geometryProperty>${g}</ogr:geometryProperty></ogr:f></gml:featureMember>`).join('\n')}
</ogr:FeatureCollection>`;
  const line = (c: string) => `<gml:LineString srsName="EPSG:4326"><gml:coordinates>${c}</gml:coordinates></gml:LineString>`;
  const geoms = (text: string) => GeoMap.clean(GeoMap.convert(text, 'gml')).map(f => f.geometry);
  test('先頭の点が曖昧でも、後ろの点で経度,緯度と分かれば経度が先', () => {
    // 先頭 (35,40) はどちらとも言えない。後ろの 2 点は明らかに経度,緯度
    expect(geoms(doc([line('35,40 139.7,35.6 139.8,35.7')]))[0]).toEqual({ type: 'LineString', coordinates: [[35, 40], [139.7, 35.6], [139.8, 35.7]] });
  });
  test('全部の点が曖昧な図形は、同じ座標系で先に決まった順に合わせる', () => {
    const g = geoms(doc([line('139.7,35.6 139.8,35.7'), line('35,40 36,41')]));
    expect(g[1]).toEqual({ type: 'LineString', coordinates: [[35, 40], [36, 41]] });
  });
});
