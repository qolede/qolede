// @vitest-environment happy-dom
// 【追加 0.9391】大きな LandXML の流し読みの点・三角形の読み (takePoints・takeFaces) を rust/kernels/src/landxml.rs に移した。
// 0.8521 までの TypeScript (tests/unit/ref/landxml-scan-ts.ts) と、点・三角形・飛ばした数・面の名前・範囲・残りの部分が 1 ビットも同じかを、
// 決まった見本・乱数で作った崩れた XML・UTF-16 と Shift_JIS のファイル・いろいろな区切りで確かめる。
import { describe, expect, test } from 'vitest';
import { LandXmlDraw } from '../../src/app/formats/landxml/landxml-draw';
import { LargeTs } from './ref/landxml-scan-ts';

const fake = (bytes: Uint8Array, step: number) => ({
  size: bytes.length,
  stream: () => new ReadableStream<Uint8Array>({ start(c) { for (let i = 0; i < bytes.length; i += step) c.enqueue(bytes.slice(i, i + step)); c.close(); } })
}) as unknown as File;
const bits = (a: ArrayLike<number>) => Array.from(Float64Array.from(a as ArrayLike<number>), v => (v !== v ? 'NaN' : Object.is(v, -0) ? '-0' : String(v)));
const all = (c: { n: number; get(i: number): number }) => { const o: number[] = []; for (let i = 0; i < c.n; i++) o.push(c.get(i)); return o; };
function view(r: any) {
  if (!r || 'over' in r) return r;
  return {
    rest: r.rest, box: r.box, zmin: bits([r.zmin]), zmax: bits([r.zmax]),
    tins: r.tins.map((t: any) => ({ n: t.n, skipped: t.skipped, name: t.name, pts: bits(all(t.pts)), faces: all(t.faces) })),
  };
}
async function same(bytes: Uint8Array, step: number) {
  const a = view(await LargeTs.scan(fake(bytes, step), () => true, () => {}));
  const b = view(await LandXmlDraw.scan(fake(bytes, step), () => true, () => {}));
  expect(b).toEqual(a);
  return b;
}
const utf8 = (s: string) => new TextEncoder().encode(s);
const wrap = (pnts: string, faces: string, name = 's') => '<?xml version="1.0"?><LandXML><Surfaces><Surface name="' + name + '"><Definition><Pnts>' + pnts + '</Pnts><Faces>' + faces + '</Faces></Definition></Surface></Surfaces></LandXML>';

// 読み違えやすい形 (landxml-scan-0897 の見本に、番号・文字参照・空白の字を足した)
const P = [
  '<P>100 200 5</P>', '<P> 100.5\t200.25\n6 </P>', '<q:P>1e3 -2E-2 +7</q:P>', '<P>12abc 34 x</P>', '<P>NaN 1 2</P>', '<P>3 Infinity 1</P>', '<P>-Infinity 3 1</P>',
  '<P> 101　202 303﻿</P>', '<P>5 6</P>', '<P></P>', '<P>   </P>', '<Px>9 9 9</Px>', '<P.a>1 1 1</P.a>', '<P >8 9 10</P>',
  '<P x="1">11 12 13</P>', '<a.b-c:P>14 15 16</a.b-c:P>', '<P>17 18 19</q:P>', '<:P>1 2 3</:P>', '<P>-0 0 -0</P>', '<P>.5 5. 0x10</P>',
  '<P>1.7976931348623157e308 4.9e-324 123456789012345678901234567890</P>', '<P>20 21 22<!-- x --></P>', '<P>23 24 25</P><P>26 27 28</P>',
  '<P>1e 2e+ 3E-</P>', '<P>+.5e1 -.e1 1.e2</P>', '<P>9e12 1 2</P>', '<P>1 2 1e15</P>', '<P>1\u00a02\u20283</P>', '<P>1\u20052\u205f3\u3000</P>', '<P>1\u00852 3</P>',
  '<P>0.1000000000000000055511151231257827 0.30000000000000004 123456789.123456789</P>', '<P>1e-400 2 3</P>',
];
const F = [
  '<F>1 2 3</F>', '<F>+2 -0 3</F>', '<F> 4 5　6 </F>', '<F i="1">1 2 3</F>', "<F i='1'>1 2 3</F>", "<F i='1\">1 2 3</F>", '<F xi="1">1 2 3</F>', '<F i = "1" >1 2 4</F>', '<F i="10">1 2 5</F>',
  '<F id="1">2 3 4</F>', '<F>1 2</F>', '<F></F>', '<F>3abc 2x 1y</F>', '<F>0 1 2</F>', '<F>99 1 2</F>', '<F>0000000000000000002 1 3</F>', '<F>12345678901234567890 1 2</F>',
  '<q:F>5 6 7</q:F>', '<F>1.9 2.1 3</F>', '<F>-1 2 3</F>', '<Fx>1 2 3</Fx>', '<F >7 8 9</F>', '<F>4294967297 1 2</F>',
];

