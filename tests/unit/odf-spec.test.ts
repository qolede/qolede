// @vitest-environment happy-dom
// ODF 1.4 の仕様どおりに読むことの確かめ (自前の読み手 rust/kernels/src/office/odf/odt.rs・ods.rs・odp.rs)。
// 凍結した TypeScript (tests/unit/ref/*-ts.ts) との比べは、ここにある点を作らない (tests/unit/*-gen.ts の【変更】)。
// 節の番号は Part 3 (スキーマ)。
import { describe, expect, test } from 'vitest';
import { readFlatOdt } from '../../src/office-core/odf/odt';
import { readFlatOds, readOdfMeta } from '../../src/office-core/odf/ods';
import { readFlatOdp } from '../../src/office-core/odf/odp';
import { odfLibHiddenZip } from '../../src/office-core/odf/lib-hidden';
import { openZip } from '../../src/office-core/common/prelude';
import { cleanMath, mathString } from '../../src/office-core/odf/math';
import { buildZip } from '../fixtures/zip-make.mjs';

const NS = ['office', 'style', 'text', 'table', 'drawing:draw', 'presentation', 'xsl-fo-compatible:fo', 'svg-compatible:svg', 'datastyle:number']
  .map(n => { const [u, p = u] = n.split(':'); return ` xmlns:${p}="urn:oasis:names:tc:opendocument:xmlns:${u}:1.0"`; }).join('')
  + ' xmlns:xlink="http://www.w3.org/1999/xlink"';
const doc = (kind: string, body: string, auto = '', master = '') =>
  `<office:document${NS} office:mimetype="application/vnd.oasis.opendocument.${kind}">` +
  `<office:automatic-styles>${auto}</office:automatic-styles><office:master-styles>${master}</office:master-styles>` +
  `<office:body><office:${kind}>${body}</office:${kind}></office:body></office:document>`;
const style = (name: string, family: string, props: string) => `<style:style style:name="${name}" style:family="${family}">${props}</style:style>`;
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

const odt = (body: string, auto = '') => readFlatOdt(doc('text', body, auto), [], []);
type Odt = Awaited<ReturnType<typeof odt>>;
/** 段落ごとの文字 (表の行は飛ばす) */
const texts = (d: Odt) => d.blocks.flatMap(b => 'para' in b && b.para ? [b.para.items.map(i => 'text' in i ? i.text : '').join('')] : []);

describe('ODT (ODF 1.4)', () => {
  test('20.182 fo:break-after="page" は次の段落の前の改ページ', async () => {
    const d = await odt('<text:p text:style-name="B">a</text:p><text:p>b</text:p><text:p>c</text:p>',
      style('B', 'paragraph', '<style:paragraph-properties fo:break-after="page"/>'));
    expect(d.blocks.map(b => 'para' in b && b.para ? !!b.para.P.pbb : null)).toEqual([false, true, false]);
  });
  test('6.1.2 空白の扱い: 続く空白は 1 つ、段落の頭と終わりは除く、text:s・tab は残る', async () => {
    const d = await odt('<text:p>\n  a \t\n b <text:span> c</text:span>\n </text:p><text:p><text:s text:c="2"/>x<text:s/> y</text:p>');
    expect(texts(d)).toEqual(['a b c', '  x  y']);
  });
  test('隠した段落・文字・区画は出さない (7.7.3、20.431)', async () => {
    const d = await odt('<text:p>a<text:hidden-text text:is-hidden="true" text:string-value="secret">secret</text:hidden-text>b</text:p>'
      + '<text:p><text:hidden-paragraph text:is-hidden="true"/>secret</text:p>'
      + '<text:section text:display="none"><text:p>secret</text:p></text:section><text:p>c</text:p>');
    expect(texts(d)).toEqual(['ab', 'c']);
  });
  test('20.194 fo:text-transform', async () => {
    const d = await odt('<text:p><text:span text:style-name="U">abc</text:span> <text:span text:style-name="C">def ghi</text:span></text:p>',
      style('U', 'text', '<style:text-properties fo:text-transform="uppercase"/>') + style('C', 'text', '<style:text-properties fo:text-transform="capitalize"/>'));
    expect(texts(d)).toEqual(['ABC Def Ghi']);
  });
  test('脚注と図形の文字に画像のデータや代わりの文字 (svg:title・svg:desc) を混ぜない', async () => {
    const d = await odt(`<text:p>a<text:note><text:note-citation>1</text:note-citation><text:note-body><text:p>n<draw:frame><draw:image><office:binary-data>${PNG}</office:binary-data></draw:image><svg:title>t</svg:title></draw:frame></text:p></text:note-body></text:note></text:p>`);
    expect(d.notes.join('|')).not.toMatch(/iVBOR|t$/);
    expect(d.notes.join('').trim()).toBe('n');
  });
  test('19.877 style:num-letter-sync: z の次は aa、bb', async () => {
    const items = Array.from({ length: 28 }, () => '<text:list-item><text:p>x</text:p></text:list-item>').join('');
    const read = (sync: string) => odt(`<text:list text:style-name="L">${items}</text:list>`,
      `<text:list-style style:name="L"><text:list-level-style-number text:level="1" style:num-format="a"${sync}/></text:list-style>`);
    const last = (d: Odt) => JSON.stringify(d.blocks.at(-1));
    expect(last(await read(' style:num-letter-sync="true"'))).toContain('"bb');
    expect(last(await read(''))).toContain('"ab');
  });
  test('9.1 畳んだ行 (table:visibility) は出さない', async () => {
    const row = (t: string, v = '') => `<table:table-row${v}><table:table-cell><text:p>${t}</text:p></table:table-cell></table:table-row>`;
    const d = await odt(`<table:table><table:table-column/>${row('a')}${row('secret', ' table:visibility="collapse"')}${row('b')}</table:table>`);
    expect(d.blocks.length).toBe(2);
    expect(JSON.stringify(d.blocks)).not.toContain('secret');
  });
});

