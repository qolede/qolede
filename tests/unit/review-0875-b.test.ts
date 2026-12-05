// @vitest-environment happy-dom
// 【追加 0.875】0.848 のレビュー (担当 B) の直しの試験。IFC の属性の節の掛け算・GML 2 の座標の順・STEP の木の行・SAF の属性セットの引き方・
// データの木の大きな配列・E57 の定数の走査・LandXML の Property の名前・対応形式の一覧。
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, test } from 'vitest';
import { readIfc } from '../../src/app/formats/ifc/ifc-read';
import { GeoMap } from '../../src/app/formats/geo/geo-map';
import { StepView } from '../../src/app/formats/step/step-view';
import { SxfSaf } from '../../src/app/formats/cad/sxf-saf';
import { DataParse } from '../../src/app/formats/data/data-parse';
import { DataShow } from '../../src/app/formats/data/data-show';
import { DataSearch } from '../../src/app/formats/data/data-search';
import { DataOpen } from '../../src/app/formats/data/data-open';
import { DataRows } from '../../src/app/formats/data/data-rows';
import { DataTreeState } from '../../src/app/formats/data/data-state';
import { PointRead } from '../../src/app/formats/points/point-read';
import { FileTypeConfig } from '../../src/app/delivery/file-kinds';
import { IFC_DETAIL_SECTIONS, IFC_TREE_PAGE } from '../../src/common/limits';

describe('B1 IFC: 関係が同じ参照を繰り返しても、属性の節は掛け算にならない', () => {
  const head = ['ISO-10303-21;', 'HEADER;', "FILE_SCHEMA(('IFC4'));", 'ENDSEC;', 'DATA;',
    "#1=IFCPROJECT('0000000000000000000001',$,'P',$,$,$,$,$,$);", "#10=IFCWALL('0000000000000000000002',$,'W',$,$,$,$,$,$);",
    "#11=IFCWALL('0000000000000000000009',$,'W2',$,$,$,$,$,$);"];
  const pset = (id: number, name: string, vals: string[]) => vals.map((v, i) => '#' + (id + 1 + i) + "=IFCPROPERTYSINGLEVALUE('" + v + "',$,IFCLABEL('v'),$);")
    .concat('#' + id + "=IFCPROPERTYSET('0000000000000000000003',$,'" + name + "',$,(" + vals.map((_v, i) => '#' + (id + 1 + i)).join(',') + '));');
  const read = async (lines: string[]) => (await readIfc(new Blob([[...head, ...lines, 'ENDSEC;', 'END-ISO-10303-21;'].join('\n')]), 'utf-8', () => true))!;
  test('同じ物を 300 回・同じ定義を 300 回書いた関係: 節は 1 つ (0.874 までは 90,000)', async () => {
    const m = await read([...pset(20, 'Pset', ['a', 'b']),
      "#30=IFCRELDEFINESBYPROPERTIES('0000000000000000000004',$,$,$,(" + Array(300).fill('#10').join(',') + '),IFCPROPERTYSETDEFINITIONSET((' + Array(300).fill('#20').join(',') + ')));']);
    const d = m.detail(10);
    expect(d.sections.map(s => s.title)).toEqual(['Pset']);
    expect(d.sections[0].rows.map(r => r.name)).toEqual(['a', 'b']);
  });
  test('別々の関係が同じ定義を付けても 1 回だけ。違う定義・ほかの物は今までどおり', async () => {
    const m = await read([...pset(20, 'PsetA', ['a']), ...pset(40, 'PsetB', ['b']),
      "#30=IFCRELDEFINESBYPROPERTIES('0000000000000000000004',$,$,$,(#10,#11),#20);",
      "#31=IFCRELDEFINESBYPROPERTIES('0000000000000000000005',$,$,$,(#10),#20);",
      "#32=IFCRELDEFINESBYPROPERTIES('0000000000000000000006',$,$,$,(#10),IFCPROPERTYSETDEFINITIONSET((#40,#20)));"]);
    expect(m.detail(10).sections.map(s => s.title)).toEqual(['PsetA', 'PsetB']);
    expect(m.detail(11).sections.map(s => s.title)).toEqual(['PsetA']);
  });
  test('節の数の上限を超えたら、知らせの 1 節を足して止める', async () => {
    const n = IFC_DETAIL_SECTIONS + 500, lines: string[] = ["#20=IFCPROPERTYSINGLEVALUE('a',$,IFCLABEL('v'),$);"];
    for (let i = 0; i < n; i++) lines.push('#' + (100 + i) + "=IFCPROPERTYSET('0000000000000000000003',$,'P" + i + "',$,(#20));");
    lines.push("#30=IFCRELDEFINESBYPROPERTIES('0000000000000000000004',$,$,$,(#10),IFCPROPERTYSETDEFINITIONSET((" + Array.from({ length: n }, (_x, i) => '#' + (100 + i)).join(',') + ')));');
    const d = (await read(lines)).detail(10);
    expect(d.sections.length).toBe(IFC_DETAIL_SECTIONS + 1);
    expect(d.sections[IFC_DETAIL_SECTIONS - 1].title).toBe('P' + (IFC_DETAIL_SECTIONS - 1));
    expect(d.sections[IFC_DETAIL_SECTIONS].title).toBe('(省略)');
    expect(d.sections[IFC_DETAIL_SECTIONS].rows[0].name).toContain('省きました');
  });
});

