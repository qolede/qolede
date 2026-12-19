// @vitest-environment happy-dom
// 【追加 0.9914】Excel ブックの全体の読み (部品の関係・テーマ・書式・共有文字列・シートの一覧) を rust/kernels/src/xlsx.rs・ooxml.rs にした。
// 結果 (ブックの模型と、各シートを読んだもの) が 0.9913 の TypeScript (tests/unit/ref/xlsx-ts.ts・ooxml-prelude-ts.ts に凍結) と同じになるかを、
// 作ったブック (tests/unit/xlsx-gen.ts) で比べる。回数は KERNELS_FUZZ。happy-dom は名前空間の付いた要素を getElementsByTagNameNS('*', …) で拾わず、
// 属性の名前空間も付けないので、ここでは名前空間を付けない形だけを作り、接頭辞の付いた属性は名前空間を付け直す (名前空間のある形は Chromium で比べた)
import { describe, expect, test } from 'vitest';
import { readXlsx, readXlsxStyles } from '../../src/office-core/xlsx';
import { parseTheme, parseXml, readRels } from '../../src/office-core/prelude';
import * as Ref from './ref/xlsx-ts';
import * as RefP from './ref/ooxml-prelude-ts';
import { bookOf, plain, xlsxGen, zipOf } from './xlsx-gen';

const N = Number(process.env.KERNELS_FUZZ || 300);

// happy-dom の getElementsByTagNameNS('*', 名前) は何も返さない (名前空間の無い要素も) ので、0.9913 までの読み (ooxmlAll) のために局所名で探すものに替える
const sample = new DOMParser().parseFromString('<a><b/></a>', 'application/xml');
const owner = (o: object) => { let p = Object.getPrototypeOf(o); while (p && !Object.prototype.hasOwnProperty.call(p, 'getElementsByTagNameNS')) p = Object.getPrototypeOf(p); return p; };
for (const P of [...new Set([owner(sample), owner(sample.documentElement)])] as { getElementsByTagNameNS(ns: string | null, n: string): unknown }[]) {
  const orig = P.getElementsByTagNameNS;
  P.getElementsByTagNameNS = function (this: Document | Element, ns: string | null, name: string) {
    if (ns !== '*') return orig.call(this, ns, name);
    const out: Element[] = [];
    const walk = (e: Element) => { for (let c = e.firstElementChild; c; c = c.nextElementSibling) { if (c.localName === name) out.push(c); walk(c); } };
    if ('documentElement' in this) { const r = this.documentElement; if (r) { if (r.localName === name) out.push(r); walk(r); } } else walk(this);
    return out;
  };
}

describe('xlsx のブックの全体の読みを rust/kernels に (0.9914)', () => {
  test('作ったブックで 0.9913 の TypeScript と同じ', async () => {
    let fails = 0, errs = 0, sheets = 0;
    const ex: string[] = [];
    for (let i = 0; i < N; i++) {
      const parts = xlsxGen(9844 + i);
      const a = JSON.stringify(await bookOf(Ref.readXlsx, zipOf(parts, true)));
      const b = JSON.stringify(await bookOf(readXlsx, zipOf(parts, true)));
      if (a.startsWith('{"err"')) errs++;
      sheets += (a.match(/"load":\{/g) || []).length;
      if (a !== b) { fails++; if (ex.length < 3) { let k = 0; while (a[k] === b[k]) k++; ex.push('i=' + i + ' ' + a.slice(Math.max(0, k - 200), k + 200) + '\n≠\n' + b.slice(Math.max(0, k - 200), k + 200)); } }
    }
    expect(ex).toEqual([]);
    expect(fails).toBe(0);
    expect(errs).toBeGreaterThan(N / 20);   // 壊れた部品・シートの無いブックも試せている
    expect(sheets).toBeGreaterThan(N / 2);
  });
  test('部品の関係: 行き先の解き方・同じ Id・外へのリンク', async () => {
    const rels = '<Relationships><Relationship Id="a" Type="http://x/y/worksheet" Target="../a%20b/%E3%81%82.xml"/><Relationship Id="b" Type="image" Target="/media/x.png"/>'
      + '<Relationship Id="a" Type="t/chartsheet" Target="c\\d.xml"/><Relationship Type="t/x" Target="no-id"/><Relationship Id="e" Type="t/hyperlink" Target="https://e.invalid/%zz" TargetMode="External"/>'
      + '<Relationship Id="f" Type="t/x" Target="./%E3%81"/><x><Relationship Id="g" Target=""/></x></Relationships>';
    const z = zipOf({ 'xl/_rels/workbook.xml.rels': rels }, false);
    const a = plain(await RefP.readRels(z, 'xl/workbook.xml')), b = plain(await readRels(z, 'xl/workbook.xml'));
    expect(b).toEqual(a);
    expect(b).toEqual([['a', { external: false, target: 'xl/c/d.xml', type: 'chartsheet' }], ['b', { external: false, target: 'media/x.png', type: 'image' }],
      ['e', { external: true, target: 'https://e.invalid/%zz', type: 'hyperlink' }], ['f', { external: false, target: 'xl/%E3%81', type: 'x' }], ['g', { external: false, target: 'xl', type: '' }]]);
    await expect(readRels(zipOf({ 'xl/_rels/workbook.xml.rels': '<x' }, false), 'xl/workbook.xml')).rejects.toThrow('xl/_rels/workbook.xml.rels を読めませんでした');
    expect(await readRels(z, 'xl/none.xml')).toEqual(new Map());
  });
  test('テーマ・書式だけ (docx も使う parseTheme、試験用の readXlsxStyles)', () => {
    for (let i = 0; i < 200; i++) {
      const parts = xlsxGen(70000 + i);
      const th = Object.entries(parts).find(([k]) => k.endsWith('theme1.xml'))?.[1] ?? null;
      const ra = (() => { try { return plain(RefP.parseTheme(th === null ? null : parseXml(th))); } catch (e) { return String(e); } })();
      const rb = (() => { try { return plain(parseTheme(th, 'XML')); } catch (e) { return String(e); } })();
      expect(rb).toEqual(ra);
    }
    const st = readXlsxStyles('<styleSheet><fills><fill><patternFill patternType="constructor"/></fill><fill><patternFill patternType="gray125"><fgColor rgb="FF000000"/></patternFill></fill></fills><cellXfs><xf fillId="0" numFmtId="14"/><xf fillId="1" numFmtId="1.5"/></cellXfs></styleSheet>');
    expect(st.xfs.map(x => [x.fill, x.fmt])).toEqual([['#NANNANNAN', 'yyyy/m/d'], ['#DFDFDF', 'General']]);
    expect(readXlsxStyles(null).xfs).toHaveLength(1);
  });
});