const cellsOf = async (body: string, auto = '') => {
  const { wb } = await readFlatOds(doc('spreadsheet', `<table:table table:name="S">${body}</table:table>`, auto), [], []);
  return wb.sheets[0]!.load();
};

describe('ODS (ODF 1.4)', () => {
  test('セルの中の箇条書き・ふりがな・隠した文字・空白', async () => {
    const s = await cellsOf('<table:table-row><table:table-cell office:value-type="string">'
      + '<text:list><text:list-item><text:p>  a   b </text:p></text:list-item></text:list></table:table-cell>'
      + '<table:table-cell office:value-type="string"><text:p><text:ruby><text:ruby-base>漢</text:ruby-base><text:ruby-text>かん</text:ruby-text></text:ruby></text:p></table:table-cell></table:table-row>');
    const j = JSON.stringify(s, (_k, v) => v instanceof Map ? [...v] : v);
    expect(j).toContain('"a b"');
    expect(j).toContain('"漢"');
    expect(j).not.toContain('かん');
  });
  test('16.3 条件つきの書式 (style:map): 合う条件のスタイルを当てる', async () => {
    const red = '<style:table-cell-properties fo:background-color="#ff0000"/>';
    const auto = style('R', 'table-cell', red) + style('C', 'table-cell', '<style:map style:condition="cell-content()&gt;10" style:apply-style-name="R"/>')
      + style('B', 'table-cell', '<style:map style:condition="cell-content-is-between(1,3)" style:apply-style-name="R"/>');
    const cell = (s: string, v: number) => `<table:table-cell table:style-name="${s}" office:value-type="float" office:value="${v}"><text:p>${v}</text:p></table:table-cell>`;
    const s = await cellsOf(`<table:table-row>${cell('C', 11)}${cell('C', 9)}${cell('B', 2)}</table:table-row>`, auto);
    const j = JSON.stringify(s, (_k, v) => v instanceof Map ? [...v] : v);
    const xfs = [...j.matchAll(/"s":(\d+)/g)].map(m => m[1]);
    expect(xfs[0]).toBe(xfs[2]);
    expect(xfs[0]).not.toBe(xfs[1]);
  });
  test('Part 4: 式の区切り (; は引数、~ は参照の和、| は配列の行、! は参照の交わり)', async () => {
    const f = (x: string) => `<table:table-cell table:formula="of:=${x}" office:value-type="float" office:value="1"><text:p>1</text:p></table:table-cell>`;
    const s = await cellsOf(`<table:table-row>${f('SUM([.A1];[.B1])')}${f('SUM({1;2|3;4})')}${f('SUM([.A1:.B2]![.B1:.C3])')}</table:table-row>`);
    const j = JSON.stringify(s, (_k, v) => v instanceof Map ? [...v] : v);
    expect(j).toContain('SUM(A1,B1)');
    expect(j).toContain('SUM({1,2;3,4})');
    expect(j).toContain('SUM(A1:B2 B1:C3)');
  });
});

