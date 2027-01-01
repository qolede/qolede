// 版 65 の JWW (線描画の最大幅の欄が無く、グループの表にプロテクトの欄が無い)。入力はこの中で組み立てる
import { describe, expect, test } from 'vitest';
import { JwwReader } from '../../src/cad-engine/jww/reader';
import { CadLine } from '../../src/cad-engine/common/model';
import { ascii, buf, cs, d, dw, newClass, w } from './jww-make';

function old(version: number) {
  const b: number[] = [...ascii('JwwData.'), ...dw(version), 0, ...dw(3), ...dw(0)];
  for (let g = 0; g < 16; g++) {
    b.push(...dw(2), ...dw(0), ...d(100));
    for (let l = 0; l < 16; l++) b.push(...dw(2));
  }
  b.push(...d(0), ...d(0), ...dw(0));          // 印刷の原点、目盛の指定
  for (let i = 0; i < 5; i++) b.push(...d(0));
  for (let i = 0; i < 272; i++) b.push(...cs(i === 0 ? ascii('A') : []));
  const base = [...dw(0), 1, ...w(1), ...w(0), ...w(0), ...w(0)];   // 版 3.51 より前は線幅の欄が無い
  b.push(...w(1), ...newClass('CDataSen', version), ...base, ...d(0), ...d(0), ...d(10), ...d(20), ...w(0));
  return buf(b);
}

describe('版 65 の JWW', () => {
  test('図形・縮尺・レイヤ名を読む', async () => {
    const doc: any = await JwwReader.parse(old(65), 'a.jww');
    const lines = (doc._paperLayouts?.[0]?.entitiesArr || doc._entities).filter((e: any) => e instanceof CadLine);
    expect(lines.length).toBe(1);
    expect([lines[0].endPt.x, lines[0].endPt.y]).toEqual([10, 20]);
    expect(doc._jww.groups[0].scale).toBe(100);
    expect(lines[0]._props.layerName).toContain('A');
  });
  test('版 65 より前は断る', async () => {
    await expect(JwwReader.parse(old(64), 'a.jww')).rejects.toThrow(/版/);
  });
});
