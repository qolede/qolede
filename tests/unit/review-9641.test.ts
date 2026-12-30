// 【追加 0.9641】切れた JWW は状態の欄に「途中で切れている」を出す (ParseWarn.cut)。壊れた所で止まったときは今までどおり
import { describe, expect, test } from 'vitest';
import { JwwReader } from '../../src/cad-engine/jww/reader';
import { CadLine, ParseWarn } from '../../src/cad-engine/common/model';
import { buf, header, line, newClass, w } from './jww-make';

const lines = (n: number) => {
  const b = [...header(), ...w(n), ...newClass('CDataSen'), ...line(0, 0, 1, 1)];
  for (let i = 1; i < n; i++) b.push(...w(0x8001), ...line(i, i, i + 1, i + 1));
  return b;
};
const count = (doc: any) => [doc._entities, ...(doc._paperLayouts || []).map((l: any) => l.entities())].flat().filter((e: any) => e instanceof CadLine).length;

describe('切れた JWW', () => {
  test('終わりの手前で切れた: 読めた線を出し、切れたと知らせる', async () => {
    const b = lines(10);
    ParseWarn.reset();
    const doc: any = await JwwReader.parse(buf(b.slice(0, b.length - 20)));
    expect(count(doc)).toBe(9);
    expect(ParseWarn.truncated).toBe(true);
    expect(ParseWarn.samples.join()).toContain('途中で切れている');
  });
  test('切れていない JWW は知らせない', async () => {
    ParseWarn.reset();
    const doc: any = await JwwReader.parse(buf([...lines(10), ...w(0)]));
    expect(count(doc)).toBe(10);
    expect(ParseWarn.truncated).toBe(false);
  });
  test('知らないクラスの番号 (壊れた所) で止まったときは切れたとは言わない', async () => {
    const b = [...header(), ...w(3), ...newClass('CDataSen'), ...line(0, 0, 1, 1), ...w(0x8009), ...line(1, 1, 2, 2), ...w(0)];
    ParseWarn.reset();
    await JwwReader.parse(buf(b));
    expect(ParseWarn.truncated).toBe(false);
  });
});
