// 【追加 0.4501】版 7 の部品の表にある名前付きの部分図 (「基本図」など) の中身は、図面の本体の絵の元 (写し) なので描かない。
//   0.4500 までは本体と部分図の中身を両方描き、平面図・一般図（Ｈ１９）では用紙の左下と外に同じ図が、全パターン一覧図では中央に写しが出ていた
// 【変更 0.10941】印を付けるのは rust/kernels の dcz_layout。本体の行の並びを渡して dczLayout で確かめる
import { expect, test } from 'vitest';
import { dczLayout } from '../../src/cad-engine/dcz/reader';

const ROW = 32;
/** 部品の表の行 (縮尺の文字「1:1」) が 10 行目、名前 11 行目、区分の表 12〜14 行目 (区分 2 つ、レイヤ 3・5)、中身 15〜24 行目。
 *  記録は 2 行目 (本体)・15 行目 (部分図の中身)・18 行目 (部分図の中の消した図形)・21 行目 (部品の中身 (印 0x20) で部品の範囲の外)・30 行目 (部分図の後ろ) */
const make = (named = true, sections = 3, insert = false) => {
  const data = new Uint8Array(40 * ROW), dv = new DataView(data.buffer);
  const set = (r: number, o: number, v: number) => dv.setUint32(r * ROW + o, v >>> 0, true);
  const rec = (r: number, t: number, n: number, b2: number, b3: number, x = 0) => { data.set([t, 0, b2, b3], r * ROW); set(r, 4, n); dv.setFloat64(r * ROW + 16, x, true); };
  data.set([0x31, 0x3a, 0x31], 10 * ROW + 8);   // 縮尺の文字
  set(11, 4, named ? 1 : 0); set(11, 8, 0x8a8a);   // 名前の行 (u32 0、u32 1、名前)
  set(12, 4, sections); set(12, 8, 10);   // 区分の表の頭 (u32 0、区分 + 1、中身の行の合計)
  set(13, 4, 0); set(13, 8, 6); set(13, 12, 3);
  if (sections >= 3) { set(14, 4, 6); set(14, 8, 4); set(14, 12, 5); }
  rec(2, 0x81, 3, 0, 0xc0);
  rec(15, 0x81, 3, 0, 0xc0);
  rec(18, 0x8a, 3, 0, 0x80);
  rec(21, 0x81, 3, 0x20, 0xc0, -5);
  rec(30, 0x81, 3, 0, 0xc0);
  if (insert) rec(34, 0x10, 3, 0, 0xc0);
  return data;
};

test('版 7 の部分図の中身に印を付け、部品の中身にも入れる', () => {
  const { recs, layout } = dczLayout(make(), '7');
  expect(layout.subViews).toBe(1);
  expect(recs.map(r => r.r)).toEqual([2, 15, 18, 21, 30]);
  expect(recs.map(r => !!r.sub)).toEqual([false, true, true, false, false]);
  expect(layout.defs[0].ents).toEqual([{ t: 0x81, rows: 15, n: 3 }]);   // 消した図形は入れない
});

test('版 12 以降の部分図 (中身が図面そのもの) は今までどおり描く', () => {
  for (const v of ['9', '12', '16', '21']) {
    const { recs, layout } = dczLayout(make(), v);
    expect(layout.subViews).toBe(0);
    expect(recs.some(r => r.sub)).toBe(false);
  }
});

test('図面に見える配置 (0x10) があれば印を付けない (工法図の「展開図」)', () => {
  const { recs, layout } = dczLayout(make(true, 3, true), '7');
  expect(recs.some(r => r.t === 0x10)).toBe(true);
  expect(layout.subViews).toBe(0);
  expect(recs.some(r => r.sub)).toBe(false);
});

test('名前の無い部品・区分が 1 つの部品には印を付けない (部品の中身の印 0x20 のもの = 002 の COIL1 は 1 つ目の試験)', () => {
  for (const [named, sections] of [[false, 3], [true, 2]] as const) {
    expect(dczLayout(make(named, sections), '7').layout.subViews).toBe(0);
  }
  const noName = make();
  new DataView(noName.buffer).setUint32(11 * ROW + 8, 0, true);   // 名前の行の名前が空
  expect(dczLayout(noName, '7').layout.subViews).toBe(0);
});

