// Lotus 1-2-3 の .fm3 (.wk3 の書式)・.123 の指定の無い行の高さ・.wk4/.wt4 の列にまたがる寄せと図形。形式の決まりどおりに作ったバイト列で確かめる
import { describe, expect, test } from 'vitest';
import { readLotus } from '../../src/office-core/old/old-docs';

const w = (...v: number[]) => v.flatMap(x => [x & 255, (x >> 8) & 255]);
const u32 = (v: number) => [v & 255, (v >>> 8) & 255, (v >>> 16) & 255, (v >>> 24) & 255];
const rec = (t: number, body: number[]) => [...w(t, body.length), ...body];
const z = (s: string) => [...[...s].map(c => c.charCodeAt(0)), 0];
const bof = (ver: number) => rec(0, [...w(ver), ...new Array(24).fill(0)]);
const num = (r: number, c: number, v: number) => rec(0x27, [...w(r), 0, c, ...new Uint8Array(Float64Array.of(v).buffer)]);
const str = (r: number, c: number, s: string) => rec(0x16, [...w(r), 0, c, ...z(s)]);
const bytes = (...p: number[][]) => new Uint8Array(p.flat());
const open = async (b: Uint8Array, fm3?: Uint8Array) => {
  const { wb } = readLotus(b, fm3), sh = await wb.sheets[0]!.load();
  return { sh, at: (r: number, c: number) => wb.xfs[sh.rows.get(r)!.cells.get(c)!.s]! };
};

describe('.wk3 の書式 (.fm3)', () => {
  const book = bytes(bof(0x1000), num(0, 0, 1), num(1, 1, 2), rec(1, []));
  // 行 1: 列 A は書体 1・太字・下線・左右上下の線 (細・幅 2・二重・なし)、列 B〜C は線なし、残り
  const row = (r: number, h: number, ...items: number[][]) => rec(0xC5, [...w(r), h, 0, ...items.flat()]);
  const rest = [0, 0, 0, 0, 251];
  const fm = [bof(0x8007), rec(0xAE, [0, ...z('Base')]), rec(0xAE, [1, ...z('Big')]), rec(0xAF, w(10, 14, 0, 0, 0, 0, 0, 0)), rec(0xC3, [...w(0), ...new Array(32).fill(0)]),
    row(0, 22, [0x29, 0, 0, 0b00_11_10_01, 0], [0, 0, 0, 0, 1], [0, 0, 0, 0x40, 0], rest), row(500, 30, [0, 0, 0, 0, 255]), rec(1, [])];
  test('書体・大きさ・太字・下線・罫線・行の高さを付ける', async () => {
    const { sh, at } = await open(book, bytes(...fm));
    expect(at(1, 1).font).toMatchObject({ name: 'Big', sz: 14, b: true, u: 'single' });
    expect(at(1, 1).border!.l!.style).toBe('thin');
    expect(at(1, 1).border!.r!.style).toBe('medium');
    expect(at(1, 1).border!.t!.style).toBe('double');
    expect(at(1, 1).border!.b).toBeNull();
    expect(at(1, 4).border!.b!.style).toBe('thin');   // 値の無いセルの線
    expect(at(2, 2).font).toBeNull();   // 書式の無い行はそのまま
    expect(sh.rows.get(1)!.ht).toBe(22);
    expect(sh.rows.get(501)).toBeUndefined();   // 使っていない行は作らない
  });
  test('全部の行に書式があっても「一部しか表示していません」にしない', async () => {
    const all = (line: number) => [bof(0x8007), rec(0xAE, [0, ...z('Base')]), rec(0xAF, w(10, 0, 0, 0, 0, 0, 0, 0)), rec(0xC3, [...w(0), ...new Array(32).fill(0)]),
      ...Array.from({ length: 8192 }, (_, r) => row(r, 0, [0, 0, 0, line, 255])), rec(1, [])];
    for (const line of [0, 0b01]) {
      const { wb, cut } = readLotus(bytes(bof(0x1000), num(0, 0, 1), num(8191, 255, 2), rec(1, [])), bytes(...all(line)));
      expect(cut).toBe(false);
      const sh = await wb.sheets[0]!.load();
      expect(wb.xfs[sh.rows.get(8192)!.cells.get(256)!.s]!.font).toMatchObject({ name: 'Base' });
    }
  }, 60_000);
  test('.fm3 が無いか崩れていれば、書式なし', async () => {
    const whole = bytes(...fm);
    for (const side of [undefined, whole.subarray(0, whole.length - 9), bytes(bof(0x8006), ...fm.slice(1)), bytes(bof(0x8007), rec(0xC5, [0, 0, 22, 0, 1, 2, 3]))]) {
      const { sh, at } = await open(book, side);
      expect(at(1, 1).font).toBeNull();
      expect(sh.rows.get(1)!.ht).toBeNull();
    }
  });
});

