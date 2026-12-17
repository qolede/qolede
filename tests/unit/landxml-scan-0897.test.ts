// @vitest-environment happy-dom
// 【追加 0.897】大きな LandXML の流し読みで、点・面の切り出しを正規表現と split から手書きの走査に変えた。
// 0.896 までの読み方 (下の before。正規表現・trim().split(/\s+/)・parseFloat・parseInt) と同じ点と面になることを確かめる。
import { describe, expect, test } from 'vitest';
import { LandXmlDraw } from '../../src/app/formats/landxml/landxml-draw';

const fake = (text: string, step: number) => {
  const bytes = new TextEncoder().encode(text);
  return {
    size: bytes.length,
    stream: () => new ReadableStream<Uint8Array>({ start(c) { for (let i = 0; i < bytes.length; i += step) c.enqueue(bytes.slice(i, i + step)); c.close(); } })
  } as unknown as File;
};
const fin = (n: number) => typeof n === 'number' && isFinite(n);
// 【変更 0.8501】座標・高さは大きさ 1e8 (LANDXML_COORD_ABS) までを読む (それより大きい値の点は読めない点。review-8501)
const crd = (n: number) => fin(n) && Math.abs(n) <= 1e8;

/** 0.896 までの読み方で、1 つの面の点と三角形 (番号が 1, 2, 3 … の場合) */
function before(pnts0: string, faces0: string) {
  const noComment = (s: string) => s.replace(/<!--[\s\S]*?-->/g, '');
  const pnts = noComment(pnts0), faces = noComment(faces0);
  const reP = /<(?:[\w.-]+:)?P\b([^>]*)>([^<]*)<\/(?:[\w.-]+:)?P>/g, reF = /<(?:[\w.-]+:)?F\b([^>]*)>([^<]*)<\/(?:[\w.-]+:)?F>/g;
  const pts: number[] = [], tri: number[] = [];
  let n = 0, skipped = 0, m: RegExpExecArray | null;
  while ((m = reP.exec(pnts))) {
    const a = m[2].trim().split(/\s+/);
    const north = parseFloat(a[0]), east = parseFloat(a[1]), z = parseFloat(a[2]);
    if (!crd(north) || !crd(east)) continue;
    pts.push(east, north, crd(z) ? z : NaN);
    n++;
  }
  while ((m = reF.exec(faces))) {
    if (m[1] && /\bi\s*=\s*["']1["']/.test(m[1])) continue;
    const a = m[2].trim().split(/\s+/);
    if (a.length < 3) continue;
    const i0 = parseInt(a[0], 10) - 1, i1 = parseInt(a[1], 10) - 1, i2 = parseInt(a[2], 10) - 1;
    if (!(i0 >= 0 && i0 < n && i1 >= 0 && i1 < n && i2 >= 0 && i2 < n)) { skipped++; continue; }
    tri.push(i0, i1, i2);
  }
  return { pts, tri, n, skipped };
}

const P = [
  '<P>100 200 5</P>', '<P> 100.5\t200.25\n6 </P>', '<q:P>1e3 -2E-2 +7</q:P>', '<P>12abc 34 x</P>', '<P>NaN 1 2</P>', '<P>3 Infinity 1</P>',
  '<P> 101　202 303﻿</P>', '<P>5 6</P>', '<P></P>', '<P>   </P>', '<Px>9 9 9</Px>', '<P.a>1 1 1</P.a>', '<P >8 9 10</P>',
  '<P x="1">11 12 13</P>', '<a.b-c:P>14 15 16</a.b-c:P>', '<P>17 18 19</q:P>', '<:P>1 2 3</:P>', '<P>-0 0 -0</P>', '<P>.5 5. 0x10</P>',
  '<P>1.7976931348623157e308 4.9e-324 123456789012345678901234567890</P>', '<P>20 21 22<!-- x --></P>', '<P>23 24 25</P><P>26 27 28</P>',
];
const F = [
  '<F>1 2 3</F>', '<F>+2 -0 3</F>', '<F> 4 5　6 </F>', '<F i="1">1 2 3</F>', "<F i='1'>1 2 3</F>", '<F id="1">2 3 4</F>', '<F>1 2</F>', '<F></F>',
  '<F>3abc 2x 1y</F>', '<F>0 1 2</F>', '<F>99 1 2</F>', '<F>0000000000000000002 1 3</F>', '<F>12345678901234567890 1 2</F>', '<q:F>5 6 7</q:F>',
  '<F>1.9 2.1 3</F>', '<F>-1 2 3</F>', '<Fx>1 2 3</Fx>', '<F >7 8 9</F>',
];

describe('点と面の切り出し', () => {
  test.each([1, 7, 64, 100000])('0.896 までの読み方と同じ (区切り %i バイト)', async step => {
    const pnts = P.join('\n'), faces = F.join('');
    const xml = '<?xml version="1.0"?><LandXML><Surfaces><Surface name="s"><Definition><Pnts>' + pnts + '</Pnts><Faces>' + faces + '</Faces></Definition></Surface></Surfaces></LandXML>';
    const r: any = await LandXmlDraw.scan(fake(xml, step), () => true, () => {});
    const t = r.tins[0], want = before(pnts, faces);
    const pts = Array.from({ length: t.pts.n }, (_, i) => t.pts.get(i)), tri = Array.from({ length: t.faces.n }, (_, i) => t.faces.get(i));
    expect(t.n).toBe(want.n);
    expect(pts).toEqual(want.pts);
    expect(tri).toEqual(want.tri);
    expect(t.skipped).toBe(want.skipped);
  });
});
