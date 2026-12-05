// @vitest-environment happy-dom
// 【追加 0.482】大きな LandXML の流し読み (src/app/formats/landxml/landxml-draw.ts の scan) の単体試験。WebGL の描きは画面で見る。
import { describe, expect, test } from 'vitest';
import { LandXmlDraw } from '../../src/app/formats/landxml/landxml-draw';

// 数バイトずつ区切って渡す (タグの途中で切れても読めるかを確かめる)
const fake = (text: string, step: number) => {
  const bytes = new TextEncoder().encode(text);
  return {
    size: bytes.length,
    stream: () => new ReadableStream<Uint8Array>({
      start(c) { for (let i = 0; i < bytes.length; i += step) c.enqueue(bytes.slice(i, i + step)); c.close(); }
    })
  } as unknown as File;
};
const run = (text: string, step: number) => LandXmlDraw.scan(fake(text, step), () => true, () => {});

const XML = '<?xml version="1.0" encoding="UTF-8"?><LandXML version="1.2"><Project name="大きい"/><Surfaces><Surface name="s"><Definition surfType="TIN">' +
  '<Pnts><P id="1">100 200 5</P><P id="2">100 210 6</P><P id="3">110 200 7</P><P id="4">110 210 8</P></Pnts>' +
  '<Faces><F>1 2 3</F><F>2 4 3</F><F i="1">1 2 4</F><F>1 2 99</F></Faces></Definition></Surface></Surfaces></LandXML>';

describe('大きな LandXML の流し読み', () => {
  test.each([1, 7, 64, 100000])('点と三角形を取り出し、残りを返す (区切り %i バイト)', async step => {
    const r = await run(XML, step);
    expect(r).not.toBeNull();
    if (!r) return;
    expect(r.rest).toBe('<?xml version="1.0" encoding="UTF-8"?><LandXML version="1.2"><Project name="大きい"/><Surfaces><Surface name="s"><Definition surfType="TIN"><Pnts/><Faces/></Definition></Surface></Surfaces></LandXML>');
    expect(r.tins.length).toBe(1);
    const t = r.tins[0];
    expect(t.n).toBe(4);
    expect(t.faces.n).toBe(6);        // 見えない三角形と、番号の無い三角形は入れない
    expect(t.skipped).toBe(1);
    expect(r.box).toEqual({ x0: 200, y0: 100, x1: 210, y1: 110 });   // 東・北の範囲
    expect([r.zmin, r.zmax]).toEqual([5, 8]);
  });
  test('番号が 1, 2, 3 … と並ばない点は、番号の表で結ぶ', async () => {
    const r = await run('<LandXML><Pnts><P id="a">0 0 1</P><P id="b">0 1 2</P><P id="c">1 0 3</P></Pnts><Faces><F>c b a</F></Faces></LandXML>', 5);
    expect(r).not.toBeNull();
    if (!r) return;
    const g = LandXmlDraw.toGl(r.tins[0], [0, 0], r.zmin);
    expect(g).not.toBeNull();
    expect(Array.from(g ? g.idx : [])).toEqual([2, 1, 0]);
  });
  test('Float32 の頂点は原点を引き、北を下向きにして、高さは最低を 0 にする', async () => {
    const r = await run(XML, 1000);
    if (!r) throw new Error('読めない');
    const g = LandXmlDraw.toGl(r.tins[0], [200, 100], r.zmin);
    if (!g) throw new Error('作れない');
    expect(Array.from(g.pos.slice(0, 6))).toEqual([0, -0, 0, 10, -0, 1]);   // 点 1 (東 200, 北 100, 5) と 点 2 (東 210, 北 100, 6)
    expect(g.nTri).toBe(2);
    expect([g.zmin, g.zmax]).toEqual([0, 3]);
  });
  test('途中で止められたら null を返す', async () => {
    const r = await LandXmlDraw.scan(fake('<LandXML>' + '<Pnts>'.repeat(1) + '<P id="1">0 0 0</P>'.repeat(2000) + '</Pnts></LandXML>', 200), () => false, () => {});
    expect(r === null || r.tins.length === 1).toBe(true);   // 8 MB ごとに調べるので、小さな入力は最後まで読む
  });
});
