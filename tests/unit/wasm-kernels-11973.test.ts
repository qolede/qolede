// @vitest-environment happy-dom
// 【追加 0.11973】文書・納品の小さな処理 (rust/kernels の text_calc.rs・ifc_detail.rs・epub_book.rs) が、0.11951 までの TypeScript (tests/unit/ref/text-11973) と
// 同じかを、乱数の入力で比べる。回数は KERNELS_FUZZ (既定 300)、種は KERNELS_SEED
import { describe, expect, test } from 'vitest';
import { AppState } from '../../src/app/base/app-state';
import { buildClassTreeData } from '../../src/app/delivery/class-tree';
import { GROUP_SPECS } from '../../src/app/delivery/file-kinds';
import { kernelXmlTree } from '../../src/app/formats/ebook/epub-xml';
import type { XmlEl } from '../../src/app/formats/ebook/epub-xml';
import { buildPart, flatPart, resolvePath } from '../../src/app/formats/ebook/epub-read';
import { IfcModel, readIfc } from '../../src/app/formats/ifc/ifc-read';
import { readStepHead } from '../../src/app/formats/step/step-read';
import type { TreeDataNode } from '../../src/app/shell/tree-view';
import { SortEnts, type SortTable } from '../../src/cad-engine/common/sortents';
import type { CadEntity } from '../../src/cad-engine/common/model';
import { pairFiles } from '../../src/common/delivery/diff';
import { pptxSlideText, xmlParagraphs } from '../../src/common/delivery/fulltext';
import { parseCsvRows } from '../../src/common/delivery/inspect-marks';
import { partRels, pptxSlides, xlsxBook } from '../../src/common/delivery/office-text';
import { resolvePart } from '../../src/common/text/ooxml-escape';
import { expandHdd6 } from '../../src/office-core/word/reader';
import { withKernels } from '../../src/common/wasm/kernels';
import * as RC from './ref/text-11973/class-tree';
import * as RE from './ref/text-11973/epub-read';
import * as RI from './ref/text-11973/ifc-read';
import * as RO from './ref/text-11973/office-text';
import * as R from './ref/text-11973/small';

// delivery/folder-scan は、読み込むときに画面の部品 (#loading-status) を探すので、置いてから読み込む
const { pickIndexXml } = await (() => { const el = document.createElement('div'); el.id = 'loading-status'; document.body.appendChild(el); return import('../../src/app/delivery/folder-scan'); })();

const N = Number(process.env.KERNELS_FUZZ || 300);
let seed = Number(process.env.KERNELS_SEED || 11973) >>> 0;
const next = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 4294967296; };
const rnd = (n: number) => Math.floor(next() * n);
const pick = <T,>(a: readonly T[]): T => a[rnd(a.length)]!;
const arr = <T,>(n: number, f: (i: number) => T): T[] => Array.from({ length: n }, (_, i) => f(i));
const eq = (a: unknown, b: unknown, why = '') => expect(a, why).toStrictEqual(b);
const plain = (v: unknown): unknown => JSON.parse(JSON.stringify(v ?? null));   // 値の無い欄 (undefined) は、欄が無いのと同じに見る
const soup = (words: readonly string[], n: number) => arr(rnd(n), () => pick(words)).join('');   // 部品の字をでたらめにつなぐ
/** 正しい文を少しだけ壊す */
const hurt = (s: string, words: readonly string[]) => { for (let k = pick([0, 0, 1, 3]); k > 0; k--) { const i = rnd(s.length + 1); s = s.slice(0, i) + pick(words) + s.slice(i + rnd(4)); } return s; };

