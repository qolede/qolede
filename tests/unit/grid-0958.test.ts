// @vitest-environment happy-dom
// 【追加 0.958】グリッドデータ (数値標高モデル) の読み取り (GridRead)。見本は公開の仕様の形でその場で作る
import { describe, expect, test } from 'vitest';
import { GridRead, XyzGrid, gridCrsOfSrs } from '../../src/app/formats/geo/grid-read';
import { gridShade, niceStep, gridMesh, gridSample } from '../../src/app/formats/geo/grid-view';

// 基盤地図情報の数値標高モデルの形 (GridCoverage、+x-y、tupleList は「種別,値」)
function fgDem(nx: number, ny: number, val: (i: number, j: number) => number | null, opts: { start?: [number, number]; srs?: string; skipTail?: number } = {}) {
  const [sx, sy] = opts.start || [0, 0];
  const rows: string[] = [];
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    if (j * nx + i < sy * nx + sx) continue;
    const v = val(i, j);
    rows.push(v === null ? 'データなし,-9999.' : '地表面,' + v.toFixed(2));
  }
  if (opts.skipTail) rows.splice(rows.length - opts.skipTail);
  return `<?xml version="1.0" encoding="UTF-8"?>
<Dataset xmlns:gml="http://www.opengis.net/gml/3.2" xmlns="http://fgd.gsi.go.jp/spec/2008/FGD_GMLSchema" gml:id="Dataset1">
<description>テスト</description>
<DEM gml:id="DEM001"><fid>x</fid><type>5mメッシュ（標高）</type><mesh>53394611</mesh>
<coverage gml:id="DEM001-3">
<gml:boundedBy><gml:Envelope srsName="${opts.srs || 'fguuid:jgd2011.bl'}"><gml:lowerCorner>35.0 139.0</gml:lowerCorner><gml:upperCorner>35.01 139.02</gml:upperCorner></gml:Envelope></gml:boundedBy>
<gml:gridDomain><gml:Grid dimension="2" gml:id="DEM001-4"><gml:limits><gml:GridEnvelope><gml:low>0 0</gml:low><gml:high>${nx - 1} ${ny - 1}</gml:high></gml:GridEnvelope></gml:limits><gml:axisLabels>x y</gml:axisLabels></gml:Grid></gml:gridDomain>
<gml:rangeSet><gml:DataBlock><gml:rangeParameters><QuantityList uom="DEM構成点"></QuantityList></gml:rangeParameters><gml:tupleList>
${rows.join('\n')}
</gml:tupleList></gml:DataBlock></gml:rangeSet>
<gml:coverageFunction><gml:GridFunction><gml:sequenceRule order="+x-y">Linear</gml:sequenceRule><gml:startPoint>${sx} ${sy}</gml:startPoint></gml:GridFunction></gml:coverageFunction>
</coverage></DEM></Dataset>`;
}

