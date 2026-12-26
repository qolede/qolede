// 【追加 0.17421】JWW の表示の直しの試験 (図面はどれもここで組み立てる)。
//   部分図の 64 ビットの時刻、SXF 対応線種の使っていない欄、図形の無い版 4.20・6.00、名前に「,」のある画像
import { describe, expect, test } from 'vitest';
import { JwwReader } from '../../src/cad-engine/jww';
import { ParseWarn } from '../../src/cad-engine/model';
import { ascii, base, buf, cs, d, dw, fullHeader, header, line, newClass, text, w } from './jww-make';

const ents = (doc: any) => doc._paperLayouts?.length ? doc._paperLayouts.flatMap((p: any) => p.entitiesArr) : doc._entities;
const parse = async (b: number[]) => { ParseWarn.reset(); const doc: any = await JwwReader.parse(buf(b), 'a.jww'); return { doc, es: ents(doc), warn: ParseWarn.count }; };
const insert = (no: number) => [...base(), ...d(10), ...d(20), ...d(1), ...d(1), ...d(0), ...dw(no)];

describe('部分図の作った時刻 (0.17421)', () => {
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

describe('SXF 対応線種の使っていない欄 (0.17421)', () => {
  test('形の数が 11 以上・負の長さの欄は形なしにし、ほかの線種の形と拡張線色の線幅は残す', async () => {
    const h = fullHeader({ maxDraw: -100, extPens: { 3: 70 }, sxf: { 31: { name: 'dashed', mm: [6, 1.5] }, 47: { name: 'user', mm: [] }, 48: { name: 'x', mm: [-1, 2] } } });
    // 47 番の形の数だけを 32 にする (名前「user」の後ろの DWORD)
    const at = h.findIndex((_, i) => h[i] === 4 && String.fromCharCode(...h.slice(i + 1, i + 5)) === 'user');
    h[at + 5] = 32;
    const { doc, es, warn } = await parse([...h, ...w(1), ...newClass('CDataSen', 700), ...line(0, 0, 10, 0, base({ style: 31, color: 103 })), ...w(0), ...dw(0)]);
    expect(warn).toBe(0);
    expect(doc._lineTypes?.JWW_SXF1 ?? doc.lineTypes?.().JWW_SXF1).toEqual([6, -1.5]);
    expect(es[0]._props.lineTypeName).toBe('JWW_SXF1');
    expect(es[0]._props.lineWeightMm).toBeCloseTo(0.7);
  });
});

describe('図形の無い図面 (0.17421)', () => {
  test('版 4.20・6.00 も、版 7.00 と同じに空の図面として開く', async () => {
    for (const version of [420, 600, 700]) {
      const { es, doc } = await parse([...fullHeader({ version }), ...w(0), ...w(0), ...(version >= 700 ? dw(0) : [])]);
      expect(es.length, String(version)).toBe(0);
      expect(doc.header().variable('$JWWVERSION')).toBe(String(version));
    }
  });
});

describe('画像の名前の中の「,」 (0.17421)', () => {
  const img = async (s: string) => { const { doc } = await parse([...header(), ...w(1), ...newClass('CDataMoji'), ...text(ascii(s)), ...w(0)]); return doc._sxfRasters?.[0]?.file ?? doc._sxfRasters?.[0]?.name ?? null; };
  test('数の並びが始まる前までを名前にする', async () => {
    expect(await img('^@BMa.bmp,30,40,0,0,1,0')).toContain('a.bmp');
    expect(await img('^@BMa,b.bmp,30,40,0,0,1,0')).toContain('a,b.bmp');
    expect(await img('^@BMa,1,b.bmp,30,40')).toContain('a,1,b.bmp');
    expect(await img('^@BMa,b.bmp')).toBeNull();
  });
});