describe('文字の読み', () => {
  test('印の CSV', () => {
    const W = ['"', '"', '""', ',', ',', '\n', '\r\n', '\r', 'a', '検査済', ' ', '﻿', '\uD800', '😀', '\\', '\u0001'];
    for (let r = 0; r < N * 3; r++) { const s = soup(W, 40); eq(parseCsvRows(s), R.parseCsvRows(s), JSON.stringify(s)); }
    eq(parseCsvRows(''), []);
  });
  test('段落の文字 (Word・PowerPoint)', () => {
    const W = ['<w:p>', '<w:p>', '</w:p>', '</w:p>', '<w:p/>', '<w:p a="1"/>', '<w:p\n>', '<w:pPr>', '<w:t>', '<w:t xml:space="preserve">', '<w:t/>', '</w:t>', '</w:t>', '<w:tab/>', '<w:tabs>', '文字', ' ', '　', '&amp;', '&LT;', '&#x3042;',
      '&#0;', '&#1114112;', '&#xD800;', '&nbsp;', '&', '<', '>', '/', '\n', '<a:p>', '</a:p>', '<a:t>', '</a:t>', 'x'];
    for (let r = 0; r < N * 4; r++) {
      const s = next() < 0.5 ? soup(W, 60) : hurt(arr(rnd(5), () => '<w:p ' + pick(['', 'x="/"']) + '>' + arr(rnd(4), () => pick(['<w:tab/>', '<w:t>' + soup(['あ', '&amp;', ' ', 'b'], 4) + '</w:t>', '<w:t a="b">c</w:t>', '<w:p><w:t>中</w:t></w:p>'])).join('') + '</w:p>').join(''), W);
      for (const [ns, tab] of [['w', true], ['a', false], ['w', false]] as const) eq(xmlParagraphs(s, ns, tab), R.xmlParagraphs(s, ns, tab), JSON.stringify(s));
      eq(pptxSlideText(s), R.pptxSlideText(s));
    }
  });
  test('部品のつながり・スライドの順・日付の印', async () => {
    const W = ['..', '.', '/', '\\', 'a', 'xl', 'sheet 1.xml', '%20', '%E3%81%82', '%zz', '%', '#', '😀', 'あ', '//'];
    for (let r = 0; r < N * 3; r++) { const a = soup(W, 6), b = soup(W, 10); eq(resolvePart(a, b), R.resolvePart(a, b), JSON.stringify([a, b])); }
    const X = ['<', '>', '"', '/', ' ', '=', '<p:sldId r:id="r1">', '</p:sldIdLst>', '<p:sldIdLst>', 'Id="', ' show="0"', 'xId="q"', ':id="r2"', '\n', '-', 'é'];
    const rel = () => '<' + pick(['', 'r:', 'a.b-c:']) + pick(['Relationship', 'Relationship', 'Relationships', 'relationship']) + arr(rnd(6), () => ' ' + pick(['Id="r' + rnd(4) + '"', 'Type="http://x/y/' + pick(['slide', 'header', 'officeDocument', 'sharedStrings', 'styles', 'worksheet', 'a\nb/c']) + '"',
      'Target="' + soup(W, 5).replaceAll('"', '') + '"', 'Target="s' + rnd(4) + '.xml"', 'TargetMode="' + pick(['External', 'external', 'Internal']) + '"', 'rId="z"', "Id='q'"])).join('') + pick(['/>', '>', ' />']);
    for (let r = 0; r < N * 2; r++) {
      const files: Record<string, string> = {
        '_rels/.rels': hurt(pick(['', '<Relationship Id="a" Type="x/officeDocument" Target="ppt/presentation.xml"/>']) + arr(rnd(4), rel).join(''), X),
        'ppt/_rels/presentation.xml.rels': hurt(arr(rnd(8), rel).join('') + arr(4, i => '<Relationship Id="r' + i + '" Type="x/slide" Target="s' + i + '.xml"/>').join(''), X),
        'ppt/presentation.xml': hurt('<p:presentation>' + pick(['<p:sldIdLst>', '<sldIdLst a="1">', '<p:sldIdLst/>', '']) + arr(rnd(6), () => pick(['<p:sldId id="256" r:id="r' + rnd(5) + '"/>', '<sldId x:id="r1" >', '<p:sldId id="3"/>', '<p:sldIdx r:id="r1"/>', '<p:sldId -:id="r1"/>', '<p:sldId r:id=""/>'])).join('') + pick(['</p:sldIdLst>', '</sldIdLst>', '</q:sldIdLst >', '']) + '</p:presentation>', X),
        'xl/workbook.xml': hurt('<workbook><' + pick(['', 'x:']) + pick(['workbookPr', 'workbookPrx']) + pick(['', ' a="b"']) + pick([' date1904="1"', ' date1904="true"', ' date1904="0"', ' xdate1904="1"', '']) + '/><sheets><sheet name="A" sheetId="1" r:id="r1"/></sheets></workbook>', ['<', '>', '"', ' ']),
        'xl/_rels/workbook.xml.rels': '<Relationship Id="r1" Type="x/worksheet" Target="worksheets/s.xml"/><Relationship Id="r2" Type="x/styles" Target="styles.xml"/>',
        'xl/worksheets/s.xml': '<worksheet><sheetData><row r="1"><c r="A1" s="0"><v>12</v></c></row></sheetData></worksheet>', 'xl/styles.xml': '<styleSheet><cellXfs><xf numFmtId="14"/></cellXfs></styleSheet>',
      };
      for (let i = 0; i < 5; i++) files['ppt/s' + i + '.xml'] = hurt('<' + pick(['p:', '']) + pick(['sld', 'sldx', 'sld']) + pick([' show="0"', ' show="false"', ' show="1"', ' noshow="0"', '', ' a="1" show="0"']) + '><a:p><a:t>' + i + '</a:t></a:p></p:sld>', ['<', '>', '"', ' ']);
      const read = (n: string) => Promise.resolve(files[n] ?? null);
      for (const p of ['', 'ppt/presentation.xml']) eq(await partRels(read, p), await RO.partRels(read, p), JSON.stringify(files));
      const names = Object.keys(files);
      eq(await pptxSlides(read, names), await RO.pptxSlides(read, names), JSON.stringify(files));
      const noRoot = (n: string) => Promise.resolve(n === '_rels/.rels' ? null : files[n] ?? null), fmt = (v: number, id: number, _c: unknown, d: boolean) => v + ':' + id + ':' + d;
      eq(await xlsxBook(noRoot, fmt), await RO.xlsxBook(noRoot, fmt), files['xl/workbook.xml']);
    }
  });
  test('STEP の見出し', () => {
    const W = ["'", "''", '(', ')', ',', ';', '/*', '*/', '$', '.T.', '#12', '1.50', '-0', '1E3', 'IFCLABEL(', "\\X2\\3042\\X0\\", ' ', '\n', '　', 'あ', 'ENDSEC;', 'HEADER;', 'FILE_NAME(', 'x', '0.1234567890123', '1234567890125.', '.U.', '.AB.', 'NaN'];
    const val = (d: number): string => pick([() => "'" + soup(["''", 'a', 'あ', ';', ');', '/*', "\\X2\\65E5\\X0\\", '\\S\\a'], 5) + "'", () => '$', () => '.T.', () => String((next() - 0.5) * 10 ** rnd(20)), () => '100000000000.5', () => '#' + rnd(9), () => 'LAB(' + (d < 3 ? val(d + 1) : '') + ')', () => '(' + (d < 3 ? arr(rnd(4), () => val(d + 1)).join(',') : '') + ')'])();
    for (let r = 0; r < N * 4; r++) {
      const st = () => pick(['FILE_NAME', 'FILE_DESCRIPTION', 'FILE_SCHEMA', 'file_schema', 'FILE_NAMEX', 'FOO']) + pick(['', ' ', '\n']) + '(' + arr(rnd(5), () => val(0)).join(',') + ')';
      const s = hurt(pick(['', '﻿', ' ']) + pick(['ISO-10303-21;', 'ISO-10303-21 ;', 'iso-10303-21;']) + pick(['\n', '/* HEADER; */']) + pick(['HEADER;', 'header ;', 'DATA;']) + arr(rnd(5), st).join(pick([';', ' ;\n', ';/* a;b */'])) + ';ENDSEC;' + 'DATA;', W);
      eq(readStepHead(s), R.readStepHead(s), JSON.stringify(s));
    }
  });
});

