// @vitest-environment happy-dom
// 【追加 0.558】formats/data/data-tree.ts を分ける前のコードで取った記録 (__snapshots__) と比べる安全網。
// show が作る DOM・検索の結果・stats・kids・parse の出力を形式ごとに見る。記録は分割の前の 0.547 のコードで作った。
import { afterEach, describe, expect, test } from 'vitest';
import { DataTree } from '../../src/app/formats/data/data-tree';
import { LandXml } from '../../src/app/formats/landxml/landxml-summary';
import { XmlInTree } from '../../src/app/delivery/xml-in-tree';
import { isTreeManagementXml } from '../../src/app/delivery/xml-in-tree';

const EVIL = '<img src=x onerror=a>&"';
const INPUTS: Record<string, { text: string; fmt: 'json' | 'yaml' | 'xml' | 'ndjson'; q: string }> = {
  json: { fmt: 'json', q: 'needle', text: JSON.stringify({ a: 1, b: { c: [true, null, 'needle'], 'x y': EVIL }, empty: {}, list: [], d: 1.5, s: EVIL }) },
  ndjson: { fmt: 'ndjson', q: '2', text: '{"a":1}\n\n{bad}\n[2]\n' },
  yaml: { fmt: 'yaml', q: 'needle', text: 'a: &a\n  next: *a\nb: [x, y]\nd: 2020-01-02\nz: needle\n---\nsecond: 1\n' },
  xml: { fmt: 'xml', q: 'needle', text: '<?xml version="1.0"?>\n<!DOCTYPE r SYSTEM "R.DTD">\n<!-- c -->\n<r v="1"><a>x</a><b/><a>needle</a><?pi q?><c k="&lt;">t<d/></c></r>' },
  kml: { fmt: 'xml', q: 'Tokyo', text: '<kml xmlns="http://www.opengis.net/kml/2.2"><Document><Placemark><name>Tokyo</name><Point><coordinates>139.7,35.6</coordinates></Point></Placemark></Document></kml>' },
  landxml: { fmt: 'xml', q: '線形', text: '<LandXML version="1.2" xmlns="http://www.landxml.org/schema/LandXML-1.2"><Units><Metric linearUnit="meter"/></Units><Project name="工事"><Feature><Property label="applicationCriterion" value="MlitLandXmlVer.1.8"/></Feature></Project><Application name="A" version="1"/><CoordinateSystem epsgCode="6677"/><Alignments><Alignment name="L1"/></Alignments><Surfaces><Surface name="S" desc="FinishedGrade"><Definition><Pnts><P id="1">1 2 3</P></Pnts><Faces><F>1 1 1</F></Faces></Definition></Surface></Surfaces></LandXML>' },
};
const plain = (e: any, depth = 0): unknown => ({
  k: e.k, p: e.p, d: e.d, idx: e.idx, bad: e.bad, loop: e.loop ? e.loop.p : undefined, branch: DataTree.isBranch(e), n: DataTree.kidCount(e),
  kids: depth < 6 && DataTree.isBranch(e) ? DataTree.kids(e).map((c: any) => plain(c, depth + 1)) : undefined,
});