describe('JPGIS の GridCoverage (基盤地図情報の形)', () => {
  test('見分け・大きさ・位置・北の行から並ぶ', () => {
    const xml = fgDem(4, 3, (i, j) => 100 + i - j * 10);
    expect(GridRead.sniff('xml', xml.slice(0, 4096))).toBe('jpgis');
    expect(GridRead.sniff('xml', '<LandXML/>')).toBeNull();
    const g = GridRead.parse(xml, 'jpgis');
    expect([g.nx, g.ny]).toEqual([4, 3]);
    expect(g.crs.kind).toBe('geo');
    // 北西の升 (row 0, col 0) が最初の値
    expect(g.z[0]).toBeCloseTo(100);
    expect(g.z[3]).toBeCloseTo(103);
    expect(g.z[2 * 4]).toBeCloseTo(80);
    expect(g.aff.c).toBeCloseTo(139.0); expect(g.aff.f).toBeCloseTo(35.01);
    expect(g.aff.a).toBeCloseTo(0.005); expect(g.aff.e).toBeCloseTo(-0.01 / 3);
    expect([g.zmin, g.zmax]).toEqual([80, 103]);
    expect(g.meta.find(m => m[0] === 'メッシュ番号')![1]).toBe('53394611');
  });
  test('startPoint と足りない値、データなし', () => {
    const xml = fgDem(5, 2, (i) => (i === 4 ? null : 7), { start: [2, 0], skipTail: 1 });
    const g = GridRead.parse(xml, 'jpgis');
    expect(Number.isNaN(g.z[0]) && Number.isNaN(g.z[1])).toBe(true);
    expect(g.z[2]).toBeCloseTo(7);
    expect(Number.isNaN(g.z[4])).toBe(true);    // データなし
    expect(Number.isNaN(g.z[9])).toBe(true);    // 足りない
    expect(g.notes.join()).toMatch(/3 升目から/);
    expect(g.valid).toBe(6);
  });
  test('平面直角の srsName (X 北・Y 東の順)', () => {
    const xml = fgDem(2, 2, () => 1, { srs: 'fguuid:jgd2011.pr.9' }).replace('35.0 139.0', '-1000 2000').replace('35.01 139.02', '-980 2040');
    const g = GridRead.parse(xml, 'jpgis');
    expect(g.crs).toMatchObject({ kind: 'plane', zone: 9 });
    expect(g.aff.c).toBeCloseTo(2000);   // 西の端 = Y の最小
    expect(g.aff.f).toBeCloseTo(-980);   // 北の端 = X の最大
    expect(g.aff.a).toBeCloseTo(20); expect(g.aff.e).toBeCloseTo(-10);
  });
  test('座標系の名前', () => {
    expect(gridCrsOfSrs('fguuid:jgd2011.bl').kind).toBe('geo');
    expect(gridCrsOfSrs('EPSG:6677')).toMatchObject({ kind: 'plane', zone: 9 });
    expect(gridCrsOfSrs('JGD2000 / 9 (X,Y)')).toMatchObject({ kind: 'plane', zone: 9 });
    expect(gridCrsOfSrs('EPSG:4301').kind).toBe('tokyo');
    expect(gridCrsOfSrs('').kind).toBe('unknown');
  });
});

describe('JPGIS の RectifiedGridCoverage', () => {
  test('origin と offsetVector、+x+y (南の行から)', () => {
    const vals = [1, 2, 3, 4, 5, 6];   // 3 列 × 2 行。南の行が先
    const xml = `<gml:RectifiedGridCoverage xmlns:gml="http://www.opengis.net/gml/3.2" gml:id="c">
<gml:domainSet><gml:RectifiedGrid gml:id="g" dimension="2" srsName="EPSG:6677"><gml:limits><gml:GridEnvelope><gml:low>0 0</gml:low><gml:high>2 1</gml:high></gml:GridEnvelope></gml:limits>
<gml:axisLabels>x y</gml:axisLabels><gml:origin><gml:Point gml:id="p"><gml:pos>-100 500</gml:pos></gml:Point></gml:origin>
<gml:offsetVector>0 1</gml:offsetVector><gml:offsetVector>1 0</gml:offsetVector></gml:RectifiedGrid></gml:domainSet>
<gml:rangeSet><gml:DataBlock><gml:rangeParameters/><gml:doubleOrNilReasonTupleList>${vals.join(' ')}</gml:doubleOrNilReasonTupleList></gml:DataBlock></gml:rangeSet>
<gml:coverageFunction><gml:GridFunction><gml:sequenceRule order="+x+y">Linear</gml:sequenceRule></gml:GridFunction></gml:coverageFunction></gml:RectifiedGridCoverage>`;
    expect(GridRead.sniff('gml', xml)).toBe('jpgis');
    const g = GridRead.parse(xml, 'jpgis');
    expect([g.nx, g.ny]).toEqual([3, 2]);
    expect(g.crs).toMatchObject({ kind: 'plane', zone: 9 });
    // 北の行 (y=1) が row 0 に来る
    expect(Array.from(g.z)).toEqual([4, 5, 6, 1, 2, 3]);
    expect(g.aff.c).toBeCloseTo(499.5); expect(g.aff.f).toBeCloseTo(-98.5); expect(g.aff.e).toBeCloseTo(-1);
  });
});