describe('IFC', () => {
  const E = (id: number) => '#' + id;
  test('属性の表・単位・見出し', async () => {
    let sections = 0, rows = 0;
    for (let r = 0; r < N; r++) {
      const n = 60, ref = () => pick([E(1 + rnd(n)), E(1 + rnd(n)), E(1 + rnd(n)), '$', E(999)]);
      const str = () => "'" + pick(['', 'a', '名前', "it''s", '\\X2\\65E5\\X0\\', ' ']) + "'";
      const typed = () => pick(['IFCLABEL', 'IFCLENGTHMEASURE', 'IFCAREAMEASURE', 'IFCPRESSUREMEASURE', 'IfcReal', 'IFCTIMEMEASURE']) + '(' + pick([str(), '1.5', '123456789.123456789', '.T.', '.F.', '.U.', '']) + ')';
      const en = () => '.' + pick(['MILLI', 'KILO', 'XYZ', 'METRE', 'GRAM', 'LENGTHUNIT', 'AREAUNIT', 'PRESSUREUNIT', 'TIMEUNIT', 'NOTDEFINED', '']) + '.';
      const num = () => pick(['0.', '1.', '-35', '12.3456789012345', '1E-7', '1.0E+22', '100000000000.5', '-0.']);
      const list = (f: () => string, k = 4) => '(' + arr(rnd(k), f).join(',') + ')';
      const any = (): string => pick([ref, str, typed, en, num, () => '$', () => '*', () => list(ref), () => list(any0), () => 'XYZ'])();
      const any0 = () => pick([ref, str, typed, num])();
      const guid = () => "'" + arr(22, () => pick(['0', 'A', '_', '$'])).join('') + "'";
      const angle = () => pick([() => list(num, 6), () => '(35,40,12,345678)', () => '(-139,-1,-2)', () => '$', any])();
      const refs = () => list(ref, 6), unit = () => pick([ref, () => '$'])();
      const mk: [string, () => string[]][] = [
        ['IFCPROJECT', () => [guid(), ref(), str(), str(), str(), str(), str(), list(ref), pick([E(2), E(2), ref()])]],
        ['IFCSITE', () => [guid(), ref(), str(), str(), str(), ref(), ref(), str(), en(), angle(), angle(), num(), str()]],
        ['IFCBUILDINGSTOREY', () => [guid(), ref(), str(), any(), str(), ref(), ref(), str(), en(), any()]],
        ['IFCWALL', () => [guid(), ref(), pick([str(), '$', '12']), any(), str(), ref(), ref(), str(), en()]],
        ['IFCDOOR', () => [guid(), ...arr(rnd(14), any)]], ['IFCUNKNOWNTHING', () => [guid(), ...arr(rnd(9), any)]],
        ['IFCWALLTYPE', () => [guid(), ref(), str(), str(), str(), refs(), any()]],
        ['IFCPROPERTYSET', () => [guid(), ref(), str(), str(), refs()]], ['IFCELEMENTQUANTITY', () => [guid(), ref(), str(), str(), str(), refs()]],
        ['IFCDOORLININGPROPERTIES', () => [guid(), ref(), str(), str(), ...arr(rnd(6), any)]],
        ['IFCPROPERTYSINGLEVALUE', () => [str(), str(), pick([typed(), any()]), unit()]], ['IFCPROPERTYENUMERATEDVALUE', () => [str(), str(), pick([list(typed), any()]), ref()]],
        ['IFCPROPERTYLISTVALUE', () => [str(), str(), pick([list(typed), any()]), unit()]], ['IFCPROPERTYENUMERATION', () => [str(), list(typed), unit()]],
        ['IFCPROPERTYBOUNDEDVALUE', () => [str(), any(), pick([typed(), '$']), pick([typed(), '$']), unit(), pick([typed(), '$'])]], ['IFCCOMPLEXPROPERTY', () => [str(), str(), str(), refs()]], ['IFCPROPERTYTABLEVALUE', () => [str(), str()]],
        ['IFCQUANTITYLENGTH', () => [str(), str(), unit(), num()]], ['IFCQUANTITYTIME', () => [str(), str(), unit(), num()]], ['IFCPHYSICALCOMPLEXQUANTITY', () => [str(), str(), refs(), str()]], ['IFCQUANTITYCOUNT', () => [str(), str(), unit(), num()]],
        ['IFCSIUNIT', () => ['*', en(), en(), en()]], ['IFCSIUNIT', () => ['*', '.LENGTHUNIT.', pick(['$', '.MILLI.']), '.METRE.']], ['IFCCONVERSIONBASEDUNIT', () => [ref(), en(), any(), ref()]], ['IFCCONTEXTDEPENDENTUNIT', () => [ref(), en(), str()]],
        ['IFCMATERIAL', () => [str()]], ['IFCMATERIALLIST', () => [refs()]], ['IFCMATERIALLAYERSETUSAGE', () => [ref(), en()]], ['IFCMATERIALLAYERSET', () => [refs(), str()]], ['IFCMATERIALLAYER', () => [ref(), any(), '.F.']],
        ['IFCMATERIALCONSTITUENTSET', () => [str(), str(), refs()]], ['IFCMATERIALPROFILE', () => [str(), str(), ref()]], ['IFCMATERIALPROPERTIES', () => [str()]],
        ['IFCCLASSIFICATIONREFERENCE', () => [str(), str(), str(), ref()]], ['IFCCLASSIFICATION', () => [str(), str(), str(), str()]],
      ];
      const lines = arr(n, i => {
        if (i === 1) return '#2=IFCUNITASSIGNMENT(' + list(ref, 12) + ');';
        const [ty, f] = i === 0 ? mk[0]! : pick(mk);
        return '#' + (i + 1) + '= ' + ty + '(' + f().join(',') + ');';
      });
      for (let k = 0; k < 25; k++) lines.push('#' + (100 + k) + '=' + pick([
        () => 'IFCRELDEFINESBYPROPERTIES(' + [guid(), '$', '$', '$', refs(), pick([ref(), 'IFCPROPERTYSETDEFINITIONSET(' + refs() + ')'])] + ')', () => 'IFCRELDEFINESBYTYPE(' + [guid(), '$', '$', '$', refs(), ref()] + ')',
        () => 'IFCRELASSOCIATESMATERIAL(' + [guid(), '$', '$', '$', refs(), ref()] + ')', () => 'IFCRELASSOCIATESCLASSIFICATION(' + [guid(), '$', '$', '$', refs(), ref()] + ')', () => 'IFCRELAGGREGATES(' + [guid(), '$', '$', '$', ref(), refs()] + ')'])() + ';');
      const h = 'FILE_DESCRIPTION(' + arr(rnd(3), any) + ');FILE_NAME(' + arr(rnd(8), any) + ');FILE_SCHEMA(' + pick(["(('IFC4'))".slice(1, -1), "'IFC2X3'", '', any()]) + ');';
      const file = new Blob(['ISO-10303-21;HEADER;' + h + 'ENDSEC;DATA;' + lines.join('\n') + 'ENDSEC;END-ISO-10303-21;']);
      const a = await readIfc(file, 'utf-8', () => true) as IfcModel, b = await RI.readIfc(file, 'utf-8', () => true) as RI.IfcModel;
      eq([a.head.schema, a.head.name, a.head.desc], [b.head.schema, b.head.name.map(RI.ifcValueText), b.head.desc.map(RI.ifcValueText)], h);
      for (const k of ['LENGTHUNIT', 'AREAUNIT', 'PRESSUREUNIT', 'TIMEUNIT', 'NOTDEFINED']) eq(a.unitOf(k), b.unitOf(k), k + lines[1]);
      for (const id of [...a.ents.keys(), 12345]) { const x = a.detail(id), y = b.detail(id); eq(x, plain(y), id + '\n' + lines.join('\n')); sections += x.sections.length; for (const s of x.sections) rows += s.rows.length; }
    }
    expect(sections).toBeGreaterThan(N * 5); expect(rows).toBeGreaterThan(N * 5);
  }, 120_000);
  test('行と節の上限・自分を指すもの', async () => {
    const g = "'0000000000000000000000'", L: string[] = [];
    L.push(`#1=IFCWALL(${g},$,'w',$,$,$,$,$);`, `#2=IFCPROPERTYSET(${g},$,'p',$,(${arr(40, () => '#3')}));`, `#3=IFCCOMPLEXPROPERTY('c',$,'u',(${arr(6, () => '#3')}));`, `#4=IFCMATERIALLIST((${arr(30, () => '#4')},#5));`, "#5=IFCMATERIAL('m');");
    L.push(`#6=IFCRELDEFINESBYPROPERTIES(${g},$,$,$,(#1),#2);`, `#7=IFCRELASSOCIATESMATERIAL(${g},$,$,$,(#1),#4);`, `#9=IFCELEMENTQUANTITY(${g},$,'q',$,$,(#10));`, "#10=IFCPHYSICALCOMPLEXQUANTITY('x',$,(#10,#10),$);", `#11=IFCRELDEFINESBYPROPERTIES(${g},$,$,$,(#1),#9);`);
    for (let i = 0; i < 2100; i++) L.push(`#${1000 + 2 * i}=IFCPROPERTYSET(${g},$,'s${i}',$,());`, `#${1001 + 2 * i}=IFCRELDEFINESBYPROPERTIES(${g},$,$,$,(#1),#${1000 + 2 * i});`);
    const f = new Blob(['ISO-10303-21;HEADER;ENDSEC;DATA;' + L.join('\n') + 'ENDSEC;']);
    const a = (await readIfc(f, 'utf-8', () => true) as IfcModel).detail(1), b = (await RI.readIfc(f, 'utf-8', () => true) as RI.IfcModel).detail(1);
    eq(a, plain(b)); expect(a.sections.some(s => s.title === '(省略)')).toBe(true); expect(a.sections[0]!.rows.length).toBe(5001);
  });
});

