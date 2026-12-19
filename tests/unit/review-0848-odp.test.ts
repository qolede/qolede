// @vitest-environment happy-dom
// 【追加 0.874】0.848 のレビュー (担当 D) の odp・odg の直しの試験: グラデーションの向き (D1)・単位のない角度 (D2)・
// 図形の数の上限の知らせとマスターの数え方 (D3)・表の結合と列の幅 (D4)・埋め込みの画像の覚えと %xx の名前 (D5)。
// 向きの正解は LibreOffice 24.2 の描画 (90deg は始まりの色が左)。見本は LibreOffice の出したものでなく、同じ形を小さく作る
import { describe, expect, test } from 'vitest';
import { OfficeCore } from '../../src/office-core/index';
import { odfGradientAngle } from './ref/odp-ts';   // 【変更 0.9913】角度の読みは rust/kernels/src/odp.rs に移した (wasm-kernels-9913 で突き合わせる)
// @ts-ignore 試験用の書庫を作る道具 (.mjs)
import { buildZip } from '../fixtures/zip-make.mjs';

const NS = 'xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0" ' +
  'xmlns:style="urn:oasis:names:tc:opendocument:xmlns:style:1.0" xmlns:fo="urn:oasis:names:tc:opendocument:xmlns:xsl-fo-compatible:1.0" ' +
  'xmlns:draw="urn:oasis:names:tc:opendocument:xmlns:drawing:1.0" xmlns:svg="urn:oasis:names:tc:opendocument:xmlns:svg-compatible:1.0" ' +
  'xmlns:presentation="urn:oasis:names:tc:opendocument:xmlns:presentation:1.0" xmlns:xlink="http://www.w3.org/1999/xlink" xmlns:table="urn:oasis:names:tc:opendocument:xmlns:table:1.0"';
const PNG_B64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
const flat = (o: { version?: string; styles?: string; auto?: string; master?: string; pages: string; kind?: 'presentation' | 'graphics' }) =>
  '<?xml version="1.0" encoding="UTF-8"?><office:document ' + NS + (o.version ? ' office:version="' + o.version + '"' : '') +
  ' office:mimetype="application/vnd.oasis.opendocument.' + (o.kind || 'presentation') + '"><office:styles>' + (o.styles || '') + '</office:styles>' +
  '<office:automatic-styles>' + (o.auto || '') + '</office:automatic-styles><office:master-styles>' + (o.master || '') + '</office:master-styles>' +
  '<office:body>' + (o.kind === 'graphics' ? '<office:drawing>' + o.pages + '</office:drawing>' : '<office:presentation>' + o.pages + '</office:presentation>') + '</office:body></office:document>';
async function openText(name: string, text: string) {
  const b = Buffer.from(text, 'utf8');
  const ab = b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer;
  return await OfficeCore.open(new File([ab], name), ab) as any;
}
async function render(doc: any) {
  const host = document.createElement('div');
  const pages = await doc.render(host);
  return { host, pages };
}
const gradDoc = (angle: string, version?: string) => flat({ version,
  styles: '<draw:gradient draw:name="G" draw:style="linear" draw:start-color="#3465a4" draw:end-color="#ffffff" draw:angle="' + angle + '"/>',
  auto: '<style:style style:name="gr1" style:family="graphic"><style:graphic-properties draw:fill="gradient" draw:fill-gradient-name="G"/></style:style>',
  pages: '<draw:page draw:name="p1"><draw:rect draw:style-name="gr1" svg:x="1cm" svg:y="1cm" svg:width="5cm" svg:height="3cm"/></draw:page>' });
/** 描いた線形グラデーションの向き (x1,y1,x2,y2 を小数 2 桁) と、始まりの色 */
async function gradOf(angle: string, version?: string) {
  const doc = await openText('a.fodp', gradDoc(angle, version));
  try {
    const { host } = await render(doc);
    const g = host.querySelector('linearGradient') as Element;
    return ['x1', 'y1', 'x2', 'y2'].map(k => Math.round(Number(g.getAttribute(k)) * 100) / 100 + 0).join(',') + ' ' + (g.querySelector('stop') as Element).getAttribute('stop-color');
  } finally { doc.destroy(); }
}

describe('D1 図形の線形グラデーションの向き', () => {
  test('90deg は始まりの色が左 (LibreOffice と同じ)、270deg は右', async () => {
    expect(await gradOf('90deg', '1.3')).toBe('0,0.5,1,0.5 #3465A4');
    expect(await gradOf('270deg', '1.3')).toBe('1,0.5,0,0.5 #3465A4');
  });
  test('0deg は上から、180deg は下から (今までどおり)', async () => {
    expect(await gradOf('0deg', '1.3')).toBe('0.5,0,0.5,1 #3465A4');
    expect(await gradOf('180deg', '1.3')).toBe('0.5,1,0.5,0 #3465A4');
  });
});