const odp = (body: string, auto = '', master = '') => readFlatOdp(doc('presentation', body, auto, master), [], []);
const page = (x: string) => `<draw:page draw:name="p" draw:master-page-name="M">${x}</draw:page>`;
const M = '<style:master-page style:name="M"/>';
const rect = (attrs: string, t = '') => `<draw:rect ${attrs}>${t && `<text:p>${t}</text:p>`}</draw:rect>`;
const wh = 'svg:width="100px" svg:height="50px"';

describe('ODP (ODF 1.4)', () => {
  test('隠した層 (draw:display="none") の図形は出さない', async () => {
    const m = await odp(page(rect(`${wh} draw:layer="h"`, 'secret') + rect(wh, 'a')), '',
      '<draw:layer-set><draw:layer draw:name="h" draw:display="none"/></draw:layer-set>' + M);
    expect(m.slides[0]!.shapes.length).toBe(1);
    expect(JSON.stringify(m.slides)).not.toContain('secret');
  });
  test('19.228 draw:transform は書いた順に重ねる (回してから移す)', async () => {
    const m = await odp(page(rect(`${wh} draw:transform="rotate(-1.5707963267948966) translate(200px 100px)"`)), '', M);
    const s = m.slides[0]!.shapes[0]!;
    expect(Math.round(s.rot)).toBe(90);
    expect([Math.round(s.x), Math.round(s.y)]).toEqual([200, 100]);
  });
  test('リンクの中の図形、表の行・列のまとまり、寸法線、正多角形、中心と半径の円', async () => {
    const cell = '<table:table-cell><text:p>c</text:p></table:table-cell>';
    const m = await odp(page(`<draw:a xlink:href="#x">${rect(wh, 'a')}</draw:a>`
      + `<draw:frame ${wh}><table:table><table:table-columns><table:table-column/></table:table-columns><table:table-header-rows><table:table-row>${cell}</table:table-row></table:table-header-rows><table:table-rows><table:table-row>${cell}</table:table-row></table:table-rows></table:table></draw:frame>`
      + '<draw:measure svg:x1="0px" svg:y1="0px" svg:x2="100px" svg:y2="0px"/>'
      + `<draw:regular-polygon ${wh} draw:corners="6"/>`
      + '<draw:circle svg:cx="100px" svg:cy="100px" svg:r="20px"/>'), '', M);
    const s = m.slides[0]!.shapes;
    expect(s.map(x => x.kind)).toEqual(['group', 'table', 'line', 'poly', 'ellipse']);
    expect(s[0]!.children!.map(x => x.kind)).toEqual(['box']);   // draw:a はまとまりとして読む
    expect(s[1]!.rows!.length).toBe(2);
    expect(s[3]!.pts!.trim().split(/\s+/).length).toBe(6);
    expect([s[4]!.x, s[4]!.y, s[4]!.w, s[4]!.h].map(Math.round)).toEqual([80, 80, 40, 40]);
  });
});

describe('ODP の扇形・弧・透明度', () => {
  test('draw:kind の section・arc と draw:opacity', async () => {
    const auto = style('G', 'graphic', '<style:graphic-properties draw:fill="solid" draw:fill-color="#ff0000" draw:opacity="50%"/>');
    const circle = (kind: string) => `<draw:circle draw:style-name="G" ${wh} draw:kind="${kind}" draw:start-angle="0" draw:end-angle="90"/>`;
    const s = (await odp(page(circle('section') + circle('arc')), auto, M)).slides[0]!.shapes;
    expect(s.map(x => x.kind)).toEqual(['path', 'path']);
    expect(s[0]!.d).toBe('M50 25 L100 25 A50 25 0 0 0 50 0 Z');
    expect(s[0]!.fill).toEqual({ kind: 'solid', color: '#FF000080' });
    expect(s[1]!.fill).toEqual({ kind: 'none' });
  });
});

describe('文書の情報 (Part 3 の 4)', () => {
  test('キーワード・説明・改訂・編集の時間・利用者の項目', async () => {
    const meta = '<office:meta><meta:keyword>k1</meta:keyword><meta:keyword>k2</meta:keyword><dc:description>d</dc:description><meta:editing-cycles>3</meta:editing-cycles>'
      + '<meta:editing-duration>PT1H30M5S</meta:editing-duration><meta:user-defined meta:name="番号">12</meta:user-defined></office:meta>';
    const x = `<office:document${NS} xmlns:meta="urn:oasis:names:tc:opendocument:xmlns:meta:1.0" xmlns:dc="http://purl.org/dc/elements/1.1/" office:mimetype="application/vnd.oasis.opendocument.text">${meta}<office:body><office:text/></office:body></office:document>`;
    const want = { keywords: 'k1, k2', description: 'd', revision: '3', totalTime: 90, custom: [['番号', '12']] };
    expect((await readFlatOdt(x, [], [])).info).toMatchObject(want);
    expect(readOdfMeta(new DOMParser().parseFromString(x, 'text/xml'))).toMatchObject(want);
  });
});

