// 【追加 0.12861】DOS 版 Jw_cad の JWC・JWK の読み方の直し (線種 0・10、ペン 90 以上、用紙 5〜7・12、見出しの 20・24 バイト目、
// 文字列の番地、7・8 欄の JWK)。入力はどれもこの中で組み立てる
import { describe, expect, test } from 'vitest';
import { JwcReader } from '../../src/cad-engine/jwc';
import { JwkReader } from '../../src/cad-engine/jwk';
import { CadLine, CadPoint, CadText, ParseWarn } from '../../src/cad-engine/model';
import { jwkF32, makeJwc, makeJwk } from './jwc-make';

const ents = (doc: any) => (doc._paperLayouts.length ? doc._paperLayouts[0].entitiesArr : doc.entities()) as any[];
const read = async (u8: Uint8Array) => { ParseWarn.reset(); return await JwcReader.parse(u8.slice().buffer) as any; };
const line = (style: number, color: number) => [0, 0, 10, 0, style, color, 0] as [number, number, number, number, number, number, number];
const put = (u8: Uint8Array, at: number, s: string) => { for (let i = 0; i < s.length; i++) u8[at + i] = s.charCodeAt(i); };

describe('JWC (0.12861)', () => {
  test('線種 10 は補助線、線種 0 は目盛の点線', async () => {
    const doc = await read(makeJwc({ lines: [line(10, 1), line(0, 1), line(1, 1)] }));
    const [a, b, c] = ents(doc);
    expect([a._props.penAttr, a._props.lineTypeName]).toEqual([9, 'JWW_AUX']);
    expect(b._props.lineTypeName).toBe('JWC_SCALE');
    expect(doc._lineTypes.JWC_SCALE).toEqual([0.5, -0.5]);
    expect(c._props.lineTypeName).toBe('');
  });
  test('目盛を使わない図面の線種の表は増やさない', async () => {
    const doc = await read(makeJwc({ lines: [line(1, 1)] }));
    expect(doc._lineTypes.JWC_SCALE).toBeUndefined();
  });
  test('ペン 0・7 以上は線色 9 (補助線色) で読む (0.13031、Windows 版と同じ)', async () => {
    const doc = await read(makeJwc({ lines: [line(1, 0), line(1, 90), line(1, 255), line(1, 7), line(1, 1)], points: [[5, 6, 0, 100]] }));
    const all = ents(doc);
    expect(all.filter(e => e instanceof CadLine).map(e => e._props.penNumber)).toEqual([9, 9, 9, 9, 1]);
    expect(all.filter(e => e instanceof CadPoint).length).toBe(1);
    expect(ParseWarn.snapshot().count).toBe(0);
  });
  test('用紙の番号 5・6・7 と 10 m', async () => {
    for (const [code, w, h] of [[5, 514, 364], [6, 364, 257], [7, 257, 182]] as const) {
      const doc = await read(makeJwc({ lines: [line(1, 1)], paper: code }));
      expect([doc._paperLayouts[0].paperW, doc._paperLayouts[0].paperH]).toEqual([w, h]);
    }
    const doc = await read(makeJwc({ lines: [line(1, 1)], paper: 12 }));
    expect(doc.entities()[0].startPt.y).toBeCloseTo(-3536.5, 6);
  });
  test('20 バイト目が . ならレイヤ名の区画が無い', async () => {
    const a = makeJwc({ lines: [line(1, 1)] });
    const b = a.slice(0, a.length - 2304);
    b[20] = 0x2E;
    expect(ents(await read(b)).length).toBe(1);
  });
  test('24 バイト目が .', async () => {
    const a = makeJwc({ lines: [line(1, 1)] });
    a[24] = 0x2E;
    expect(ents(await read(a)).length).toBe(1);
  });
  test('文字列の番地は段 × 16 + 位置', async () => {
    const t = (b: number) => ({ s: [50, 50] as [number, number], e: [80, 50] as [number, number], preset: 3, layer: 0, bytes: [b, b] });
    const u8 = makeJwc({ texts: [t(0x41), t(0x42)] });
    put(u8, 600, '3fff:0010,3fff:0016');   // 同じ番地を別の段で書く (記録の側は 4000:0000 と 4000:0003)
    expect(ents(await read(u8)).filter(e => e instanceof CadText).map(e => e.text())).toEqual(['AA', 'BB']);
  });
});

describe('JWK (0.12861)', () => {
  const l = (color: number) => [...jwkF32(0, 0, 1000, 0), 1, color, 0, 0, 2, 0];
  test('7 欄・8 欄は 1/1 の実寸で読み、そのことを控える', async () => {
    for (const csv of ['1,0,0,0,4,4,0.088', '1,0,0,0,4,4,0.088,0']) {
      const doc: any = await JwkReader.parse(makeJwk({ lines: [l(2)], csv }).buffer);
      expect(doc.header().variable('$JWKNOSCALE')).toBe('1');
      expect(doc.entities()[0].endPt.x).toBeCloseTo(1000, 6);
    }
    const doc: any = await JwkReader.parse(makeJwk({ lines: [l(2)] }).buffer);
    expect(doc.header().variable('$JWKNOSCALE')).toBeUndefined();
    await expect(JwkReader.parse(makeJwk({ csv: '1,0,0,0,4,4' }).buffer)).rejects.toThrow(/7 個に足りない/);
  });
  test('ペン 90 以上は描かない', async () => {
    const doc: any = await JwkReader.parse(makeJwk({ lines: [l(95), l(2)] }).buffer);
    expect(doc.entities().length).toBe(1);
  });
});
