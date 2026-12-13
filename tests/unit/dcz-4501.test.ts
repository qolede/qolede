// 【追加 0.4501】版 7 の部品の表にある名前付きの部分図 (「基本図」など) の中身は、図面の本体の絵の元 (写し) なので描かない。
//   0.4500 までは本体と部分図の中身を両方描き、平面図・一般図（Ｈ１９）では用紙の左下と外に同じ図が、全パターン一覧図では中央に写しが出ていた
import { expect, test } from 'vitest';
import { dczMarkSubViews } from '../../src/cad-engine/dcz';
import { Point2D } from '../../src/cad-engine/model';

const ROW = 32;
/** 行の並びから dczMarkSubViews に渡す読み手を作る */
const rowsOf = (n: number) => {
  const data = new Uint8Array(n * ROW), dv = new DataView(data.buffer);
  return {
    data,
    set: (r: number, o: number, v: number) => dv.setUint32(r * ROW + o, v >>> 0, true),
    rows: { U32: (r: number, o: number) => dv.getUint32(r * ROW + o, true), B: (r: number, o: number) => data[r * ROW + o] } as any,
  };
};
const P0 = new Point2D(0, 0);
/** 部品の表の行 (縮尺の文字) が 10 行目、名前 11 行目、区分の表 12〜14 行目 (区分 2 つ、レイヤ 3・5)、中身 15〜24 行目 */
const make = (named = true, sections = 3) => {
  const { set, rows } = rowsOf(40);
  set(11, 4, named ? 1 : 0); set(11, 8, 0x8a8a);   // 名前の行 (u32 0、u32 1、名前)
  set(12, 4, sections); set(12, 8, 10);   // 区分の表の頭 (u32 0、区分 + 1、中身の行の合計)
  set(13, 4, 0); set(13, 8, 6); set(13, 12, 3);
  if (sections >= 3) { set(14, 4, 6); set(14, 8, 4); set(14, 12, 5); }
  const defs = [{ base: P0, min: P0, max: P0, ents: [] as { t: number; rows: number; n: number }[], flagged: false, row: 10 }];
  const recs = [
    { t: 0x81, r: 5, n: 3, part: false, hidden: false },   // 本体
    { t: 0x81, r: 15, n: 3, part: false, hidden: false },   // 部分図の中身
    { t: 0x8a, r: 18, n: 3, part: false, hidden: true },   // 部分図の中の消した図形
    { t: 0x81, r: 21, n: 3, part: true, hidden: false },   // 部品の中身 (印 0x20) はそのまま
    { t: 0x81, r: 30, n: 3, part: false, hidden: false },   // 部分図の後ろ
  ];
  return { rows, defs, recs };
};

test('版 7 の部分図の中身に印を付け、部品の中身にも入れる', () => {
  const { rows, defs, recs } = make();
  expect(dczMarkSubViews(rows, recs, defs as any, '7')).toBe(1);
  expect(recs.map(r => !!r.sub)).toEqual([false, true, true, false, false]);
  expect(defs[0].ents).toEqual([{ t: 0x81, rows: 15, n: 3 }]);   // 消した図形は入れない
});

test('版 12 以降の部分図 (中身が図面そのもの) は今までどおり描く', () => {
  for (const v of ['9', '12', '16', '21']) {
    const { rows, defs, recs } = make();
    expect(dczMarkSubViews(rows, recs, defs as any, v)).toBe(0);
    expect(recs.some(r => r.sub)).toBe(false);
  }
});

test('図面に見える配置 (0x10) があれば印を付けない (工法図の「展開図」)', () => {
  const { rows, defs, recs } = make();
  recs.push({ t: 0x10, r: 2, n: 7, part: false, hidden: false });
  expect(dczMarkSubViews(rows, recs, defs as any, '7')).toBe(0);
  expect(recs.some(r => r.sub)).toBe(false);
});

test('名前の無い部品・区分が 1 つの部品には印を付けない (部品の中身の印 0x20 のもの = 002 の COIL1 は 1 つ目の試験)', () => {
  for (const [named, sections] of [[false, 3], [true, 2]] as const) {
    const { rows, defs, recs } = make(named, sections);
    expect(dczMarkSubViews(rows, recs, defs as any, '7')).toBe(0);
  }
});