describe('B2 GML: 緯度が先の名前の座標系でも、明らかに経度,緯度なら経度が先', () => {
  const gml2 = (srs: string, pt: string, line: string) => `<?xml version="1.0"?>
<ogr:FeatureCollection xmlns:ogr="http://ogr.maptools.org/" xmlns:gml="http://www.opengis.net/gml">
 <gml:featureMember><ogr:pt fid="pt.0"><ogr:geometryProperty>
  <gml:Point srsName="${srs}"><gml:coordinates>${pt}</gml:coordinates></gml:Point>
 </ogr:geometryProperty><ogr:name>Tokyo</ogr:name></ogr:pt></gml:featureMember>
 <gml:featureMember><ogr:ln fid="ln.0"><ogr:geometryProperty>
  <gml:LineString srsName="${srs}"><gml:coordinates>${line}</gml:coordinates></gml:LineString>
 </ogr:geometryProperty></ogr:ln></gml:featureMember>
</ogr:FeatureCollection>`;
  const geoms = (text: string) => GeoMap.clean(GeoMap.convert(text, 'gml')).map(f => f.geometry);
  const want = [{ type: 'Point', coordinates: [139.767, 35.681] }, { type: 'LineString', coordinates: [[139.7, 35.6], [139.8, 35.7]] }];
  for (const srs of ['EPSG:4326', 'EPSG:4612', 'EPSG:6668', 'http://www.opengis.net/gml/srs/epsg.xml#4326']) {
    test('GML 2 の ' + srs + ' の経度,緯度 (0.874 までは 1 つも描けなかった)', () => {
      expect(geoms(gml2(srs, '139.767,35.681', '139.70,35.60 139.80,35.70'))).toEqual(want);
    });
  }
  for (const srs of ['EPSG:6668', 'urn:ogc:def:crs:EPSG::4326', 'fguid:jgd2011.bl']) {
    test('緯度,経度の正しいデータ (' + srs + ') は今までどおり', () => {
      expect(geoms(gml2(srs, '35.681,139.767', '35.60,139.70 35.70,139.80'))).toEqual(want);
    });
  }
  test('日本の外の緯度,経度 (パリ) も今までどおり緯度が先', () => {
    const g = GeoMap.convert(gml2('urn:ogc:def:crs:EPSG::4326', '48.85,2.35', '48.8,2.3 48.9,2.4'), 'gml').features.map(f => f.geometry);
    expect(g[0]).toEqual({ type: 'Point', coordinates: [2.35, 48.85] });
  });
  test('CRS84 は今までどおり経度が先', () => {
    expect(geoms(gml2('urn:ogc:def:crs:OGC:1.3:CRS84', '139.767,35.681', '139.70,35.60 139.80,35.70'))).toEqual(want);
  });
});