test('.123 の罫線の番号 4 は点線、5 は破線', async () => {
  const sect = rec(0x0804, [3, 0, 3, 0, 1, 0x20, 1, 1, 0, 1]), n = (k: number) => rec(0x0800, w(k)), down = rec(0x0106, []), up = rec(0x0107, []);
  const item = rec(0x0801, [0, 4, 0, 5, 0, 0, 0, 0]);   // 上の線 4、左の線 5
  const { at } = await open(bytes(bof(0x1003), num(0, 0, 1), sect, down, n(1), down, n(1), down, n(1), item, up, up, up, rec(1, [])));
  expect(at(1, 1).border!.t!.style).toBe('dotted');
  expect(at(1, 1).border!.l!.style).toBe('dashed');
});

test('.123 の指定の無い行の高さ', async () => {
  const sect = rec(0x0804, [3, 0, 1, 0, 0, 1]), n = (k: number) => rec(0x0800, w(k));
  const item = rec(0x0801, [0, 0, 0, 0, 0, 0, ...u32(60 * 256), ...u32(15 * 256), ...new Array(16).fill(0)]);
  const { sh } = await open(bytes(bof(0x1003), num(0, 0, 1), sect, rec(0x0106, []), n(1), item, n(255), rec(0x0107, []), rec(1, [])));
  expect(sh.defRowHt).toBe(15);
});

// 列 B〜D に「またがる寄せ」の旗。見出しは ^ (中央)
const items = (across: number) => [1, 0, 0, 0, 0, 0, 0, across ? 8 : 0, 0, ...w(0), ...w(0), ...w(0)];
const wk4 = (...after: number[][]) => bytes(bof(0x1002), rec(0x1b, [0xE6, 0x0F, ...new Array(8).fill(0), ...w(0), ...items(1)]),
  str(0, 1, '^title'), rec(0x13, [0, 0, ...w(0), 0xFF, ...w(0), 0, 0xFF, ...w(1 << 6), 0x40 | 0x80, 2]), rec(1, []), ...after);

test('.wk4 の列にまたがる寄せ: 続く空のセルにも旗を付ける', async () => {
  const { at, sh } = await open(wk4());
  for (const c of [2, 3, 4]) expect(at(1, c).align).toMatchObject({ across: true });
  expect(at(1, 2).align!.h).toBe('center');
  expect(sh.rows.get(1)!.cells.get(3)!.v).toBeNull();
});

test('.wk4 の直線の両端の向きと矢印', async () => {
  const place = rec(0xCC, [...w(1), 0, ...w(0, 0), ...w(3), 2, ...w(50, 6), ...w(0, 0), 0]);
  const line = (flag: number, ...p: number[]) => { const b = new Array(55).fill(0); b[1] = 1; b[6] = 1; b.splice(43, 12, ...w(2, flag, ...p)); return rec(0xCA, b); };
  const { sh } = await open(wk4(bof(0x8007), rec(0xC9, [0]), line(2, 10, 90, 80, 5), place, line(1, 80, 5, 10, 5), place, line(0, 0, 0, 0, 0), place, rec(1, [])));
  const got = sh.drawings.map(d => d.diag!);
  expect(got[0]).toMatchObject({ ends: [0, 1, 1, 0], arrow: 2 });   // 左下から右上へ、終点に矢印
  expect(got[1]).toMatchObject({ ends: [1, 0, 0, 0], arrow: 1 });   // 右から左へ、始点に矢印
  expect(got[2]!.ends).toBeUndefined();
});

test('.wt4・.wk4 の図形: 四角・ボタン・直線。ほかの形は描かない', async () => {
  const place = (r1: number, c1: number, r2: number, c2: number) => rec(0xCC, [...w(r1), c1, ...w(0, 0), ...w(r2), c2, ...w(50, 6), ...w(0, 0), 0]);
  const shape = (kind: number, ink = 0, style = 1, face = 0, pattern = 0, size = 43) => { const b = new Array(size).fill(0); b[1] = kind; b[5] = ink; b[6] = style; b[8] = face; b[10] = pattern; return rec(0xCA, b); };
  const text = (...t: string[]) => rec(0xD1, [...t.flatMap(s => [...w(s.length + 1), ...z(s).slice(0, -1), 0]), 0]);
  const { sh } = await open(wk4(bof(0x8007), rec(0xC9, [0]), shape(6, 129, 1, 68, 1, 63), place(1, 0, 3, 2), shape(13, 0, 1, 0, 0, 53), text('Run', '{quit}'), place(4, 0, 5, 1),
    shape(1, 0, 1, 0, 0, 55), place(6, 0, 6, 3), shape(4, 0, 1, 0, 0, 59), place(7, 0, 8, 1), rec(1, [])));
  expect(sh.drawings.length).toBe(3);
  const [rect, button, line] = sh.drawings as [typeof sh.drawings[0], typeof sh.drawings[0], typeof sh.drawings[0]];
  expect(rect).toMatchObject({ from: { r: 1, c: 0 }, to: { r: 3, c: 2 }, behind: true, box: { fill: '#00FF00', border: '1px solid #FF0000' } });
  expect(button).toMatchObject({ text: 'Run', box: { center: true, oneLine: true } });
  expect(line!.diag).toBeTruthy();
});

