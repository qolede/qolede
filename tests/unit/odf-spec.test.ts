// @vitest-environment happy-dom
// ODF 1.4 の仕様どおりに読むことの確かめ (自前の読み手 rust/kernels/src/odt.rs・ods.rs・odp.rs)。
// 凍結した TypeScript (tests/unit/ref/*-ts.ts) との比べは、ここにある点を作らない (tests/unit/*-gen.ts の【変更】)。
// 節の番号は Part 3 (スキーマ)。
import { describe, expect, test } from 'vitest';
import { readFlatOdt } from '../../src/office-core/odt';
import { readFlatOds } from '../../src/office-core/ods';
import { readFlatOdp } from '../../src/office-core/odp';
import { odfLibLayerZip } from '../../src/office-core/odf-lib-layers';
import { openZip } from '../../src/office-core/prelude';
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
    const out = await odfLibLayerZip(zip(layers + M, body));
    const content = await (await openZip(out!.slice().buffer as ArrayBuffer)).text('content.xml');
    expect(content).toContain('shown');
    expect(content).not.toContain('secret');
    expect(await odfLibLayerZip(zip(M, body))).toBe(null);
  });
});