describe('B3 STEP の木: 3D で選んだ部品が「続きを出す」の後ろでも行を出す', () => {
  const part = (ord: number) => ({ ord, name: 'P' + ord, tris: 1, faces: 1, color: null, box: [0, 0, 0, 1, 1, 1] });
  function setup(tree: unknown, nParts: number) {
    const host = document.createElement('div');
    document.body.appendChild(host);
    StepView.dispose();
    StepView.wrap = host as HTMLElement;
    StepView.format = 'step' as any;
    StepView.layout();
    StepView.geom = { tree, parts: Array.from({ length: nParts }, (_, i) => part(i)), batches: [], tris: nParts, rest: 0 } as any;
    StepView.buildTree();
  }
  test('最上段の続きの後ろの部品', () => {
    const n = IFC_TREE_PAGE + 100;
    setup({ name: '', meshes: [], children: Array.from({ length: n }, (_, i) => ({ name: 'N' + i, meshes: [i], children: [] })) }, n);
    const near = StepView.rowOfMesh(10) as number, far = StepView.rowOfMesh(n - 1) as number;
    StepView.select(near);
    expect(StepView.rows.get(near)?.classList.contains('ifc-sel')).toBe(true);
    expect(StepView.rows.has(far)).toBe(false);
    StepView.select(far);
    expect(StepView.rows.get(far)?.classList.contains('ifc-sel')).toBe(true);   // 0.874 までは行が作られなかった
  });
  test('途中の親が続きの後ろにある部品', () => {
    const n = IFC_TREE_PAGE + 100;
    const subs = Array.from({ length: n }, (_, i) => ({ name: 'S' + i, meshes: [], children: [{ name: 'a' + i, meshes: [i * 2], children: [] }, { name: 'b' + i, meshes: [i * 2 + 1], children: [] }] }));
    setup({ name: '', meshes: [], children: [{ name: 'A', meshes: [], children: subs }] }, n * 2);
    const far = StepView.rowOfMesh(n * 2 - 1) as number;
    StepView.select(far);
    expect(StepView.rows.get(far)?.classList.contains('ifc-sel')).toBe(true);
    StepView.dispose();
  });
});

describe('B4 SAF: 属性セットを表で引く', () => {
  test('数え方は今までどおり (番号で指す・直に書く・同じ鍵は先に出たもの・無い番号は数えない)', () => {
    const r = SxfSaf.parse('<SxfAttributeXML version="3.1">' +
      '<AttributeSet name="A" version="1" designedBy="x">id1</AttributeSet><AttributeSet name="B" version="1" designedBy="x">id2</AttributeSet>' +
      '<AttributeSet name="A2" version="1" designedBy="x">id1</AttributeSet>' +
      '<Figure id="1"><AttrSetRef id="id1"/><AttrSetRef id="id1"/></Figure>' +
      '<Figure id="2"><AttrSetRef id="id2"/><AttributeSet name="A" version="1" designedBy="x"/></Figure>' +
      '<Figure id="3"><AttributeSet name="C" version="2" designedBy="y"/><AttrSetRef id="none"/></Figure>' +
      '<Figure id="4"><AttributeSet name="C" version="2" designedBy="y"/></Figure></SxfAttributeXML>');
    expect(r.figures).toBe(4);
    expect(r.sets.map(s => [s.id, s.name, s.figures])).toEqual([['id1', 'A', 2], ['id2', 'B', 1], ['id1', 'A2', 0], ['', 'C', 2]]);
  });
  test('セットと図形が 2 万ずつでも 2 乗の時間にならない (0.874 までは 14 秒ほど)', () => {
    const n = 20000, p: string[] = ['<SxfAttributeXML version="3.1">'];
    for (let i = 0; i < n; i++) p.push('<AttributeSet name="s' + i + '">id' + i + '</AttributeSet>');
    for (let i = 0; i < n; i++) p.push('<Figure id="' + i + '"><AttrSetRef id="id' + (n - 1 - (i % 7)) + '"/><AttributeSet name="t' + i + '"/></Figure>');
    p.push('</SxfAttributeXML>');
    const t0 = performance.now();
    const r = SxfSaf.parse(p.join(''));
    expect(performance.now() - t0).toBeLessThan(6000);
    expect(r.sets.length).toBe(n * 2);
    expect(r.sets[n - 1].figures).toBe(Math.ceil(n / 7));
  });
});

