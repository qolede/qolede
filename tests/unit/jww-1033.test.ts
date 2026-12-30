// 【追加 0.1033】JWW のレイヤ名・グループ名・用紙の大きさ・図形の無い図面。ezjww (MIT) の見出しの読み方と同じ。
import { describe, expect, test } from 'vitest';
import { JwwReader } from '../../src/cad-engine/jww/reader';
import { ascii, base, buf, cs, dw, fullHeader, line, newClass, w } from './jww-make';

const utf8 = (s: string) => Array.from(new TextEncoder().encode(s));
const all = (doc: any) => [...(doc._paperLayouts?.length ? doc._paperLayouts.flatMap((p: any) => p.entitiesArr) : doc._entities)];

describe('レイヤ名・グループ名', () => {
  test('Jw_cad と同じ 16 進の番号に、レイヤ名とグループ名を付ける', async () => {
    const h = fullHeader({ layerNames: { [2 * 16 + 11]: utf8('壁') }, groupNames: { 2: utf8('平面') } });
    const doc: any = await JwwReader.parse(buf([...h, ...w(2), ...newClass('CDataSen'), ...line(0, 0, 1, 1, base({ group: 2, layer: 11 })), ...w(0x8001), ...line(0, 0, 2, 2, base({ group: 0, layer: 1 })), ...w(0), ...dw(0)]));
    expect(all(doc).map((e: any) => e._props.layerName).sort()).toEqual(['0-1', '2-B 壁 (平面)']);
    expect(doc._layers['2-B 壁 (平面)']).toBeDefined();
    expect(doc._jww.groups).toEqual([{ g: 0, name: '', scale: 1 }, { g: 2, name: '平面', scale: 1 }]);
  });
  test('非表示のレイヤも名前で引く', async () => {
    const h = fullHeader({ layerNames: { 1: ascii('hide') }, states: (g, l) => (g === 0 && l === 1 ? 0 : 2) });
    const doc: any = await JwwReader.parse(buf([...h, ...w(1), ...newClass('CDataSen'), ...line(0, 0, 1, 1, base({ layer: 1 })), ...w(0), ...dw(0)]));
    expect(doc._layers['0-1 hide'].visible).toBe(false);
  });
  test('名前の前後の空白 (全角も) は除く', async () => {
    // 【変更 0.11258】レイヤの名前の組み立ては部品 (jww.rs の layer_keys)。図面のレイヤの名前で確かめる
    const sjis = (t: string) => utf8(t);   // 全角の空白・日本語も UTF-8 で書き、UTF-8 と見分けさせる
    const doc: any = await JwwReader.parse(buf([...fullHeader({ groupNames: { 0: sjis('　敷地・建物 ') }, layerNames: { 17: sjis(' 西　面') } }), ...w(2), ...newClass('CDataSen'), ...line(0, 0, 1, 1, base({ group: 0, layer: 0 })), ...w(0x8001), ...line(0, 0, 2, 2, base({ group: 1, layer: 1 })), ...w(0), ...dw(0)]));
    expect(Object.keys(doc._layers)).toEqual(expect.arrayContaining(['0-0 (敷地・建物)', '1-1 西　面']));
  });
  test('UTF-8 のレイヤ名 (Wine の Jw_cad) も文字コードを見分ける証拠にする', async () => {
    const h = fullHeader({ layerNames: { 0: utf8('外形線'), 1: utf8('注記') } });
    const doc: any = await JwwReader.parse(buf([...h, ...w(1), ...newClass('CDataSen'), ...line(0, 0, 1, 1), ...w(0), ...dw(0)]));
    expect(doc.header().variable('$JWWTEXTENC')).toBe('UTF-8');
    expect(Object.keys(doc._layers)).toContain('0-0 外形線');
  });
});

describe('図形の無い図面 (版 700)', () => {
  test('見出しの終わりから図形の一覧 (件数 0)・部分図・同梱画像を読む (0.1032 までは開けなかった)', async () => {
    const doc: any = await JwwReader.parse(buf([...fullHeader(), ...w(0), ...w(0), ...dw(0)]));
    expect(all(doc)).toEqual([]);
    expect(doc._jww).toEqual({ paper: 'A3', groups: [], dashStretch: true, order: { first: 0, solidOrder: 0, textLast: false }, screenDash: expect.any(Object) });   // 【変更 0.14101】
  });
  test('図形が無く部分図だけある図面', async () => {
    const doc: any = await JwwReader.parse(buf([...fullHeader(), ...w(0), ...w(1), ...newClass('CDataList'), ...base(), ...dw(1), ...dw(0), ...dw(0), ...cs(ascii('B')), ...w(1), ...newClass('CDataSen'), ...line(0, 0, 1, 1), ...dw(0)]));
    expect(doc._blocks.B.entities().length).toBe(1);
  });
  test('見出しの途中で切れたものは今までどおり開けない', async () => {
    await expect(JwwReader.parse(buf(fullHeader().slice(0, 4000)))).rejects.toThrow();
  });
});

describe('用紙の大きさ', () => {
  test('A0〜A4 と 2A〜5A (横長)。ほかは用紙なし', async () => {
    // 【変更 0.11258】用紙の表は部品 (jww_image.rs の paper_size・paper_name)。図面の用紙の名前で確かめる
    const name = async (paper: number) => ((await JwwReader.parse(buf([...fullHeader({ paper }), ...w(1), ...newClass('CDataSen'), ...line(0, 0, 1, 1), ...w(0), ...dw(0)]))) as any)._jww.paper;
    expect(await name(3)).toBe('A3');
    expect(await name(0)).toBe('A0');
    expect(await name(8)).toBe('2A');
    expect(await name(11)).toBe('5A');
    for (const c of [5, 6, 7, 12, 13, 14, 99]) expect(await name(c)).toBe('');
  });
  test('2A の図面は 2A の用紙に並べる (0.1032 までは用紙なし)', async () => {
    const doc: any = await JwwReader.parse(buf([...fullHeader({ paper: 8 }), ...w(1), ...newClass('CDataSen'), ...line(-800, -500, 800, 500), ...w(0), ...dw(0)]));
    expect(doc._paperLayouts.length).toBe(1);
    expect([doc._paperLayouts[0].paperW, doc._paperLayouts[0].paperH]).toEqual([1682, 1189]);
    expect(doc._jww.paper).toBe('2A');
  });
});
