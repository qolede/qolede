// 【追加 0.1234】jww-tools (MIT) から: 均等割付の「・」、裏返した部分図の文字の向き、面積の無いソリッドを線で
import { JwwReader as JwwRef } from './ref/jww-9851-ts'
import { describe, expect, test } from 'vitest';
import { CadLine, CadSolid, CadText } from '../../src/cad-engine/common/model';
import { JwwReader } from '../../src/cad-engine/jww/reader';
import { ascii, base, buf, cs, d, dw, header, newClass, text, w } from './jww-make';

const allEntities = (doc: any): any[] => doc._paperLayouts?.length ? doc._paperLayouts.flatMap((p: any) => p.entitiesArr) : doc._entities;
const one = async (cls: string, body: number[]) => allEntities(await JwwReader.parse(buf([...header(), ...w(1), ...newClass(cls), ...body, ...w(0)])));
const nakaguro = [0x81, 0x45];

describe('均等割付', () => {
  test('末尾の「・」を除き、始点から終点までに割り付ける (フィット)', async () => {
    const [t] = await one('CDataMoji', text([...ascii('AB'), ...nakaguro, ...nakaguro], { x: 0, y: 0, ex: 40, ey: 0, sx: 5, sy: 5 }));
    expect(t).toBeInstanceOf(CadText);
    expect(t.txt).toBe('AB');
    expect(t.ha).toBe(5);
    expect(t.alignPt.x).toBe(40);
  });
  test('「・」だけ・空白と「・」・途中の「・」・始点と終点が同じは今までどおり', async () => {
    expect((JwwRef as any).evenSpread('・・')).toBeNull();
    expect((JwwRef as any).evenSpread('　 ・')).toBeNull();
    expect((JwwRef as any).evenSpread('A・B')).toBeNull();
    expect((JwwRef as any).evenSpread('A・B・')).toBe('A・B');
    const [t] = await one('CDataMoji', text([...ascii('AB'), ...nakaguro], { x: 3, y: 0, ex: 3, ey: 0 }));
    expect(t.txt).toBe('AB・');
    expect(t.ha || 0).toBe(0);
  });
});

describe('面積の無いソリッド', () => {
  const solid = (pts: number[]) => [...base({ color: 2 }), ...pts.flatMap(v => d(v))];
  test('角が 2 点に重なれば線 (色・レイヤはそのまま)', async () => {
    const [e] = await one('CDataSolid', solid([0, 0, 10, 0, 10, 0, 0, 0]));
    expect(e).toBeInstanceOf(CadLine);
    expect([e.start().x, e.end().x].sort()).toEqual([0, 10]);
    expect(e.properties().penNumber).toBe(2);
  });
  test('面積のあるソリッドは今までどおり', async () => {
    const [e] = await one('CDataSolid', solid([0, 0, 10, 0, 10, 10, 0, 10]));
    expect(e).toBeInstanceOf(CadSolid);
  });
});

describe('裏返した部分図の文字', () => {
  const drawing = (sx: number, sy: number) => buf([...header(), ...w(1), ...newClass('CDataBlock'), ...base(), ...d(100), ...d(50), ...d(sx), ...d(sy), ...d(0), ...dw(5),
    ...w(1), ...newClass('CDataList'), ...base(), ...dw(5), ...dw(0), ...dw(0), ...cs(ascii('B')), ...w(1), ...newClass('CDataMoji'), ...text(ascii('AB'), { x: 10, y: 0, ex: 15, ey: 0 })]);
  const textOf = async (sx: number, sy: number) => allEntities(await JwwReader.parse(drawing(sx, sy))).find((e: any) => e instanceof CadText);
  // 【変更 0.12901】Jw_cad の画面で確かめた形: 鏡像にした文字の枠の位置に、読める向きで描く
  test('左右に裏返しても読める向き、上下に裏返すと基準線の下側 (字は裏返さない)', async () => {
    const lr = await textOf(-1, 1);
    expect(lr.pos.x).toBeCloseTo(85);
    expect(Math.abs(lr.rot % 360)).toBeLessThan(1e-9);
    expect(lr.mirror || 0).toBe(0);
    const ud = await textOf(1, -1);
    expect(Math.abs(ud.rot % 360)).toBeLessThan(1e-9);
    expect([ud.pos.x, ud.pos.y]).toEqual([expect.closeTo(110), expect.closeTo(47.5)]);
  });
  test('裏返さない置き方は今までどおり (回転だけ足す)', async () => {
    const t = await textOf(1, 1);
    expect(t.pos.x).toBeCloseTo(110);
    expect(t.rot).toBe(0);
  });
});
