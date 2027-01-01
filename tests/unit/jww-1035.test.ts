// 【追加 0.1035】Jw_cad の図形登録のファイル (JWS)。ezjww (MIT) の JWS_FORMAT.md・jws/parser.rs の並びのとおり。
import { describe, expect, test } from 'vitest';
import { JwwReader } from '../../src/cad-engine/jww/reader';
import { CadLine, CadText } from '../../src/cad-engine/common/model';
import { ascii, base, buf, cs, d, dw, line, newClass, w } from './jww-make';

/** JWS の見出し (452 バイト) */
function jwsHeader(ver = 700, opt: { ox?: number; oy?: number; scales?: number[] } = {}) {
  const b: number[] = [...ascii('JwsData.')];
  for (let i = 0; i < 192; i++) b.push(0x2E);
  b.push(...dw(ver), ...d(opt.ox ?? 10), ...d(opt.oy ?? 20));
  for (let g = 0; g < 16; g++) b.push(...d(opt.scales?.[g] ?? 1));
  for (let i = 0; i < 6; i++) b.push(...dw(0));
  for (let i = 0; i < 6; i++) b.push(...d(0));
  b.push(...d(0), ...d(0), ...d(100), ...d(100));
  expect(b.length).toBe(452);
  return b;
}
const moji = (s: number[]) => [...base(), ...d(0), ...d(0), ...d(10), ...d(0), ...dw(0), ...d(2.5), ...d(2.5), ...d(0), ...d(0), ...cs(ascii('MS Gothic')), ...cs(s)];

describe('JWS (図形登録)', () => {
  test('線と文字、挿入の基準点・縮尺 (用紙に並べない)', async () => {
    const b = [...jwsHeader(700, { scales: [50, 100] }), ...w(2), ...newClass('CDataSen', 700), ...line(0, 0, 10, 20, base({ group: 1 })), ...newClass('CDataMoji', 700), ...moji(ascii('ABC')), ...w(0)];
    const doc: any = await JwwReader.parse(buf(b), 'a.jws');
    expect(doc._paperLayouts).toEqual([]);
    expect(doc._entities.map((e: any) => e.constructor.name)).toEqual(['CadLine', 'CadText']);
    expect(doc._entities[1].text()).toBe('ABC');
    expect(doc._entities[0]._props.layerName).toBe('1-0');
    expect(doc._jww).toEqual({ paper: '', groups: [{ g: 0, name: '', scale: 50 }, { g: 1, name: '', scale: 100 }], symbol: { x: 10, y: 20 }, dashStretch: true });
    expect(doc.header().variable('$JWSVERSION')).toBe('700');
  });
  test('部分図 (図形の一覧のあとの部分図の一覧) を展開する', async () => {
    const b = [...jwsHeader(), ...w(1), ...newClass('CDataBlock', 700), ...base(), ...d(5), ...d(5), ...d(1), ...d(1), ...d(0), ...dw(1),
      ...w(1), ...newClass('CDataList', 700), ...base(), ...dw(1), ...dw(0), ...dw(0), ...cs(ascii('B')), ...w(1), ...newClass('CDataSen', 700), ...line(0, 0, 1, 0)];
    const doc: any = await JwwReader.parse(buf(b), 'a.jws');
    const ls = doc._entities.filter((e: any) => e instanceof CadLine);
    expect(ls.length).toBe(1);
    expect([ls[0].start().x, ls[0].end().x]).toEqual([5, 6]);
  });
  test('見出しが 600 でクラスの版が 700 (Jw_cad 10.02 の旧形式の保存) も読む', async () => {
    const b = [...jwsHeader(600), ...w(1), ...newClass('CDataMoji', 700), ...moji(ascii('X')), ...w(0)];
    const doc: any = await JwwReader.parse(buf(b), 'a.jws');
    expect(doc._entities[0]).toBeInstanceOf(CadText);
  });
  test('200 より前の版の番号と、見出しの途中で切れたものは開けない', async () => {
    await expect(JwwReader.parse(buf([...jwsHeader(100), ...w(0), ...w(0)]), 'a.jws')).rejects.toThrow(/版/);
    await expect(JwwReader.parse(buf(jwsHeader().slice(0, 300)), 'a.jws')).rejects.toThrow(/452/);
  });
  test('UTF-8 の文字列 (Wine の Jw_cad) も見分ける', async () => {
    const u = Array.from(new TextEncoder().encode('日本語の部品'));
    const doc: any = await JwwReader.parse(buf([...jwsHeader(), ...w(1), ...newClass('CDataMoji', 700), ...moji(u), ...w(0)]), 'a.jws');
    expect(doc._entities[0].text()).toBe('日本語の部品');
    expect(doc.header().variable('$JWWTEXTENC')).toBe('UTF-8');
  });
});