describe('決まった見本', () => {
  test.each([1, 7, 64, 100000])('番号が 1, 2, 3 … (区切り %i バイト)', async step => { await same(utf8(wrap(P.join('\n'), F.join(''))), step); });
  test.each([1, 13, 100000])('文字の番号と文字参照 (区切り %i バイト)', async step => {
    const pts = [
      '<P id="a">1 2 3</P>', "<P id='b'>2 3 4</P>", '<P uuid="zz" id="c">3 4 5</P>', '<P id="&#97;&#x62;">4 5 6</P>', '<P id="&#xD800;">5 6 7</P>', '<P id="&#xDC00;">6 7 8</P>',
      '<P id="&#X41;">7 8 9</P>', '<P id="A">8 9 1</P>', '<P id="&#1114112;">9 1 2</P>', '<P id="&amp;&lt;&gt;&quot;&apos;">1 3 5</P>', '<P id="&bogus;&#;">2 4 6</P>',
      '<P id="😀">3 5 7</P>', '<P id="&#x1F600;">4 6 8</P>', '<P id="">5 7 9</P>', '<P ID="Q">6 8 1</P>', '<P\tid\u3000=\u00a0"sp">7 9 2</P>', '<P id="a">8 1 3</P>', '<P>9 2 4</P>',
    ].join('');
    const fs = ['<F>a b c</F>', '<F>&#97;&#x62; ab b</F>', '<F>&#xD800; &#xDC00; &#X41;</F>', '<F>A &#1114112; 😀</F>', '<F>&#x1F600; &amp;&lt;&gt;&quot;&apos; &bogus;&#;</F>',
      '<F>&#97;&#98; &#xD800;&#xDC00; 😀</F>', '<F>18 1 2</F>', '<F>c b q</F>'].join('');
    await same(utf8(wrap(pts, fs)), step);
  });
  test('途中から番号の表を作る (1, 2, 3 の後に 01)', async () => {
    await same(utf8(wrap('<P id="1">1 1 1</P><P id="2">2 2 2</P><P id="3">3 3 3</P><P id="01">4 4 4</P><P>5 5 5</P>', '<F>1 2 3</F><F>01 2 3</F><F>1 01 5</F><F>4 2 3</F>')), 5);
  });
  test('面が 2 つ・接頭辞・注釈・名前の文字参照', async () => {
    const x = '<LandXML><Surfaces><Surface name="一&#38;二"><Definition><q:Pnts><q:P id="1">1 2 3</q:P><!-- <P>9 9 9</P> --><q:P id="2">2 3 4</q:P><q:P id="3">3 4 5</q:P></q:Pnts><Faces><F>1 2 3</F><!-- <F>1 2 3</F> --></Faces></Definition></Surface>' +
      '<Surface name=\'b\'><Definition><Pnts><P id="x">5 5</P><P id="y">6 6</P><P id="z">7 7</P></Pnts><Faces><F>x y z</F><F>1 2 3</F></Faces></Definition></Surface></Surfaces></LandXML>';
    for (const step of [1, 3, 17, 1000]) await same(utf8(x), step);
  });
  test('UTF-16 と Shift_JIS のファイル', async () => {
    const x = wrap('<P id="点１">1 2 3</P><P id="点２">2 3 4</P><P id="点３">3 4 5</P>', '<F>点１ 点２ 点３</F>', '面　一');
    const u16 = new Uint8Array(2 + x.length * 2);
    u16[0] = 0xff; u16[1] = 0xfe;
    for (let i = 0; i < x.length; i++) { u16[2 + i * 2] = x.charCodeAt(i) & 255; u16[3 + i * 2] = x.charCodeAt(i) >> 8; }
    const r = await same(u16, 5);
    expect(r.tins[0].faces).toEqual([0, 1, 2]);
    // Shift_JIS (点１ = 93 5F 82 50、面 = 96 CA、全角の空白 = 81 40)
    const sj = (s: string) => s.replaceAll('点１', '\x93\x5f\x82\x50').replaceAll('点２', '\x93\x5f\x82\x51').replaceAll('点３', '\x93\x5f\x82\x52').replaceAll('面　一', '\x96\xca\x81\x40\x88\xea');
    const x2 = sj(x).replace('<?xml version="1.0"?>', '<?xml version="1.0" encoding="Shift_JIS"?>');
    const r2 = await same(Uint8Array.from(x2, c => c.charCodeAt(0)), 300);   // 宣言は最初の片で見るので、最初の片に宣言が入る区切り
    expect(r2.tins[0].name).toBe('面　一');
  });
});