test('.123 の直線: 倍率とずらす量を掛けた両端を、セルの中の位置にする。折れ線も同じように描く', async () => {
  const name = z('L1'), n = name.length;
  const head = new Array(70 + n).fill(0);
  head.splice(14, 2, ...w(n)); head.splice(16, n, ...name);
  head.splice(16 + n, 16, ...new Uint8Array(Float64Array.of(2, 1).buffer));
  head.splice(44 + n, 16, ...[2560, 5120, 256, 0].flatMap(u32));
  const ends = rec(0x010D, [2560, 5120, 5120, 2560].flatMap(u32));
  const { sh } = await open(bytes(bof(0x1003), num(0, 0, 1), rec(1, []), rec(0x0381, [0, 0, 0, 0, 0, 0]), rec(0x0388, head), ends, rec(0x0387, head), ends));
  expect(sh.drawings.length).toBe(2);
  // 両端は (11, 20) と (31, 10) pt。列は 60 pt、行は 15 pt
  expect(sh.drawings[0]).toMatchObject({ from: { c: 0, cOff: 11 * 12700, r: 0, rOff: 10 * 12700 }, to: { c: 0, cOff: 31 * 12700, r: 1, rOff: 5 * 12700 }, diag: { up: true } });
});

test('.wk4 の図形の面: 模様 2 は位置 9 の色、27 は 2 色の平均', async () => {
  const shape = (pattern: number) => { const b = new Array(63).fill(0); b[1] = 6; b[8] = 129; b[9] = 68; b[10] = pattern; return rec(0xCA, b); };
  const place = (r: number) => rec(0xCC, [...w(r), 0, ...w(0, 0), ...w(r + 1), 2, ...w(50, 6), ...w(0, 0), 0]);
  const { sh } = await open(wk4(bof(0x8007), rec(0xC9, [0]), shape(1), place(0), shape(2), place(2), shape(27), place(4), rec(1, [])));
  const f = sh.drawings.map(d => parseInt(d.box!.fill!.slice(1), 16));
  expect(f[0]).not.toBe(f[1]);
  expect(f[2]).toBe(((f[0]! & 0xFEFEFE) + (f[1]! & 0xFEFEFE)) >> 1);
});

test('.wk4 の文字の枠の中の改行 (01 0D 01 0A) を改行にする', async () => {
  const place = rec(0xCC, [...w(1), 0, ...w(0, 0), ...w(3), 2, ...w(50, 6), ...w(0, 0), 0]);
  const b = new Array(53).fill(0); b[1] = 14;
  const body = [...z('ab').slice(0, -1), 1, 13, 1, 10, ...z('cd').slice(0, -1), 1, 13, 1, 10, 1, 13, 1, 10];
  const { sh } = await open(wk4(bof(0x8007), rec(0xC9, [0]), rec(0xCA, b), rec(0xD1, [...w(body.length + 1), ...body, 0, 0]), place, rec(1, [])));
  expect(sh.drawings[0]!.text).toBe('ab\ncd');
});

test('.wk4 の折れ線 (形 2): 点を四角に合わせ、矢印の旗も読む', async () => {
  const place = rec(0xCC, [...w(1), 0, ...w(0, 0), ...w(3), 2, ...w(50, 6), ...w(0, 0), 0]);
  const b = new Array(47).fill(0); b[1] = 2; b[6] = 1; b.splice(43, 4, ...w(3, 3));
  const { sh } = await open(wk4(bof(0x8007), rec(0xC9, [0]), rec(0xCA, [...b, ...w(0, 0, 0, 100, 200, 100)]), place, rec(1, [])));
  expect(sh.drawings[0]!.diag).toMatchObject({ pts: [[0, 0], [0, 1], [1, 1]], arrow: 3 });
});