describe('D2 単位のない draw:angle', () => {
  test('角度の読み: 1.2 までの単位なしは 1/10 度、deg・grad・rad は単位のとおり、1.3 の単位なしは度', () => {
    expect(odfGradientAngle('900', true)).toBe(90);
    expect(odfGradientAngle('900', false)).toBe(900);
    expect(odfGradientAngle('90deg', true)).toBe(90);
    expect(odfGradientAngle('100grad', false)).toBe(90);
    expect(odfGradientAngle('1.5707963267949rad', false)).toBeCloseTo(90, 6);
    expect(odfGradientAngle(null, true)).toBe(0);
    expect(odfGradientAngle('x', true)).toBe(0);
  });
  test('office:version 1.2 の "900" と、版の書いていない "900" は 90 度 (始まりの色が左)', async () => {
    expect(await gradOf('900', '1.2')).toBe('0,0.5,1,0.5 #3465A4');
    expect(await gradOf('900')).toBe('0,0.5,1,0.5 #3465A4');
    expect(await gradOf('2700', '1.2')).toBe('1,0.5,0,0.5 #3465A4');
  });
  test('office:version 1.3 の単位なしの "90" は 90 度', async () => {
    expect(await gradOf('90', '1.3')).toBe('0,0.5,1,0.5 #3465A4');
  });
});

describe('D3 図形の数の上限', () => {
  test('線が 25,000 本の図形描画: 上限で切り、切ったことを知らせる', async () => {
    let lines = '';
    for (let i = 0; i < 25000; i++) lines += '<draw:line svg:x1="0cm" svg:y1="' + (i / 1000) + 'cm" svg:x2="5cm" svg:y2="' + (i / 1000) + 'cm"/>';
    const doc = await openText('a.fodg', flat({ kind: 'graphics', pages: '<draw:page draw:name="p1">' + lines + '</draw:page>' }));
    try {
      const { host, pages } = await render(doc);
      expect(pages.length).toBe(1);
      expect(host.querySelectorAll('line').length).toBe(20001);
      const note = host.querySelector('.oc-note');
      expect(note && note.textContent).toContain('20,000 個までを表示しています');
    } finally { doc.destroy(); }
  });
  test('上限に届かないときは知らせを出さない', async () => {
    const doc = await openText('a.fodg', flat({ kind: 'graphics', pages: '<draw:page draw:name="p1"><draw:line svg:x1="0cm" svg:y1="0cm" svg:x2="5cm" svg:y2="1cm"/></draw:page>' }));
    try { expect((await render(doc)).host.querySelector('.oc-note')).toBeNull(); } finally { doc.destroy(); }
  });
  test('マスターの飾り 40 個 × 600 枚: マスターの図形は 1 回だけ数え、最後のスライドまで飾りと本文が出る', async () => {
    let deco = '';
    for (let i = 0; i < 40; i++) deco += '<draw:line svg:x1="0cm" svg:y1="' + i + 'mm" svg:x2="5cm" svg:y2="' + i + 'mm"/>';
    let pages = '';
    for (let i = 0; i < 600; i++) pages += '<draw:page draw:name="s' + i + '" draw:master-page-name="M"><draw:frame svg:x="1cm" svg:y="1cm" svg:width="5cm" svg:height="1cm"><draw:text-box><text:p>本文 ' + i + '</text:p></draw:text-box></draw:frame></draw:page>';
    const doc = await openText('a.fodp', flat({ master: '<style:master-page style:name="M">' + deco + '</style:master-page>', pages }));
    try {
      expect(doc.stats).toMatchObject({ slides: 600, shapes: 640 });
      const { host, pages: pg } = await render(doc);
      expect(pg.length).toBe(600);
      expect(pg.every((p: any, i: number) => (p.el.textContent || '').trim() === '本文 ' + i)).toBe(true);
      expect(pg[599].el.querySelectorAll('line').length).toBe(40);
      expect(host.querySelector('.oc-note')).toBeNull();
    } finally { doc.destroy(); }
  });
});