describe('分ける前と同じ', () => {
  afterEach(() => { DataTree.dispose(); document.body.textContent = ''; });
  for (const [name, t] of Object.entries(INPUTS)) {
    test(name + ': parse・kids', () => {
      const p = DataTree.parse(t.text, t.fmt);
      expect({ fmt: p.fmt, xml: p.xml, landxml: p.landxml, top: p.top.map(e => plain(e)) }).toMatchSnapshot();
    });
    test(name + ': show・search・stats', () => {
      const host = document.createElement('div');
      document.body.appendChild(host);
      DataTree.show(host, DataTree.parse(t.text, t.fmt), name);
      const shown = host.innerHTML;
      const stats = DataTree.stats();
      DataTree.search(t.q);
      const hits = DataTree.hits.map(c => c.map(e => e.p));
      const count = host.querySelector('.dt-count')?.textContent;
      const path = host.querySelector('.dt-path')?.textContent;
      const marked = host.innerHTML;
      DataTree.step(1);
      const at = DataTree.hitAt;
      DataTree.closeAll();
      const closed = host.innerHTML;
      DataTree.openAll();
      expect({ shown, stats, hits, count, path, marked, at, closed, opened: host.innerHTML, sel: DataTree.sel ? DataTree.sel.p : null }).toMatchSnapshot();
    });
  }
  test('誤りの文', () => {
    const msg = (text: string, fmt: 'json' | 'yaml' | 'xml' | 'ndjson') => { try { DataTree.parse(text, fmt); return 'ok'; } catch (e) { return (e as Error).message; } };
    expect([msg('{"a": [1, 2,]\n}', 'json'), msg('{"a": 1,\n "b": tru}', 'json'), msg('{"a"', 'json'), msg('a: [1, 2\nb: 3\n', 'yaml'), msg('{bad}\n', 'ndjson'), msg('<a><b></a>', 'xml')]).toMatchSnapshot();
  });
  test('formatOf・formatName・pretty・LIMIT', () => {
    expect([['json', 'kml', 'jsonl', 'yml', 'txt'].map(e => [DataTree.formatOf(e), DataTree.formatName(e)]), DataTree.pretty('{"a":1}', 'json'), DataTree.pretty('{', 'json'), DataTree.pretty('a: 1', 'yaml'), DataTree.LIMIT]).toMatchSnapshot();
  });
  test('LandXml の hint・summary・box', () => {
    const doc = new DOMParser().parseFromString(INPUTS.landxml.text, 'application/xml');
    const rows = LandXml.summary(doc);
    expect([rows, LandXml.box(rows || []).outerHTML, LandXml.hint(doc.getElementsByTagName('Surface')[0]), LandXml.summary(new DOMParser().parseFromString('<a/>', 'application/xml'))]).toMatchSnapshot();
  });
  test('XmlInTree の hides', () => {
    const save = XmlInTree.show;
    XmlInTree.show = true;
    const on = [XmlInTree.hides('xml', ['xml', 'dtd']), XmlInTree.hides('dtd', ['xml', 'dtd']), XmlInTree.hides('txt', ['xml'])];
    XmlInTree.show = false;
    // 【変更 0.922】設定で隠すのは管理ファイルだけ。LandXML・BEDnnnn.XML などはいつも出す
    const off = ['root/INDEX_C.XML', 'root/PHOTO/PHOTO.XML', 'root/BORING/BORING.XML', 'root/ICON/LandXML_設計.xml',
      'root/BORING/DATA/BED0001.XML', 'root/OTHRS/ORG001/OTHRS.XML', 'root/DATA.XML'].map(p => XmlInTree.hides('xml', ['xml'], p));
    XmlInTree.show = save;
    expect([on, off]).toEqual([[false, true, false], [true, true, true, false, false, false, false]]);
  });
  test('isTreeManagementXml', () => {
    expect(['INDEX_D.XML', 'p/index_c.xml', 'p/Photo/photo.xml', 'p\\DRAWINGF\\DRAWINGF.XML', 'p/PHOTO/PIC/P0000001.XML', 'PHOTO.XML', 'p/PHOTO/PHOTO.DTD']
      .map(isTreeManagementXml)).toEqual([true, true, true, true, false, false, false]);
  });
  // 【追加 0.938】923-01: 測量成果の管理ファイル (SURV_xxx.XML) は管理ファイル。根が LandXML のもの・大きくて読まなかったものは名前が管理ファイルの形でも出す
  test('isTreeManagementXml (0.938)', () => {
    expect([isTreeManagementXml('r/SURVEY/KITEN/SURV_KTN.XML'), isTreeManagementXml('r/SURVEY/SURV_DOC.XML'), isTreeManagementXml('r/SURVEY/KITEN/SURV_KTN_1.XML'),
      isTreeManagementXml('r/LANDXML/LANDXML.XML'), isTreeManagementXml('r/LANDXML/LANDXML.XML', 'LandXML'), isTreeManagementXml('r/LANDXML/LANDXML.XML', '#large'),
      isTreeManagementXml('r/PHOTO/PHOTO.XML', 'photodata')]).toEqual([true, true, false, true, false, false, true]);
    const save = XmlInTree.show;
    XmlInTree.show = false;
    const r = [XmlInTree.hides('xml', ['xml'], 'r/LANDXML/LANDXML.XML', 'LandXML'), XmlInTree.hides('xml', ['xml'], 'r/SURVEY/KITEN/SURV_KTN.XML', 'surveydata')];
    XmlInTree.show = save;
    expect(r).toEqual([false, true]);
  });
});

describe('summary と chainOf', () => {
  test('summary は入れ物の数と、最初の幾つかの値を添える', () => {
    const e = (v: unknown) => ({ k: null, v, p: '', d: 0 });
    expect(DataTree.summary(e([1, 2, 3]))).toBe('[ 3 件 ]');
    expect(DataTree.summary(e({ a: 1, b: 'x', c: {} }))).toBe('{ 3 項目 }  a: 1, b: x');
    expect(DataTree.summary(e({ a: 1, b: 2, c: 3, d: 4 }))).toBe('{ 4 項目 }  a: 1, b: 2, c: 3');
    expect(DataTree.summary(e({ long: 'x'.repeat(100) }))).toBe('{ 1 項目 }');
    const el = new DOMParser().parseFromString('<a><b/><c/></a>', 'application/xml').documentElement;
    expect(DataTree.summary(e(el))).toBe('… 2 要素');
    expect(DataTree.summary(e(new DOMParser().parseFromString('<a/>', 'application/xml').documentElement))).toBe('…');
  });
  test('chainOf は上の段から並べ、見えない根を含めない', () => {
    const root = { k: null, v: null, p: '', d: -1 };
    const a = { k: 'a', v: 1, p: 'a', d: 0, up: root }, b = { k: 'b', v: 1, p: 'a.b', d: 1, up: a }, c = { k: 'c', v: 1, p: 'a.b.c', d: 2, up: b };
    expect(DataTree.chainOf(c).map(x => x.p)).toEqual(['a', 'a.b', 'a.b.c']);
    expect(DataTree.chainOf(root)).toEqual([]);
  });
});