describe('EPUB', () => {
  const P = ['..', '.', '/', '//', '\\', 'a.xhtml', 'text', '%20', '%E3%81%82', '%', '#', '?', 'http:', 'a+b:', 'あ', ' ', '\t', '😀', 'x'];
  test('参照の解き方', () => { for (let r = 0; r < N * 6; r++) { const a = soup(P, 5), b = soup(P, 8); eq(resolvePath(a, b), RE.resolvePath(a, b), JSON.stringify([a, b])); } });
  const href = () => pick(['a.xhtml', 'b.xhtml#x', '../c.xhtml', 'i.png', '', 'http://x/', 'a%20b.xhtml', '#z']);
  const T = ['題', ' ', '\n', '　', 'a', '<b>太</b>', '&amp;', '<![CDATA[c]]>', '<!-- n -->', '<?p i?>'];
  const tx = () => soup(T, 5);
  const opf = () => {
    const ids = ['i0', 'i1', 'i2', 'i3', 'nav', ''];
    const p = pick(['', 'o:']), px = p ? ' xmlns:o="http://www.idpf.org/2007/opf"' : '';
    const root = pick(['package', 'package', 'package', 'packages']);
    const meta = () => pick([() => '<dc:title' + pick(['', ' id="t1"', ' id="t2"']) + '>' + tx() + '</dc:title>', () => '<dc:creator>' + tx() + '</dc:creator>', () => '<dc:' + pick(['language', 'publisher', 'date', 'identifier']) + '>' + tx() + '</dc:' + 'X>',
      () => '<meta refines="#' + pick(['t1', 't2', 't3']) + '" property="title-type">' + pick(['main', ' main ', 'sub']) + '</meta>', () => '<meta property="' + pick(['rendition:layout', 'dcterms:modified']) + '"' + pick(['', '', ' refines=""', ' refines="#a"']) + '>' + pick(['pre-paginated', '2020']) + '</meta>',
      () => '<meta name="' + pick(['cover', 'fixed-layout']) + '"' + pick([' content="i1"', ' content="true"', ' content="nav"', '']) + '/>'])().replace(/<dc:(\w+)>([\s\S]*)<\/dc:X>/, '<dc:$1>$2</dc:$1>');
    const item = () => '<' + p + 'item' + pick([' id="' + pick(ids) + '"', ' id="' + pick(ids) + '"', '']) + ' href="' + href() + '" media-type="' + pick(['application/xhtml+xml', 'Text/HTML', 'image/png', 'image/png', 'application/x-dtbncx+xml', 'image/svg+xml', '']) + '"' + pick(['', ' properties="nav"', ' properties="cover-image  x"', ' properties=" nav　svg"']) + pick(['', ' fallback="' + pick(ids) + '"']) + '/>';
    const ir = () => '<' + p + 'itemref idref="' + pick(ids) + '"' + pick(['', ' linear="no"', ' linear=""', ' linear="yes"']) + pick(['', ' properties="rendition:layout-pre-paginated"', ' properties="rendition:layout-reflowable a"']) + '/>';
    return '<' + p + root + ' xmlns:dc="http://purl.org/dc/elements/1.1/"' + px + pick([' version="3.0"', '']) + '>' + pick([true, true, false].map(m => m ? '<metadata>' + arr(rnd(9), meta).join('\n') + '</metadata>' : arr(rnd(4), meta).join('')))
      + '<' + p + 'manifest>' + arr(rnd(8), item).join('') + '<x>' + item() + '</x></' + p + 'manifest>' + pick(['', '<' + p + 'spine' + pick([' toc="i2"', ' toc="zz"', '']) + pick([' page-progression-direction="rtl"', '']) + '>' + arr(rnd(6), ir).join('') + '</' + p + 'spine>']) + '</' + p + root + '>';
  };
  const nav = () => {
    const li = (d: number): string => '<li>' + pick(['<a href="' + href() + '"' + pick(['', ' title="t"']) + '>' + tx() + '</a>', '<span>' + tx() + '</span>', '<a title="u"></a>', '']) + (d < 4 && next() < 0.4 ? '<ol>' + arr(rnd(4), () => li(d + 1)).join('') + '</ol>' : '') + '</li>';
    return '<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" xmlns:q="urn:q"><body>' + arr(1 + rnd(3), () => '<nav' + pick([' epub:type="toc"', ' epub:type="landmarks"', ' q:type="x toc"', ' type="toc"', '', ' epub:type=""', ' epub:type="" q:type="toc"']) + '><h1>' + tx() + '</h1>' + arr(rnd(3), () => '<ol>' + arr(rnd(5), () => li(0)).join('') + '</ol>').join('') + '</nav>').join('') + '</body></html>';
  };
  const ncx = () => {
    const np = (d: number): string => '<navPoint>' + pick(['<navLabel><text>' + tx() + '</text></navLabel>', '<navLabel>' + tx() + '</navLabel>', '']) + pick(['<content src="' + href() + '"/>', '', '<content/>']) + (d < 4 && next() < 0.4 ? arr(rnd(3), () => np(d + 1)).join('') : '') + '</navPoint>';
    return '<ncx>' + pick(['', '<navMap>' + arr(rnd(6), () => np(0)).join('') + '</navMap>']) + '</ncx>';
  };
  const box = () => '<container><rootfiles>' + arr(rnd(4), () => '<rootfile' + pick([' media-type="application/oebps-package+xml"', ' media-type="x"', '']) + pick([' full-path="' + pick(['OEBPS/c.opf', '../a', '', '/b.opf']) + '"', '']) + '/>').join('') + '</rootfiles></container>';
  const enc = () => '<encryption xmlns:enc="http://www.w3.org/2001/04/xmlenc#">' + arr(rnd(4), () => '<enc:EncryptedData>' + pick(['<enc:EncryptionMethod Algorithm="' + pick(['http://www.idpf.org/2008/embedding', 'http://ns.adobe.com/pdf/enc#RC', 'aes']) + '"/>', '']) + '<enc:CipherData>' + pick(['<enc:CipherReference URI="' + pick(['OEBPS/f.otf', 'g%20.otf', '']) + '"/>', '']) + '</enc:CipherData></enc:EncryptedData>').join('') + '</encryption>';
  const none = (): Document => { throw new Error('部品で読めるはずの XML'); };
  /** 部品の木 (XmlEl) を、DOM の口のある物に見せる (epub_flat の道を通す) */
  const dom = (src: string): Document => {
    type Fake = { nodeType: number; nodeName: string; nodeValue: string | null; localName?: string; attributes: XmlEl['attributes']; firstChild: Fake | null; nextSibling: Fake | null; parentNode: Fake | null };
    const mk = (e: XmlEl, parent: Fake | null): Fake => {
      const f: Fake = { nodeType: 1, nodeName: e.nodeName, nodeValue: null, localName: e.localName, attributes: e.attributes, firstChild: null, nextSibling: null, parentNode: parent };
      let last: Fake | null = null;
      for (const c of e.kids) { const g: Fake = typeof c === 'string' ? { nodeType: pick([3, 4]), nodeName: '#text', nodeValue: c, attributes: [], firstChild: null, nextSibling: null, parentNode: f } : mk(c, f); if (last) last.nextSibling = g; else f.firstChild = g; last = g; }
      return f;
    };
    return { documentElement: mk(kernelXmlTree(src)!.documentElement, null) } as unknown as Document;
  };
  test('目録・目次・置き場・暗号の記録', () => {
    let items = 0, toc = 0;
    const both = (kind: Parameters<typeof buildPart>[0], src: string, base: string, want: unknown) => { eq(plain(buildPart(kind, src, base, none)), plain(want), src); eq(plain(flatPart(kind, dom(src), base)), plain(want), src); };
    for (let r = 0; r < N * 2; r++) {
      const base = pick(['OEBPS/content.opf', 'c.opf', 'a/b/c.opf']);
      const s = opf(), d = kernelXmlTree(s)!;
      let w: RE.EpubPackage | null = null;
      try { w = RE.parseOpf(d, base); } catch { /* package が無い */ }
      const raw = buildPart<{ all: { id: string; path: string }[]; items: number[]; byPath: number[] } | null>('opf', s, base, none);
      eq(plain(flatPart('opf', dom(s), base)), plain(raw));
      if (!raw || !w) eq(raw, w, s);
      else {
        const { all, items: it, byPath, ...rest } = raw, { items: wi, byPath: wb, ...wr } = w;
        eq(rest, wr, s); eq(it.map(i => [all[i]!.id, all[i]]), [...wi], s); eq(byPath.map(i => [all[i]!.path, all[i]]), [...wb], s);
        items += w.spine.length;
      }
      const v = nav(), x = ncx(), c = box(), e = enc();
      const wn = RE.parseNav(kernelXmlTree(v)!, base); toc += wn.length;
      both('nav', v, base, wn); both('ncx', x, base, RE.parseNcx(kernelXmlTree(x)!, base)); both('container', c, '', RE.rootfileOf(kernelXmlTree(c)!));
      const we = RE.encryptionOf(kernelXmlTree(e)!); both('encryption', e, '', { drm: we.drm, obfuscated: [...we.obfuscated] });
    }
    expect(items).toBeGreaterThan(N / 4); expect(toc).toBeGreaterThan(N);
  });
});

