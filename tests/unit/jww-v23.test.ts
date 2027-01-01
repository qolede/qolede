// JWW の版ごとの欄の有無 (線描画の最大幅は版 212 以上、版 252 の点の欄、65 より古い図面)。入力はこの中で組み立てる
import { describe, expect, test } from 'vitest';
import { JwwReader } from '../../src/cad-engine/jww/reader';
import { CadLine, CadPoint, CadText } from '../../src/cad-engine/common/model';
import { ascii, buf, cs, d, dw, newClass, w } from './jww-make';

/** 版 211 以下の見出し (版 212 以上の欄と線描画の最大幅は無い) の後に、図形の一覧を置く */
function old(version: number, items: number[][]) {
  const b: number[] = [...ascii('JwwData.'), ...dw(version), ...(version >= 65 ? [0] : []), ...dw(3), ...dw(0)];
  for (let g = 0; g < 16; g++) {
    b.push(...dw(2), ...dw(0), ...d(1));
    for (let l = 0; l < 16; l++) b.push(...dw(2));
  }
  if (version >= 60) b.push(...d(0), ...d(0));
  if (version >= 62) { b.push(...dw(0)); for (let i = 0; i < 5; i++) b.push(...d(0)); }
  if (version >= 64) for (let i = 0; i < 272; i++) b.push(...cs([]));
  b.push(...w(items.length), ...items.flat(), ...w(0));
  return buf(b);
}
const base = (v: number, style = 1) => [...(v >= 20 ? dw(0) : []), style, ...w(1), ...w(0), ...w(0), ...(v >= 20 ? w(0) : [])];
const line = (v: number) => [...newClass('CDataSen', v), ...base(v), ...d(0), ...d(0), ...d(10), ...d(20)];
const read = async (b: ArrayBuffer) => {
  const doc: any = await JwwReader.parse(b, 'a.jww');
  return (doc._paperLayouts?.[0]?.entitiesArr || doc._entities) as any[];
};

describe('JWW の版ごとの欄', () => {
  test.each([19, 64, 100, 211])('版 %i の線を読む', async v => {
    const e = (await read(old(v, [line(v)]))).filter(x => x instanceof CadLine);
    expect(e.length).toBe(1);
    expect([e[0].endPt.x, e[0].endPt.y]).toEqual([10, 20]);
  });
  test('版 19 の文字は、字の高さだけ下を基準線にする', async () => {
    const text = [...newClass('CDataMoji', 19), ...base(19), ...d(0), ...d(30), ...d(10), ...d(30), ...d(3), ...d(4), ...d(0), ...cs(ascii('A'))];
    const t = (await read(old(19, [text]))).filter(x => x instanceof CadText);
    expect(t.length).toBe(1);
    const p = t[0].pos;
    expect(p.y).toBeCloseTo(26);
  });
  test('版 21 の寸法は共通の先頭だけで、続く図形を読める', async () => {
    const dim = [...newClass('CDataSunpou', 21), ...base(21)];
    const e = await read(old(21, [dim, line(21)]));
    expect(e.filter(x => x instanceof CadLine).length).toBe(1);
  });
  test('版 252 の点は線種に関係なく追加の欄がある', async () => {
    // 版 252 は版 212 以上なので、プロテクトの欄と寸法の設定と線描画の最大幅がある
    const b: number[] = [...ascii('JwwData.'), ...dw(252), 0, ...dw(3), ...dw(0)];
    for (let g = 0; g < 16; g++) {
      b.push(...dw(2), ...dw(0), ...d(1), ...dw(0));
      for (let l = 0; l < 16; l++) b.push(...dw(2), ...dw(0));
    }
    for (let i = 0; i < 20; i++) b.push(...dw(0));
    b.push(...dw(0), ...d(0), ...d(0), ...d(1), ...dw(0), ...dw(0));
    for (let i = 0; i < 5; i++) b.push(...d(0));
    for (let i = 0; i < 272; i++) b.push(...cs([]));
    const pt = [...newClass('CDataTen', 252), ...base(252), ...d(5), ...d(6), ...dw(0), ...dw(0), ...d(0), ...d(1)];
    b.push(...w(2), ...pt, ...line(252), ...w(0));
    const e = await read(buf(b));
    expect(e.filter(x => x instanceof CadPoint).length).toBe(1);
    expect(e.filter(x => x instanceof CadLine).length).toBe(1);
  });
});