describe('ODP の傾きと線の透明度', () => {
  const shape = async (tf: string) => (await odp(page(rect(`svg:width="100px" svg:height="100px" draw:transform="${tf} translate(200px 100px)"`)), '', M)).slides[0]!.shapes[0]!;
  test('19.228 skewX・skewY (LibreOffice の描き方と同じ向き)', async () => {
    const a = await shape('skewX (0.4)'), b = await shape('skewY (0.4)');
    const deg = 0.4 * 180 / Math.PI;
    expect([a.rot, a.skew]).toEqual([0, expect.closeTo(-deg, 6)]);
    // skewY: 右の辺ほど上がる (回転と横の傾きに分けて表す)
    expect(b.rot).toBeCloseTo(-deg, 6);
    expect([b.w, b.h].map(Math.round)).toEqual([109, 92]);
    const t = Math.tan(b.skew! * Math.PI / 180), r = b.rot * Math.PI / 180;
    const lx = t * b.h, ly = b.h;   // 左下の角
    expect(Math.cos(r) * lx - Math.sin(r) * ly).toBeCloseTo(0, 6);
    expect(Math.sin(r) * lx + Math.cos(r) * ly).toBeCloseTo(100, 6);
  });
  test('svg:stroke-opacity', async () => {
    const auto = style('G', 'graphic', '<style:graphic-properties draw:stroke="solid" svg:stroke-color="#00ff00" svg:stroke-opacity="50%"/>');
    const s = (await odp(page(rect(`${wh} draw:style-name="G"`)), auto, M)).slides[0]!.shapes[0]!;
    expect(s.stroke!.color).toBe('#00FF0080');
  });
});