test('.wk4 の分かれた図形の流れを、入れ物の目次でつなぐ', async () => {
  const place = (r: number) => rec(0xCC, [...w(r), 0, ...w(0, 0), ...w(r + 1), 2, ...w(50, 6), ...w(0, 0), 0]);
  const box = () => { const b = new Array(43).fill(0); b[1] = 6; b[6] = 1; return rec(0xCA, b); };
  const main = wk4();
  const first = [...bof(0x8007), ...rec(0xC9, [0]), ...box(), ...place(1)], gap = new Array(37).fill(0xEE), second = [...box(), ...place(5), ...rec(1, [])];
  const at = main.length, at2 = at + first.length + gap.length;
  const toc = [1, ...u32(1), ...u32(2), ...u32(3), 6, ...u32(at), ...u32(first.length), 0x18, 5, ...u32(at2), ...u32(second.length)];
  const head = [0xA4, 0x43, 0x4D, 0xA5, 0x48, 0x64, 0x72, 0xD7, ...new Array(8).fill(0), ...u32(at2 + second.length), ...u32(toc.length)];
  const whole = new Uint8Array([...main, ...first, ...gap, ...second, ...toc, ...head]);
  expect((await open(whole)).sh.drawings.map(d => d.from!.r)).toEqual([1, 5]);
  // 目次の位置が壊れていれば、先頭から読める所まで
  whole[whole.length - 8] = 0xFF; whole[whole.length - 5] = 0xFF;
  expect((await open(whole)).sh.drawings.map(d => d.from!.r)).toEqual([1]);
});

test('.wk4 の地図の図 (形 17): 埋め込みの物の後ろの絵を、左上のセルと幅・高さで置く', async () => {
  const str = (t: string) => [...u32(t.length + 1), ...z(t)];
  // WMF: 頭 18 バイト、窓の大きさ、四角、終わり
  const wr = (fn: number, ...v: number[]) => [...u32(3 + v.length), ...w(fn, ...v)];
  const wmf = [...w(1, 9, 0x300, 0, 0, 0), ...u32(0), ...w(0), ...wr(0x20C, 100, 200), ...wr(0x41B, 90, 90, 10, 10), ...wr(0)];
  const obj = [...u32(0x501), ...u32(2), ...str('TvMap.Document'), ...u32(0), ...u32(0), ...u32(4), 1, 2, 3, 4, ...u32(0x501), ...u32(5), ...str('METAFILEPICT'), ...u32(0), ...u32(0), ...u32(wmf.length + 8), ...w(8, 0, 0, 0), ...wmf];
  const b = new Array(67).fill(0); b[1] = 17; b.splice(47, 7, ...w(200, 100), ...z('MAP').slice(0, 3));
  const place = rec(0xCC, [...w(2), 1, ...w(0, 0), ...w(0), 0, ...w(50, 6), ...w(0, 0), 0]);
  const file = new Uint8Array([...wk4(bof(0x8007), rec(0xC9, [0]), rec(0xCA, b), place, rec(1, [])), ...obj]);
  const d = (await open(file)).sh.drawings[0]!;
  expect(d).toMatchObject({ kind: 'oneCellAnchor', from: { r: 2, c: 1 }, ext: { cx: 200 * 12700, cy: 100 * 12700 }, pic: { kind: 'wmf' } });
});

test('.wk4 のグラフの形 (形 9): 名前の合うグラフを表の上の場所に置く', async () => {
  const name = (n: string) => { const b = new Array(45).fill(0); z(n).forEach((c, i) => b[i] = c); return rec(0xB7, b); };
  const def = new Array(178).fill(0); def[0] = 1; z('G1').forEach((c, i) => def[1 + i] = c); def[44] = 1;
  const range = rec(0x0A, [0, 0, 0x19, 1, 0x47, 0x39, ...new Array(12).fill(0), ...w(0), 0, 0, ...w(1), 0, 0]);
  const place = (r: number) => rec(0xCC, [...w(r), 0, ...w(0, 0), ...w(r + 4), 3, ...w(50, 6), ...w(0, 0), 0]);
  const shape = () => { const b = new Array(47).fill(0); b[1] = 9; return rec(0xCA, b); };
  const file = bytes(bof(0x1002), num(0, 0, 1), num(1, 0, 2), rec(0x11, def), range, rec(1, []), bof(0x8007), rec(0xC9, [0]), shape(), name('G1'), place(1), shape(), name('<BITMAP>'), place(8), rec(1, []));
  const d = (await open(file)).sh.drawings;
  expect(d.length).toBe(1);
  expect(d[0]).toMatchObject({ from: { r: 1 }, chart: { series: [{ values: [1, 2] }] } });
});