describe('乱数で作った崩れた XML', () => {
  const parts = ['<P', '<P>', '</P>', '<q:P>', '</q:P>', '<F>', '</F>', '<F i="1">', ' id="', "id='", '"', "'", '>', '<', '/', ' ', '\t', '\n', '\u3000', '\u00a0', '\ufeff',
    '1', '2', '3', '12', '0', '-', '+', '.', 'e', 'E', '5e3', 'x', 'a', 'Infinity', 'NaN', '&amp;', '&#49;', '&#x31;', '&#xD800;', '&#', ';', '<!--', '-->', '😀', '点', ':', '9e9', '1e9'];
  test.each([1, 2, 3, 4, 5, 6, 7, 8])('種 %i', async seed => {
    let s = seed * 2654435761 >>> 0;
    const r = () => ((s = (s * 1103515245 + 12345) >>> 0) / 4294967296);
    for (let round = 0; round < 40; round++) {
      let pn = '', fc = '';
      for (let i = 0; i < 300; i++) {
        if (r() < 0.5) pn += '<P' + (r() < 0.4 ? ' id="' + ['1', '2', 'a', 'b', '&#49;', '01', String(i)][Math.floor(r() * 7)] + '"' : '') + '>' + [r() * 100, r() * 100, r() * 10].map(v => v.toFixed(Math.floor(r() * 4))).join(r() < 0.5 ? ' ' : '\u3000') + '</P>';
        else pn += parts[Math.floor(r() * parts.length)];
        if (r() < 0.5) fc += '<F>' + [1, 2, 3].map(() => ['1', '2', '3', 'a', 'b', '&#49;', '01', String(Math.floor(r() * 300))][Math.floor(r() * 8)]).join(' ') + '</F>';
        else fc += parts[Math.floor(r() * parts.length)];
      }
      await same(utf8(wrap(pn, fc)), 1 + Math.floor(r() * 200));
    }
  }, 60000);
});

describe('大きな面', () => {
  test('5 万点・10 万面 (番号が 1, 2, 3 … と文字の番号)', async () => {
    for (const named of [false, true]) {
      let s = 7;
      const r = () => ((s = (s * 1103515245 + 12345) >>> 0) / 4294967296);
      const N = 50000, pn: string[] = [], fc: string[] = [];
      for (let i = 1; i <= N; i++) pn.push('<P id="' + (named ? 'p' + i : i) + '">' + (-12345.678 + r() * 1000).toFixed(3) + ' ' + (45678.123 + r() * 1000).toFixed(3) + ' ' + (10 + r() * 50).toFixed(3) + '</P>\n');
      for (let i = 0; i < N * 2; i++) fc.push('<F>' + [0, 1, 2].map(() => (named ? 'p' : '') + (1 + Math.floor(r() * N))).join(' ') + '</F>\n');
      const v = await same(utf8(wrap(pn.join(''), fc.join(''))), 1 << 16);
      expect(v.tins[0].n).toBe(N);
      expect(v.tins[0].faces.length).toBe(N * 6);
    }
  }, 60000);
});
