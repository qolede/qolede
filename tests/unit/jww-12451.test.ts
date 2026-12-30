// 【追加 0.12451】JWW の表示の直しの試験 (図面はどれもここで組み立てる)。
//   部分図の 64 ビットの時刻、SXF 対応線種の使っていない欄、図形の無い版 4.20・6.00、名前に「,」のある画像、用紙の割り付け (原点の用紙。0.12481)
import { describe, expect, test } from 'vitest';
import { JwwReader } from '../../src/cad-engine/jww/reader';
import { CadLine, CadPoint, EntityProperties, ParseWarn, Point2D } from '../../src/cad-engine/common/model';
import { ascii, base, buf, cs, d, dw, fullHeader, header, line, newClass, text, w } from './jww-make';

const ents = (doc: any) => doc._paperLayouts?.length ? doc._paperLayouts.flatMap((p: any) => p.entitiesArr) : doc._entities;
const parse = async (b: number[]) => { ParseWarn.reset(); const doc: any = await JwwReader.parse(buf(b), 'a.jww'); return { doc, es: ents(doc), warn: ParseWarn.count }; };
const insert = (no: number) => [...base(), ...d(10), ...d(20), ...d(1), ...d(1), ...d(0), ...dw(no)];

describe('部分図の作った時刻 (0.12451)', () => {
  const drawing = (time: number[]) => [...fullHeader(), ...w(2), ...newClass('CDataBlock', 700), ...insert(0), ...w(0x8001), ...insert(1),
    // 番号: CDataBlock 1、部分図の参照 2・3、CDataList 4、1 つ目の部分図 5、CDataSen 6、線 7
    ...w(2), ...newClass('CDataList', 0), ...base(), ...dw(0), ...dw(1), ...time, ...cs(ascii('A')), ...w(1), ...newClass('CDataSen', 0), ...line(0, 0, 5, 0),
    ...w(0x8004), ...base(), ...dw(1), ...dw(1), ...time, ...cs(ascii('B')), ...w(1), ...w(0x8006), ...line(0, 0, 0, 7), ...dw(0)];
  test('64 ビットの時刻 (0x8000000A の印と 8 バイト) の部分図も、32 ビットのものと同じに開く', async () => {
    for (const time of [dw(0x65000000), [...dw(0x8000000a), ...dw(0x65000000), ...dw(0)]]) {
      const { es, warn } = await parse(drawing(time));
      expect(warn).toBe(0);
      expect(es.map((e: any) => [e.constructor.name, e.startPt.x, e.startPt.y, e.endPt.x, e.endPt.y])).toEqual([['CadLine', 10, 20, 15, 20], ['CadLine', 10, 20, 10, 27]]);
    }
  });
});

describe('SXF 対応線種の使っていない欄 (0.12451)', () => {
  test('形の数が 11 以上・負の長さの欄は形なしにし、ほかの線種の形と拡張線色の線幅は残す', async () => {
    const h = fullHeader({ maxDraw: -100, extPens: { 3: 70 }, sxf: { 31: { name: 'dashed', mm: [6, 1.5] }, 47: { name: 'user', mm: [] }, 48: { name: 'x', mm: [-1, 2] } } });
    // 47 番の形の数だけを 32 にする (名前「user」の後ろの DWORD)
    const at = h.findIndex((_, i) => h[i] === 4 && String.fromCharCode(...h.slice(i + 1, i + 5)) === 'user');
    h[at + 5] = 32;
    const { doc, es, warn } = await parse([...h, ...w(1), ...newClass('CDataSen', 700), ...line(0, 0, 10, 0, base({ style: 32, color: 103 })), ...w(0), ...dw(0)]);
    expect(warn).toBe(0);
    expect(doc._lineTypes?.JWW_SXF2 ?? doc.lineTypes?.().JWW_SXF2).toEqual([6.09375, -1.40625]);   // 【変更 0.14351】32 番は決まった模様
    expect(es[0]._props.lineTypeName).toBe('JWW_SXF2');
    expect(es[0]._props.lineWeightMm).toBeCloseTo(0.7);
  });
});

