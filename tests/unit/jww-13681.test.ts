// @vitest-environment happy-dom
// 【追加 0.13681】Shift-JIS の図面に混じる UTF-8 の文字列は UTF-8 で読み、終点まで広げない。入力はこの中で組み立てる
import { describe, expect, test } from 'vitest';
import { JwwReader } from '../../src/cad-engine/jww/reader';
import { ascii, buf, header, newClass, text, w } from './jww-make';

const all = (doc: any): any[] => doc._paperLayouts?.length ? doc._paperLayouts.flatMap((p: any) => p.entitiesArr) : doc._entities;
const utf8 = (s: string) => [...new TextEncoder().encode(s)];
// 全体を Shift-JIS と判定させるために、先に Shift-JIS の「橋台」を置く
const read = async (s: number[]) => {
  const rec = text(s);
  const doc = await JwwReader.parse(buf([...header(), ...w(2), ...newClass('CDataMoji'), ...text([0x8b, 0xb4, 0x91, 0xe4]), ...w(0x8001), ...rec, ...w(0)]));
  const [sj, t] = all(doc);
  return { sj, t };
};

describe('混じった UTF-8 の文字列', () => {
  test.each(['橋台', 'テスト図面', 'A-01 擁壁', '第1号ます'])('%s は UTF-8 で読み、終点までの長さを使わない', async s => {
    const { sj, t } = await read(utf8(s));
    expect(sj.plainText()).toBe('橋台');
    expect(t.plainText()).toBe(s);
    expect([sj.jwwEnd, t.jwwEnd]).toEqual([10, undefined]);
  });
  test('半角カナが偶然 UTF-8 の形になったものと、途中で切れた形は変えない', async () => {
    expect((await read([0xc2, 0xb1, ...ascii('0.5')])).t.plainText()).toBe('ﾂｱ0.5');
    expect((await read(utf8('橋台').slice(0, 5))).t.plainText()).not.toBe('橋');
  });
});