describe('数式 (MathML)', () => {
  test('maction は選ばれた子を出す', () => {
    const x = '<math xmlns="http://www.w3.org/1998/Math/MathML"><mrow><maction actiontype="toggle" selection="2"><mi>a</mi><mi>b</mi></maction></mrow></math>';
    expect(mathString(cleanMath(new DOMParser().parseFromString(x, 'text/xml').documentElement)!)).toBe('<math xmlns="http://www.w3.org/1998/Math/MathML"><mrow><mi>b</mi></mrow></math>');
  });
  test('10.9.3・20.219 ページ番号の欄はスライドの番号、フッターと日付は指定したスライドに宣言の文字を出す', async () => {
    const wh = 'svg:width="100px" svg:height="20px"';
    const frame = (cls: string, inner: string) => `<draw:frame${cls && ` presentation:class="${cls}"`} ${wh}><draw:text-box><text:p>${inner}</text:p></draw:text-box></draw:frame>`;
    const master = '<style:master-page style:name="M">' + frame('footer', '<presentation:footer/>') + frame('date-time', '<presentation:date-time/>')
      + frame('', 'No <text:page-number>&lt;number></text:page-number>') + '</style:master-page>';
    const auto = style('on', 'drawing-page', '<style:drawing-page-properties presentation:display-footer="true"/>');
    const pg = (a: string) => `<draw:page draw:master-page-name="M" presentation:use-footer-name="f" presentation:use-date-time-name="d"${a}>${frame('', 'p<text:page-number style:num-format="i">0</text:page-number>')}</draw:page>`;
    const decls = '<presentation:footer-decl presentation:name="f">FOOT</presentation:footer-decl><presentation:date-time-decl presentation:name="d">DATE</presentation:date-time-decl>';
    const m = await odp(decls + pg(' draw:style-name="on"') + pg(''), auto, master);
    const all = m.slides.map(s => JSON.stringify(s.shapes).match(/"t(ext)?":"[^"]*"/g)!.map(x => x.split('"')[3]).join(''));
    expect(all).toEqual(['No 1FOOTpi', 'No 2pii']);
  });
});

describe('表示用ライブラリへ渡す odp', () => {
  const layers = '<draw:layer-set><draw:layer draw:name="h" draw:display="none"/><draw:layer draw:name="v"/></draw:layer-set>';
  const zip = (master: string, body: string) => {
    const z = buildZip([{ name: 'mimetype', data: Buffer.from('application/vnd.oasis.opendocument.presentation'), method: 0 as const },
      { name: 'content.xml', data: Buffer.from(`<office:document-content${NS}><office:body><office:presentation>${page(body)}</office:presentation></office:body></office:document-content>`) },
      { name: 'styles.xml', data: Buffer.from(`<office:document-styles${NS}><office:master-styles>${master}</office:master-styles></office:document-styles>`) }]);
    return z.buffer.slice(z.byteOffset, z.byteOffset + z.byteLength) as ArrayBuffer;
  };
  test('隠した層の図形を除く。隠した層が無ければそのまま', async () => {
    const body = rect(`${wh} draw:layer="h"`, 'secret') + rect(`${wh} draw:layer="v"`, 'shown');
    const out = await odfLibHiddenZip(zip(layers + M, body), 'odp');
    const content = await (await openZip(out!.slice().buffer as ArrayBuffer)).text('content.xml');
    expect(content).toContain('shown');
    expect(content).not.toContain('secret');
    expect(await odfLibHiddenZip(zip(M, body), 'odp')).toBe(null);
  });
});

describe('表示用ライブラリへ渡す ods・odt', () => {
  const zip = (kind: string, content: string) => {
    const z = buildZip([{ name: 'mimetype', data: Buffer.from('application/vnd.oasis.opendocument.' + kind), method: 0 as const }, { name: 'content.xml', data: Buffer.from(content) }]);
    return z.buffer.slice(z.byteOffset, z.byteOffset + z.byteLength) as ArrayBuffer;
  };
  const read = async (out: Uint8Array | null) => (await openZip(out!.slice().buffer as ArrayBuffer)).text('content.xml');
  const wrap = (kind: string, body: string, auto = '') => `<office:document-content${NS}><office:automatic-styles>${auto}</office:automatic-styles><office:body><office:${kind}>${body}</office:${kind}></office:body></office:document-content>`;
  test('ods: 隠した文字を除き、セルの中の箇条書きの段落を出す', async () => {
    const c = wrap('spreadsheet', '<table:table><table:table-row><table:table-cell><text:list><text:list-item><text:p>item</text:p></text:list-item></text:list></table:table-cell>'
      + '<table:table-cell><text:p>p<text:hidden-text text:is-hidden="true">secret1</text:hidden-text><text:span text:style-name="H">secret2</text:span>q</text:p></table:table-cell></table:table-row></table:table>',
      style('H', 'text', '<style:text-properties text:display="none"/>'));
    const out = await read(await odfLibHiddenZip(zip('spreadsheet', c), 'ods'));
    expect(out).not.toMatch(/secret|text:list/);
    expect(out).toMatch(/<table:table-cell[^>]*><text:p[^>]*>item</);
  });
  test('ods: 箇条書きの段落の中の注釈は、本文として外に出さない', async () => {
    const c = wrap('spreadsheet', '<table:table><table:table-row><table:table-cell><text:list><text:list-item><text:p>item<office:annotation><text:p>memo</text:p></office:annotation></text:p></text:list-item></text:list></table:table-cell></table:table-row></table:table>');
    const out = await read(await odfLibHiddenZip(zip('spreadsheet', c), 'ods'));
    expect(out).toMatch(/<office:annotation[^>]*><text:p[^>]*>memo</);
    expect(out).not.toContain('text:list');
  });
  test('7 章 text:script の中身は出さない (簡易表示と、ライブラリへ渡す前)', async () => {
    const body = '<text:p>a<text:script>secret</text:script>b</text:p>';
    expect(texts(await odt(body))).toEqual(['ab']);
    expect(await read(await odfLibHiddenZip(zip('text', wrap('text', body)), 'odt'))).not.toContain('secret');
  });
  test('odt: 畳んだ行と隠した段落を除く。何も無ければそのまま', async () => {
    const c = wrap('text', '<table:table><table:table-row table:visibility="collapse"><table:table-cell><text:p>secret</text:p></table:table-cell></table:table-row></table:table><text:p><text:hidden-paragraph text:is-hidden="true"/>secret</text:p><text:p>a</text:p>');
    expect(await read(await odfLibHiddenZip(zip('text', c), 'odt'))).not.toContain('secret');
    expect(await odfLibHiddenZip(zip('text', wrap('text', '<text:p>a</text:p>')), 'odt')).toBe(null);
  });
});