describe('図形の無い図面 (0.12451)', () => {
  test('版 4.20・6.00 も、版 7.00 と同じに空の図面として開く', async () => {
    for (const version of [420, 600, 700]) {
      const { es, doc } = await parse([...fullHeader({ version }), ...w(0), ...w(0), ...(version >= 700 ? dw(0) : [])]);
      expect(es.length, String(version)).toBe(0);
      expect(doc.header().variable('$JWWVERSION')).toBe(String(version));
    }
  });
});

describe('画像の名前の中の「,」 (0.12451)', () => {
  const img = async (s: string) => { const { doc } = await parse([...header(), ...w(1), ...newClass('CDataMoji'), ...text(ascii(s)), ...w(0)]); return doc._sxfRasters?.[0]?.file ?? doc._sxfRasters?.[0]?.name ?? null; };
  test('数の並びが始まる前までを名前にする', async () => {
    expect(await img('^@BMa.bmp,30,40,0,0,1,0')).toContain('a.bmp');
    expect(await img('^@BMa,b.bmp,30,40,0,0,1,0')).toContain('a,b.bmp');
    expect(await img('^@BMa,1,b.bmp,30,40')).toContain('a,1,b.bmp');
    expect(await img('^@BMa,b.bmp')).toBeNull();
  });
});