describe('納品', () => {
  const D = ['INDEX_C.XML', 'INDEX_D.XML', 'PHOTO', 'Photo', 'photo', 'DRAWINGF', 'あ', 'ア', '図面2', '図面10', 'a.txt', 'A.TXT', 'ß', 'P0000001.JPG', '工事 A', 'index_c.xml', ''];
  const path = () => arr(1 + rnd(4), () => pick(D)).join('/');
  test('比べ合わせの組作り', () => {
    for (let r = 0; r < N * 2; r++) {
      const pre = pick(['', 'X/', '成果品/', 'X/Y/']), mk = (p: string) => arr(rnd(25), i => ({ path: (next() < 0.95 ? p : '') + path(), item: i }));
      const a = mk(pre), b = mk(pick([pre, 'Z/']));
      eq(pairFiles(a, b), R.pairFiles(a, b), JSON.stringify([a, b]));
    }
  });
  test('全体情報の元の管理 XML', () => {
    for (let r = 0; r < N * 3; r++) {
      const fs = arr(rnd(8), () => { const p = arr(1 + rnd(3), () => pick(D)).join('/') + '/' + pick(['INDEX_C.XML', 'index_d.xml', 'INDEX_C.txt', 'PHOTO.XML', 'a.Xml', 'INDEX_あ.xml']); return { name: p.split('/').pop()!, customPath: pick([p, p, p, '']) }; }) as unknown as Parameters<typeof pickIndexXml>[0];
      expect(pickIndexXml(fs)).toBe(R.pickIndexXml(fs));
    }
  });
  test('分類の木', () => {
    const V = ['', '', '001', 'Ａ１', '施工状況写真', '安全管理写真', '道路土工', '道路土工', '側溝工', 'および', '及び', 'A (種別)', ' x ', '123456789', 'a-b_c.d', '出来形管理写真', '\uD800'];
    let deep = 0;
    for (let r = 0; r < N * 2; r++) {
      const key = pick(Object.keys(GROUP_SPECS)), spec = GROUP_SPECS[key]!, folder = spec.folders[0]!.toUpperCase();
      const some = [...V, ...Object.values(spec.order).flat().slice(0, 6)], few = arr(4, () => pick(some));
      const load = () => { AppState.files.length = 0; AppState.fileIdMap.clear(); const add = (f: object) => { AppState.fileIdMap.set((f as { id: string }).id, AppState.files.length); AppState.files.push(f as never); }; return add; };
      const recs = arr(rnd(30), i => ({ id: 'root/' + folder + '/f' + i, name: 'f' + i, type: 'jpg', title: pick([undefined, '題' + i, 'f' + i]), group: next() < 0.15 ? null : { key, values: arr(pick([spec.levels.length, rnd(7)]), () => pick(next() < 0.7 ? few : some)) } }));
      const tree = (): TreeDataNode[] => [{ id: 'root', text: 'r', icon: '📁', children: [{ id: 'root/' + folder, text: folder, icon: '📁', children: [{ id: 'root/' + folder + '/PIC', text: 'PIC', icon: '📁', children: recs.map(f => ({ id: f.id, text: f.name, icon: '🖼️' })) }] }, { id: 'root/x.txt', text: 'x', icon: '📄' }] }] as TreeDataNode[];
      const run = (f: typeof buildClassTreeData) => { const add = load(); add({ id: 'root', name: 'r', type: 'folder' }); add({ id: 'root/' + folder, name: folder, type: 'folder' }); for (const x of recs) add(structuredClone(x)); const t = f(tree()); return [plain(t), plain(AppState.files), [...AppState.fileIdMap]]; };
      const a = run(buildClassTreeData), b = run(RC.buildClassTreeData);
      eq(a, b, JSON.stringify(recs)); if (JSON.stringify(a[0]).includes(' › ')) deep++;
    }
    expect(deep).toBeGreaterThan(N / 10);
  });
});