// 【追加 0.10941】角度の付いた表の行 (「測1:3000 -60.5」) がある図面は、部品の中身の印 (0x20) が 1 つも無くても表のすぐ後を頭にして、
//   配置される部品の中身を決める (0.6732)
test('角度の付いた表の行があり印の無い図面でも、配置される部品の中身を表のすぐ後から取る', () => {
  const data = new Uint8Array(34 * ROW), dv = new DataView(data.buffer);
  const set = (r: number, o: number, v: number) => dv.setUint32(r * ROW + o, v >>> 0, true);
  const rec = (r: number, t: number, n: number) => { data.set([t, 0, 0, 0xc0], r * ROW); set(r, 4, n); };
  const label = (r: number, s: string) => data.set(Array.from(s, c => c.charCodeAt(0)), r * ROW + 8);
  rec(0, 0x81, 2);
  rec(2, 0x10, 7); set(4, 4, 2);   // 部品 2 (角度の行を数えて 2 番目 = 部品の表の 1 つ目) を置く
  set(9, 4, 0); set(9, 8, 3); label(15, '1:3000 -60.5');   // 角度の付いた表の行 (中身 3 行)
  set(16, 4, 3); set(16, 8, 6); label(22, '1:1');   // 部品 (中身 6 行)
  set(26, 4, 1);   // 部品の中身の名前の行 (表のすぐ後 23 行目 + 3)
  rec(27, 0x81, 2);
  rec(29, 0x20, 3);   // まとまりへの参照は部品を置いた所に描く印 (viaInsert)
  const { recs, layout } = dczLayout(data, '12');
  expect(layout.byNo).toEqual([-1, 0]);
  expect(layout.defs[0].ents).toEqual([{ t: 0x81, rows: 27, n: 2 }, { t: 0x20, rows: 29, n: 3, viaInsert: true }]);
  expect(recs.find(r => r.r === 29)!.viaInsert).toBe(true);
  expect(recs.find(r => r.r === 27)!.part).toBe(true);
  // 印の付いた記録が部品の表のとおりの塊より後ろにしか無いときは、印の無い記録を中身にしない
  const more = new Uint8Array(36 * ROW);
  more.set(data);
  more.set([0x81, 0, 0x20, 0xc0], 33 * ROW); new DataView(more.buffer).setUint32(33 * ROW + 4, 2, true);
  const m2 = dczLayout(more, '12');
  expect(m2.layout.defs[0].ents).toEqual([]);
  expect(m2.recs.find(r => r.r === 27)!.part).toBe(false);
});

test('部品の表が本体の最後の行なら、ブラウザーと同じく RangeError', () => {
  const data = new Uint8Array(12 * ROW);
  data.set([0x81, 0, 0, 0xc0], 0); new DataView(data.buffer).setUint32(4, 3, true);
  data.set([0x31, 0x3a, 0x31], 11 * ROW + 8);
  expect(() => dczLayout(data, '7')).toThrow(new RangeError('Offset is outside the bounds of the DataView'));
  expect(dczLayout(data, '12').layout.subViews).toBe(0);
});

// 【追加 0.10941】印の無い部品の中身を、部品の表のとおりの塊 (名前の行・区分の表・中身) から取る (0.1737・0.6212)。
//   区分が 2 つの表でも、表の行数が塊とちょうど合えば中身にする。0x98 (書体の字形らしいもの) は入れない
test('印の無い部品の中身を、部品の表の行数とちょうど合う塊から取る', () => {
  const data = new Uint8Array(29 * ROW), dv = new DataView(data.buffer);
  const set = (r: number, o: number, v: number) => dv.setUint32(r * ROW + o, v >>> 0, true);
  const rec = (r: number, t: number, n: number) => { data.set([t, 0, 0, 0xc0], r * ROW); set(r, 4, n); };
  rec(0, 0x81, 2);
  set(2, 4, 0); set(2, 8, 13); data.set([0x31, 0x3a, 0x31], 8 * ROW + 8);   // 部品の表 (塊 13 行 = 名前の行 7・区分の表 3・中身 3)、縮尺「1:1」
  set(16, 4, 3); set(16, 8, 3);   // 区分の表 (区分 2 つ) は塊の頭から 7 行目
  set(17, 4, 0); set(17, 8, 2); set(18, 4, 2); set(18, 8, 1);
  rec(19, 0x81, 2);
  rec(21, 0x98, 1);
  rec(22, 0x10, 7); set(24, 4, 1);   // 部品 1 を置く
  const { recs, layout } = dczLayout(data, '12');
  expect(layout.defs[0].ents).toEqual([{ t: 0x81, rows: 19, n: 2 }]);
  expect(recs.filter(r => r.part).map(r => r.r)).toEqual([19]);
});
