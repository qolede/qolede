// 【追加 0.12871】縦字 (半角の字も立てる) と、部分図の参照のレイヤ (線種番号の 0x40)。図面はどれもここで組み立てる
import { describe, expect, test } from 'vitest';
import { JwwReader } from '../../src/cad-engine/jww/reader';
import { JwcReader } from '../../src/cad-engine/jww/jwc';
import { CadText, ParseWarn } from '../../src/cad-engine/common/model';
import { ascii, base, buf, cs, d, dw, header, line, newClass, text, w } from './jww-make';
import { makeJwc } from './jwc-make';

const ents = (doc: any) => (doc._paperLayouts?.length ? doc._paperLayouts.flatMap((p: any) => p.entitiesArr) : [...doc.entities()]) as any[];
const parse = async (b: number[]) => { ParseWarn.reset(); return await JwwReader.parse(buf(b), 'a.jww') as any; };
const flagged = (flag: number) => { const b = base(); b[b.length - 2] = flag; return b; };
const moji = async (s: number[], o: Parameters<typeof text>[1]) => ents(await parse([...header(), ...w(1), ...newClass('CDataMoji'), ...text(s, o), ...w(0)])).find(e => e instanceof CadText) as CadText;

describe('縦字の半角の字', () => {
  const down = { ex: 0, ey: -6, rot: -90 };
  test('属性の旗の縦字は、半角の字も立てる印を付ける (送りは半分のまま)', async () => {
    const t = await moji(ascii('AB'), { ...down, base: flagged(0x20) });
    expect([t.isVert, t.halfSp, t.halfUpright]).toEqual([true, true, true]);
  });
  test('上向きでも同じ (字は上下が逆さになる)', async () => {
    const t = await moji(ascii('12'), { ex: 0, ey: 6, rot: 90, base: flagged(0x20) });
    expect(t.isVert).toBe(true);
    expect(t.halfUpright).toBe(true);
  });
  test('書体名の「@」の縦字は今までどおり', async () => {
    const t = await moji(ascii('AB'), { ...down, font: '@MS Gothic' });
    expect(t.isVert).toBe(true);
    expect(t.halfUpright).toBeFalsy();
  });
});

describe('JWC の縦字', () => {
  const doc = async (e: [number, number], flags: number) => ents(await JwcReader.parse(makeJwc({ texts: [{ s: [50, 80], e, preset: 3, layer: 0, bytes: [65, 66], flags }] }).slice().buffer));
  const first = async (e: [number, number], flags: number) => (await doc(e, flags)).find(x => x instanceof CadText) as CadText;
  test('下向きで縦の印があれば、字を立てて積む', async () => {
    const t = await first([50, 50], 0x20);
    expect([t.isVert, t.halfUpright, t.rot]).toEqual([true, true, 0]);
  });
  test('印が無い・上向きは今までどおり', async () => {
    expect((await first([50, 50], 0)).isVert).toBeFalsy();
    expect((await first([50, 110], 0x20)).isVert).toBeFalsy();
  });
});

describe('部分図の参照のレイヤ', () => {
  // 参照はレイヤ 1、中身の線はレイヤ 3
  const drawing = (style: number) => [...header(700), ...w(1), ...newClass('CDataBlock', 700), ...base({ style, layer: 1 }), ...d(0), ...d(0), ...d(1), ...d(1), ...d(0), ...dw(0),
    ...w(1), ...newClass('CDataList', 0), ...base(), ...dw(0), ...dw(1), ...dw(0x65000000), ...cs(ascii('A')), ...w(1), ...newClass('CDataSen', 0), ...line(0, 0, 5, 0, base({ layer: 3 })), ...dw(0)];
  const layer = async (style: number) => ents(await parse(drawing(style))).map(e => e._props.layerName);
  test('線種番号の 0x40 が無ければ、中身は参照のレイヤで表示を決める', async () => {
    const [ref] = await layer(1);
    const [own] = await layer(0x41);
    expect(ref).not.toBe(own);
    expect(ref).toMatch(/1/);
    expect(own).toMatch(/3/);
  });
});

describe('縦字の送りと寝かせる字', () => {
  test('長さの無い縦字は、文字の高さで送る', async () => {
    const t = await moji(ascii('AB'), { ex: 0, ey: 0, rot: -90, sx: 6, sy: 3, base: flagged(0x20) });
    expect(t.fitW).toBeCloseTo(3);
  });
});