describe('旧 Office・図形の順', () => {
  test('Word 6.0 / 95 のヘッダーの表', () => {
    for (let r = 0; r < N * 5; r++) {
      let at = 0; const cps = arr(rnd(14), () => (at += rnd(9) - (next() < 0.1 ? 12 : 0))), total = pick([at, at + 1, rnd(60), 0]), sep = rnd(64), s = arr(rnd(4), () => rnd(256));
      eq(expandHdd6(cps, total, sep, s), R.expandHdd6(cps, total, sep, s), JSON.stringify([cps, total, sep, s]));
    }
  });
  test('.xls の暗号の印付け', () => {
    for (let r = 0; r < N * 2; r++) {
      const wb: number[] = [];
      for (let k = rnd(20); k > 0; k--) { const t = pick([0x809, 0x2F, 0x194, 0x195, 0xE1, 0x196, 0x138, 0x85, 0x85, 0xA, 0x203, rnd(65536)]), n = pick([0, 2, 5, rnd(60)]); wb.push(t & 255, t >> 8, n & 255, n >> 8, ...arr(n, () => rnd(256))); }
      const u = Uint8Array.from(wb.slice(0, wb.length - pick([0, 0, rnd(9)]))), key = Uint8Array.from({ length: 16 }, () => rnd(256)), { out, mark } = R.xlsMarks(u);
      if (!u.length) continue;
      for (const mode of [0, 1, 2]) {
        const bits = pick([40, 128, 56]);
        const got = withKernels((k, put) => { const w = put(u), o = put(u), x = put(key); k.xls_unlock(w.ptr, o.ptr, u.length, mode, x.ptr, 16, bits); return new Uint8Array(k.memory.buffer, o.ptr, o.len).slice(); });
        const want = withKernels((k, put) => { const w = put(u), o = put(out), m = put(mark), x = put(key); if (mode === 2) k.xls_xor(w.ptr, m.ptr, o.ptr, u.length, x.ptr); else k.office_rc4(o.ptr, u.length, m.ptr, 0, 1024, mode, x.ptr, 16, bits); return new Uint8Array(k.memory.buffer, o.ptr, o.len).slice(); });
        eq(got, want);
      }
    }
  });
  test('描く順', () => {
    const H = () => pick([rnd(40).toString(16).toUpperCase(), rnd(40).toString(16), ' 1f ', '0A', 'xyz', '', 'FFFFFFFFFFFFFFFF', '10000000000000000', '0']);
    let moved = 0;
    for (let r = 0; r < N * 4; r++) {
      const es = arr(rnd(20), i => { const h = H(); return (next() < 0.8 ? { i, properties: () => ({ handle: h }) } : { i, _props: next() < 0.8 ? { handle: h } : undefined }) as unknown as CadEntity; });
      const t: SortTable = { owner: '1', sort: new Map(arr(rnd(12), () => [H(), pick([BigInt(rnd(40)), 0xFFFFFFFFFFFFFFFFn, 0x100000001n])])) };
      const a = es.slice(), b = es.slice(), x = SortEnts.apply(a, t);
      expect(x).toBe(R.SortEnts.apply(b, t)); expect(a.every((e, i) => e === b[i])).toBe(true); if (x) moved++;
    }
    expect(moved).toBeGreaterThan(N);
  });
});