describe('用紙の割り付け (0.12481)', () => {
  const pr = (layer = '0') => EntityProperties.of(layer, '#000000', '', 0.25);
  const ln = (x1: number, y1: number, x2: number, y2: number, layer?: string) => new CadLine(new Point2D(x1, y1), new Point2D(x2, y2), pr(layer));
  const pt = (x: number, y: number, layer?: string) => new CadPoint(new Point2D(x, y), pr(layer));
  const pts = (n: number, x: number, y: number) => Array.from({ length: n }, (_, i) => pt(x + (i % 10) * 5, y + Math.floor(i / 10) * 5));
  const grid = (n: number, x: number, y: number) => Array.from({ length: n }, (_, i) => pt(x + (i % 60) * 4, y + Math.floor(i / 60) * 4));
  const frame = (cx: number, cy: number) => [ln(cx - 200, cy - 140, cx + 200, cy - 140), ln(cx + 200, cy - 140, cx + 200, cy + 140), ln(cx + 200, cy + 140, cx - 200, cy + 140), ln(cx - 200, cy + 140, cx - 200, cy - 140)];
  const box = (l: any) => [l.frameBds.minX, l.frameBds.minY, l.frameBds.maxX, l.frameBds.maxY];
  const A3 = [-210, -148.5, 210, 148.5];
  test('用紙に収まる図面は、図形が片寄っていても原点を中心にした 1 枚', () => {
    const lays = JwwReader.createPageLayouts([ln(-190, -130, -100, -60)], 420, 297);
    expect(lays.map(box)).toEqual([A3]);
  });
  test('用紙の外に下書きの図形があっても 1 枚のまま (図形は捨てない)', () => {
    const es = [...frame(0, 0), ...pts(100, -100, -50), ln(300, 0, 340, 0), pt(-900, 700)];
    const lays = JwwReader.createPageLayouts(es, 420, 297);
    expect(lays.map(box)).toEqual([A3]);
    expect(lays[0].entitiesArr.length).toBe(es.length);
  });
  test('外に別の用紙の枠があれば、用紙を分ける', () => {
    const lays = JwwReader.createPageLayouts([...frame(0, 0), ...pts(200, -100, -50), ...frame(430, 0), ...pts(20, 400, 0)], 420, 297);
    expect(lays.length).toBe(2);
  });
  // 0.7431 で直した「用紙が縦横に並ぶ図面」が、図形の数が偏っていても、枠の線が無くても、今までどおり用紙ごとに分かれること
  test('用紙が縦横に並ぶ図面は、原点の用紙に図形が集まっていても用紙ごとに分ける', () => {
    for (const [cols, rows] of [[2, 1], [1, 2], [2, 2], [4, 6]]) for (const few of [1, 5, 40]) {
      const es: any[] = [];
      for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) es.push(...frame(c * 430, -r * 310), ...grid(r + c ? few : 3000, c * 430 - 120, -r * 310 - 100));
      const lays = JwwReader.createPageLayouts(es, 420, 297);
      expect(lays.length, `${cols} 列 ${rows} 段 ${few} 個`).toBe(cols * rows);
      expect(new Set(lays.flatMap(l => l.entitiesArr)).size).toBe(es.length);
    }
  });
  test('枠の線が無くても、外の図形が用紙の半分以上に広がっていれば 1 枚にまとめない', () => {
    const wide = (n: number) => Array.from({ length: n }, (_, i) => pt(330 + (i % 6) * 50, -110 + Math.floor(i / 6) * 60));
    const at = (n: number) => JwwReader.createPageLayouts([...grid(3000, -120, -100), ...wide(n)], 420, 297);
    expect(at(24).length).toBeGreaterThan(1);
    expect(at(19).map(box)).toEqual([A3]);   // 20 個に届かない
    expect(JwwReader.createPageLayouts([...grid(3000, -120, -100), ...pts(60, 330, 0)], 420, 297).map(box)).toEqual([A3]);   // 1 か所に固まった下書き
  });
  test('隠したレイヤの図形では分けない', () => {
    const es = [...pts(10, 0, 0), ...frame(430, 0).map(e => { e._props.layerName = 'H'; return e; }), ...Array.from({ length: 30 }, (_, i) => pt(400 + i, 0, 'H'))];
    expect(JwwReader.createPageLayouts(es, 420, 297, new Set(['H'])).map(box)).toEqual([A3]);
    expect(JwwReader.createPageLayouts(es, 420, 297).length).toBeGreaterThan(0);
  });
  test('何枚かに分けても、原点の用紙の図形がどの用紙にも入らなければ原点の用紙を足す', () => {
    // 縦の長い線 3 組で右に 2 枚に分かれ、原点の用紙の図形はどちらの枠にも入らない
    const seps = [400, 820, 1240].map(x => ln(x, -140, x, 140));
    const at = (n: number) => JwwReader.createPageLayouts([...pts(n, -100, -50), ...seps, ...grid(200, 500, -100), ...grid(200, 900, -100)], 420, 297);
    const lays = at(60);
    expect(lays.map(box)[0]).toEqual(A3);
    expect(lays.length).toBe(3);
    expect(at(19).map(box)).not.toContainEqual(A3);   // 20 個に届かない
    // 原点をまたいで 2 枚が並ぶ図面には足さない
    const two = JwwReader.createPageLayouts([...[-430, 0, 430].map(x => ln(x, -140, x, 140)), ...grid(300, -350, -60), ...grid(300, 60, -60)], 420, 297);
    expect(two.length).toBe(2);
  });
  test('決まった升目で、長い線が横切るだけの升目は用紙にしない', () => {
    const es = [...pts(60, -200, 0), ...pts(60, 700, 0), ln(-200, -140, 1500, 140), ln(-200, 140, 1500, -140)];
    const lays = JwwReader.createPageLayouts(es, 420, 297);
    expect(new Set(lays.flatMap(l => l.entitiesArr)).size).toBe(es.length);
    for (const l of lays) expect(l.entitiesArr.filter(e => e instanceof CadPoint).length).toBeGreaterThan(4);
  });
  test('原点から離れた図面 (ほかの CAD の書き出し) は、今までどおり図形の真ん中に用紙を置く', () => {
    const lays = JwwReader.createPageLayouts([ln(1000, 1000, 1400, 1280)], 420, 297);
    expect(lays.map(box)).toEqual([[990, 991.5, 1410, 1288.5]]);
  });
});