describe('D4 表の結合セルと列の幅', () => {
  const cell = (t: string, attr = '') => '<table:table-cell' + attr + '><text:p>' + t + '</text:p></table:table-cell>';
  const table = '<table:table><table:table-column table:style-name="co1"/><table:table-column table:style-name="co2" table:number-columns-repeated="2"/>' +
    '<table:table-row>' + cell('H1') + cell('H2') + cell('H3') + '</table:table-row>' +
    '<table:table-row>' + cell('A', ' table:number-columns-spanned="2"') + '<table:covered-table-cell/>' + cell('a3') + '</table:table-row>' +
    '<table:table-row>' + cell('B', ' table:number-rows-spanned="2"') + cell('b2') + cell('b3') + '</table:table-row>' +
    '<table:table-row><table:covered-table-cell/>' + cell('c2') + cell('c3') + '</table:table-row></table:table>';
  const doc0 = (cols: string) => flat({ auto: cols,
    pages: '<draw:page draw:name="p1"><draw:frame svg:x="1cm" svg:y="1cm" svg:width="8cm" svg:height="4cm">' + table + '</draw:frame></draw:page>' });
  test('横の結合は colSpan、縦の結合は rowSpan にし、結合の右のセルを元の列に出す', async () => {
    const doc = await openText('a.fodp', doc0(''));
    try {
      const { host } = await render(doc);
      const rows = Array.from(host.querySelectorAll('table tr')).map(tr => Array.from(tr.children).map(td => {
        const c = td as HTMLTableCellElement;
        return (c.textContent || '') + (c.colSpan > 1 ? '[横' + c.colSpan + ']' : '') + (c.rowSpan > 1 ? '[縦' + c.rowSpan + ']' : '');
      }));
      expect(rows).toEqual([['H1', 'H2', 'H3'], ['A[横2]', 'a3'], ['B[縦2]', 'b2', 'b3'], ['c2', 'c3']]);
      expect(host.querySelectorAll('table col').length).toBe(0);   // 列の幅の指定が無ければ等分のまま
    } finally { doc.destroy(); }
  });
  test('列の幅 (table:table-column のスタイル) を、表の幅に対する割合で出す', async () => {
    const cols = '<style:style style:name="co1" style:family="table-column"><style:table-column-properties style:column-width="4cm"/></style:style>' +
      '<style:style style:name="co2" style:family="table-column"><style:table-column-properties style:column-width="2cm"/></style:style>';
    const doc = await openText('a.fodp', doc0(cols));
    try {
      const { host } = await render(doc);
      expect(Array.from(host.querySelectorAll('table col')).map(c => (c as HTMLElement).style.width)).toEqual(['50.000%', '25.000%', '25.000%']);
    } finally { doc.destroy(); }
  });
});

describe('D5 埋め込みの画像', () => {
  test('fodp: マスターページの画像は、スライドが何枚でも 1 回だけ取り出す', async () => {
    const made: number[] = [];
    const orig = URL.createObjectURL;
    (URL as any).createObjectURL = (b: Blob) => { made.push(b.size); return 'blob:d5-' + made.length; };
    try {
      let pages = '';
      for (let i = 0; i < 5; i++) pages += '<draw:page draw:name="s' + i + '" draw:master-page-name="M"/>';
      const doc = await openText('a.fodp', flat({ pages,
        master: '<style:master-page style:name="M"><draw:frame svg:x="0cm" svg:y="0cm" svg:width="2cm" svg:height="2cm"><draw:image><office:binary-data>' + PNG_B64 + '</office:binary-data></draw:image></draw:frame></style:master-page>' }));
      try {
        expect(made.length).toBe(1);
        const { host } = await render(doc);
        expect(Array.from(host.querySelectorAll('img')).map(i => i.getAttribute('src'))).toEqual(Array(5).fill('blob:d5-1'));
      } finally { doc.destroy(); }
    } finally { (URL as any).createObjectURL = orig; }
  });
  test('odp: %20 で書かれた画像の名前と、重ねた ./ を解いて探す', async () => {
    const B = (s: string) => Buffer.from(s, 'utf8');
    const frame = (href: string) => '<draw:frame svg:x="0cm" svg:y="0cm" svg:width="2cm" svg:height="2cm"><draw:image xlink:href="' + href + '"/></draw:frame>';
    const content = '<?xml version="1.0" encoding="UTF-8"?><office:document-content ' + NS + '><office:body><office:presentation><draw:page draw:name="p1">' +
      frame('Pictures/a%20b.png') + frame('././Pictures/c.png') + '</draw:page></office:presentation></office:body></office:document-content>';
    const z = buildZip([{ name: 'mimetype', data: B('application/vnd.oasis.opendocument.presentation'), method: 0 }, { name: 'content.xml', data: B(content) },
      { name: 'Pictures/a b.png', data: Buffer.from(PNG_B64, 'base64') }, { name: 'Pictures/c.png', data: Buffer.from(PNG_B64, 'base64') }]);
    const ab = z.buffer.slice(z.byteOffset, z.byteOffset + z.byteLength) as ArrayBuffer;
    const doc: any = await OfficeCore.open(new File([ab], 'a.odp'), ab);
    try {
      const { host } = await render(doc);
      expect(host.querySelectorAll('img').length).toBe(2);
    } finally { doc.destroy(); }
  });
});