describe('B5 データの木: 大きな配列の子は、概要・検索・すべて開くでも読まれた分だけ作る', () => {
  const made = (ks: unknown[]) => Object.keys(ks).length;   // 作られた子の数 (作っていない番号は穴のまま)
  test('100 万件の配列: 概要と検索は上限の数までしか子を作らない (0.874 までは全部)', () => {
    const N = 1000000;
    const p = DataParse.parse('[' + Array.from({ length: N }, (_, i) => i % 10).join(',') + ']', 'json');
    const host = document.createElement('div');
    document.body.appendChild(host);
    DataShow.show(host, p, 'a.json');
    expect(made(p.top)).toBeLessThanOrEqual(DataTreeState.CHUNK + 1);
    const st = DataShow.stats()!;
    expect(st).toMatchObject({ nodes: DataTreeState.WALK_MAX + 1, depth: 1, cut: true });
    expect(made(p.top)).toBeLessThanOrEqual(DataTreeState.WALK_MAX);
    DataSearch.search('zzz');
    expect(DataTreeState.hitCut).toBe(true);
    expect(made(p.top)).toBeLessThanOrEqual(DataTreeState.WALK_MAX);
    host.remove();
  });
  test('概要の数と深さ・検索の当たりの順は今までどおり', () => {
    const p = DataParse.parse('{"a":[1,{"b":[2,3]},4],"c":{"d":5},"e":6}', 'json');
    const host = document.createElement('div');
    document.body.appendChild(host);
    DataShow.show(host, p, 'a.json');
    expect(DataShow.stats()).toMatchObject({ nodes: 10, depth: 4, cut: false });
    const big = DataParse.parse(JSON.stringify({ list: Array.from({ length: 5000 }, (_, i) => (i === 4321 || i === 7 ? 'needle' : 'x' + i)), tail: 'needle' }), 'json');
    DataShow.show(host, big, 'b.json');
    DataSearch.search('needle');
    expect(DataTreeState.hits.map(c => c[c.length - 1].p)).toEqual(['list[7]', 'list[4321]', 'tail']);
    // 当たりの行を出しても、手前の子を全部は作らない (位置は番号で引く)
    const list = DataParse.kids(big.top[0]);
    DataSearch.step(1); DataSearch.step(1);
    expect(list[4321].el).toBeTruthy();
    expect(DataSearch.at(list, list[4321])).toBe(4321);
    expect(DataSearch.at(big.top, big.top[1])).toBe(1);
    host.remove();
  });
  test('すべて開く: 出ている行だけを見て、配列の残りの子は作らない', () => {
    const p = DataParse.parse(JSON.stringify({ a: Array.from({ length: 5000 }, (_, i) => [i]), b: { c: [1] } }), 'json');
    const host = document.createElement('div');
    document.body.appendChild(host);
    DataShow.show(host, p, 'c.json');
    DataOpen.openAll();
    const a = DataParse.kids(p.top[0]);
    expect(made(a)).toBeLessThanOrEqual(DataTreeState.CHUNK + 1);
    expect(DataOpen.isOpen(a[0])).toBe(true);
    expect(DataOpen.isOpen(a[DataTreeState.CHUNK - 1])).toBe(true);
    expect(DataOpen.isOpen(DataParse.kids(p.top[1])[0])).toBe(true);
    host.remove();
  });
});

describe('B6 E57: 全部の項目が定数の走査', () => {
  const PAGE = 1024, PAY = 1020;
  const phys = (l: number) => Math.floor(l / PAY) * PAGE + (l % PAY);
  function build(count: string): File {
    const pk = new Uint8Array(12);   // 1 つの組: 本数 3、長さ 0 が 3 本
    pk[0] = 1; pk[2] = 11; pk[4] = 3;
    const headLogical = 48, dataLogical = headLogical + 32, xmlLogical = dataLogical + pk.length;
    const xml = '<?xml version="1.0" encoding="UTF-8"?><e57Root type="Structure" xmlns="http://www.astm.org/COMMIT/E57/2010-e57-v1.0"><data3D type="Vector" allowHeterogeneousChildren="1"><vectorChild type="Structure">' +
      '<points type="CompressedVector" fileOffset="' + phys(headLogical) + '" recordCount="' + count + '"><prototype type="Structure">' +
      '<cartesianX type="Integer" minimum="1" maximum="1"/><cartesianY type="Integer" minimum="2" maximum="2"/><cartesianZ type="Integer" minimum="3" maximum="3"/>' +
      '</prototype><codecs type="Vector" allowHeterogeneousChildren="1"/></points></vectorChild></data3D></e57Root>';
    const xmlBytes = new TextEncoder().encode(xml);
    const total = xmlLogical + xmlBytes.length;
    const logical = new Uint8Array(total), dv = new DataView(logical.buffer);
    logical.set(new TextEncoder().encode('ASTM-E57'), 0);
    dv.setUint32(8, 1, true);
    const physLen = Math.ceil(total / PAY) * PAGE;
    dv.setBigUint64(16, BigInt(physLen), true); dv.setBigUint64(24, BigInt(phys(xmlLogical)), true); dv.setBigUint64(32, BigInt(xmlBytes.length), true); dv.setBigUint64(40, BigInt(PAGE), true);
    logical[headLogical] = 1;
    dv.setBigUint64(headLogical + 8, BigInt(32 + pk.length), true);
    dv.setBigUint64(headLogical + 16, BigInt(phys(dataLogical)), true);
    logical.set(pk, dataLogical); logical.set(xmlBytes, xmlLogical);
    const out = new Uint8Array(physLen);
    for (let p = 0; p * PAY < total; p++) out.set(logical.subarray(p * PAY, Math.min(total, (p + 1) * PAY)), p * PAGE);
    return new File([out], 'c.e57');
  }
  test('点の数が上限より少ないときは今までどおり全部の点', async () => {
    const ps = (await PointRead.read(build('700'), { cap: 1000 }))!;
    expect(ps.n).toBe(700);
    expect(ps.total).toBe(700);
  });
  test('間引くときは、取る点の数が今までと同じ (10 万点を 1,000 点に)', async () => {
    const ps = (await PointRead.read(build('100000'), { cap: 1000 }))!;
    expect(ps.n).toBe(1000);
    expect(ps.total).toBe(100000);
    expect([ps.min, ps.max]).toEqual([[1, 2, 3], [1, 2, 3]]);
  });
  test('recordCount が 1 兆でもすぐ終わる (0.874 までは 100 万点あたり 60 ms ほどで、終わらなかった)', async () => {
    const t0 = performance.now();
    const ps = (await PointRead.read(build('1000000000000'), { cap: 1000 }))!;
    expect(performance.now() - t0).toBeLessThan(5000);
    expect(ps.n).toBe(1000);
    expect(ps.total).toBe(1e12);
  });
  for (const bad of ['1e400', '-5', '1.5', 'abc']) {
    test('recordCount が ' + bad + ' なら断る', async () => {
      await expect(PointRead.read(build(bad), { cap: 1000 })).rejects.toThrow('recordCount');
    });
  }
});

