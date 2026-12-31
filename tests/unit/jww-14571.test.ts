// JWS は版の番号を絞らずにその版の規則で読む。JWC の文字種が 1〜10 でない文字は描かない。入力はこの中で組み立てる
import { describe, expect, test } from 'vitest';
import { JwwReader } from '../../src/cad-engine/jww/reader';
import { JwcReader } from '../../src/cad-engine/jww/jwc';
import { CadLine, CadText } from '../../src/cad-engine/common/model';
import { ascii, buf, d, dw, newClass, w } from './jww-make';
import { makeJwc } from './jwc-make';

const jws = (ver: number, body: number[]) => {
  const b: number[] = [...ascii('JwsData.')];
  for (let i = 0; i < 192; i++) b.push(0x2E);
  b.push(...dw(ver), ...d(0), ...d(0));
  for (let g = 0; g < 16; g++) b.push(...d(1));
  while (b.length < 452) b.push(0);
  return buf([...b, ...body]);
};
const entities = (doc: any) => doc._paperLayouts?.[0]?.entitiesArr || doc._entities;

describe('JWS の版の番号', () => {
  test.each([500, 800])('版 %i も本体を読む', async ver => {
    // 版 3.51 以降は線幅の欄がある
    const base = [...dw(0), 1, ...w(1), ...(ver >= 351 ? w(0) : []), ...w(0), ...w(0), ...w(0)];
    const doc: any = await JwwReader.parse(jws(ver, [...w(1), ...newClass('CDataSen', ver), ...base, ...d(0), ...d(0), ...d(10), ...d(20), ...w(0)]), 'a.jws');
    const lines = doc.entities().filter((e: any) => e instanceof CadLine);
    expect(lines.length).toBe(1);
    expect([lines[0].endPt.x, lines[0].endPt.y]).toEqual([10, 20]);
  });
  test('200 より前の値は断る', async () => {
    await expect(JwwReader.parse(jws(199, [...w(0)]), 'a.jws')).rejects.toThrow(/版/);
  });
});

describe('JWC の文字種', () => {
  test.each([0, 11, 200])('文字種 %i の文字だけを描かない', async preset => {
    const u8 = makeJwc({ texts: [{ s: [100, 100], e: [110, 100], preset, layer: 0, bytes: [0x41] }, { s: [100, 120], e: [110, 120], preset: 1, layer: 0, bytes: [0x42] }] });
    const doc: any = await JwcReader.parse(u8.buffer.slice(u8.byteOffset, u8.byteOffset + u8.byteLength) as ArrayBuffer);
    const texts = entities(doc).filter((e: any) => e instanceof CadText) as CadText[];
    expect(texts.map(t => (t as any).txt)).toEqual(['B']);
  });
});