describe('ESRI ASCII グリッド', () => {
  test('見出しと値・NODATA', () => {
    const t = 'ncols 3\nnrows 2\nxllcorner 1000\nyllcorner -2000\ncellsize 0.5\nNODATA_value -9999\n1 2 3\n4 -9999 6\n';
    expect(GridRead.sniff('asc', t)).toBe('asc');
    const g = GridRead.parse(t, 'asc');
    expect([g.nx, g.ny]).toEqual([3, 2]);
    expect(g.z[0]).toBe(1); expect(Number.isNaN(g.z[4])).toBe(true);
    expect(g.aff).toMatchObject({ a: 0.5, c: 1000, e: -0.5, f: -1999 });
  });
});

describe('X・Y・Z の文字', () => {
  const lines: string[] = [];
  for (let j = 0; j < 20; j++) for (let i = 0; i < 30; i++) lines.push((-5000 + i * 1).toFixed(3) + ',' + (12000 + j * 1).toFixed(3) + ',' + (50 + i * 0.1 + j).toFixed(3));
  test('格子に並んだ点', () => {
    const t = lines.join('\r\n');
    expect(GridRead.sniff('txt', t.slice(0, 16384))).toBe('xyz');
    const c = new XyzGrid();
    c.push(t.slice(0, 1000), false); c.push(t.slice(1000));
    const g = c.finish()!;
    expect(g).not.toBeNull();
    expect([g.nx, g.ny]).toEqual([30, 20]);
    expect(g.valid).toBe(600);
    expect(g.z[0]).toBeCloseTo(50 + 19);    // 北西 = j 最大, i 0
    expect(g.aff.c).toBeCloseTo(-5000.5);
  });
  test('通し番号の列を飛ばす', () => {
    const t = lines.map((l, k) => (k + 1) + ' ' + l.replaceAll(',', ' ')).join('\n');
    const g = GridRead.parse(t, 'xyz');
    expect([g.nx, g.ny]).toEqual([30, 20]);
  });
  test('ばらばらの点は格子にしない', () => {
    let s = 1;
    const r = () => { s = (s * 16807) % 2147483647; return s / 2147483647; };
    const t = Array.from({ length: 500 }, () => [r() * 100, r() * 100, r()].map(v => v.toFixed(3)).join(' ')).join('\n');
    expect(GridRead.sniff('txt', t)).toBeNull();
    const c = new XyzGrid(); c.push(t);
    expect(c.finish()).toBeNull();
  });
});

describe('段彩・3D の部品', () => {
  test('色を塗る・等高線の幅・面の三角形・升の値', () => {
    const t = 'ncols 3\nnrows 2\nxllcorner 0\nyllcorner 0\ncellsize 1\nNODATA_value -9999\n1 2 3\n4 -9999 6\n';
    const g = GridRead.parse(t, 'asc');
    const img = gridShade(g, { lo: 1, hi: 6, shade: true, contour: 0, stride: 1 });
    expect(img.w).toBe(3); expect(img.h).toBe(2);
    expect(img.rgba[4 * 4 + 3]).toBe(0);          // 値なしは透明
    expect(img.rgba[3]).toBe(255);
    expect(niceStep(37)).toBe(1);
    expect(niceStep(80)).toBe(2);
    expect(niceStep(1234)).toBe(50);
    const m = gridMesh(g, 1);
    expect(m.tin.nTri).toBe(1);                    // 3 隅の値がそろう三角形は 1 つだけ
    expect(gridSample(g, 2.5, 1.5)).toBe(3);       // 北東の升
    expect(gridSample(g, 1.5, 0.5)).toBeNull();
  });
});