describe('B7 LandXML: Property の label が Object から継いだ名前でも関数の中身を出さない', () => {
  test('constructor・toString と、表にある名前', () => {
    const xml = '<LandXML xmlns="http://www.landxml.org/schema/LandXML-1.2" version="1.2"><Alignments><Alignment name="a"><Feature>' +
      '<Property label="constructor" value="1"/><Property label="toString" value="2"/></Feature></Alignment></Alignments></LandXML>';
    const p = DataParse.parse(xml, 'xml');
    const doc = (p.top[0].v as Element).ownerDocument!;
    const texts = Array.from(doc.getElementsByTagName('Property')).map(el => {
      const e = DataParse.xmlEnt(el, '', 0, 'Property');
      return [DataRows.headSpans(e, p).map(s => s.textContent).join(''), DataSearch.textOf(e, p)];
    });
    for (const [row, find] of texts) { expect(row).not.toContain('function'); expect(find).not.toContain('function'); }
    expect(texts[0][0]).toContain('constructor = 1');
  });
});

describe('B8 対応形式の一覧 (docs/format-catalog.md と起動画面のデータ) は、実際に対応している拡張子と合う', () => {
  const root = path.resolve(__dirname, '../..');
  const js = fs.readFileSync(path.join(root, 'src/scripts/format-catalog.js'), 'utf8');
  const m = /const QD_FORMATS = (\[[\s\S]*?\]);\n/.exec(js)!;   // 【変更 0.912】後ろの QD_FORMAT_STD は無くした
  const groups = JSON.parse(m[1]) as { id: string; note: string; rows: { ext: string[] }[] }[];
  test('群ごとの拡張子が FileTypeConfig と同じ (0.874 までは odp・音声・JPEG XR・STEP などが無かった)', () => {
    const got: Record<string, string[]> = {};
    for (const g of groups) got[g.id] = g.rows.flatMap(r => r.ext).sort();
    const want: Record<string, string[]> = {};
    for (const [k, v] of Object.entries(FileTypeConfig)) want[k] = v.exts.slice().sort();
    expect(got).toEqual(want);
  });
  test('同じ拡張子が 2 行に出ない・「未対応」の古い文が無い', () => {
    const all = groups.flatMap(g => g.rows.flatMap(r => r.ext));
    expect(new Set(all).size).toBe(all.length);
    expect(groups.map(g => g.note).join('')).not.toContain('odp は未対応');
  });
  test('正本の md にも同じ行がある', () => {
    const md = fs.readFileSync(path.join(root, 'docs/format-catalog.md'), 'utf8');
    for (const g of groups) for (const r of g.rows) expect(md).toContain('| ' + r.ext.join(', ') + ' |');
  });
});
