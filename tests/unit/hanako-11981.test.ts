// @vitest-environment happy-dom
// 【追加 0.11981】花子の図面 (.jhd) の読み取りの試験。見本は使わず、docs/formats/hanako-jhd.md の決まりどおりに作ったバイト列で確かめる
import { describe, expect, test } from 'vitest';
import { FormatId } from '../../src/app/delivery/format-id';
import { FileTypeConfig, Icons } from '../../src/app/delivery/file-kinds';
import { foreignFormatMessage } from '../../src/common/foreign-formats';
import { hanakoBitmap, readHanako, textEl } from '../../src/office-core/old/jhd';

const b16 = (...v: number[]) => v.flatMap(x => [(x >> 8) & 255, x & 255]);
const b32 = (...v: number[]) => v.flatMap(x => [(x >>> 24) & 255, (x >>> 16) & 255, (x >>> 8) & 255, x & 255]);
const l32 = (v: number) => [v & 255, (v >>> 8) & 255, (v >>> 16) & 255, (v >>> 24) & 255];
const O = -16384;
interface Item { type: number; bytes: number[]; }

/** 図形の記録: [画層][0][種類 LE][長さ][印] と中身 */
const rec = (type: number, layer: number, flag: number, body: number[]): Item => ({ type, bytes: [layer, 0, type, 0x60, ...b16(8 + body.length, flag), ...body] });
/** 線 (2 点)。色は 00 B G R */
const line = (layer: number, x1: number, y1: number, x2: number, y2: number, o: { flag?: number; width?: number; tail?: number[] } = {}) =>
  rec(1, layer, o.flag ?? 0, [...b16(o.width ?? 16), 0, 0x11, 0x22, 0x33, 0, 0, ...b32(x1, y1, x2, y2), ...(o.tail ?? [])]);
/** 円弧: 中心・半径・始まり・終わり・傾き (1/64 度) */
const arc = (cx: number, cy: number, r: number, from: number, to: number) =>
  rec(4, 1, 0, [...b16(8), 0, 0, 0, 0, 0, 0, ...b32(cx, cy), ...b16(r, r, from * 64, to * 64, 0)]);
/** 貼り付けた物: 長さの語が 0 で、次の語が長さ */
const pasted = (n: number, x: number, y: number, x1: number, y1: number): Item => {
  const b = new Array(92).fill(0);
  [1, 0, 13, 0x60, 0, 0, ...b16(92)].forEach((v, i) => { b[i] = v; });
  b32(x, y, x1, y1).forEach((v, i) => { b[14 + i] = v; });
  b16(n).forEach((v, i) => { b[86 + i] = v; });
  return { type: 13, bytes: b };
};
interface Row { x: number; y: number; w: number; h: number; to: number; low?: number; }
/** 書体の表の 1 つ: [番号][LOGFONT (太さ・文字の組 0x80・名前)]… の 170 バイト (0.12171) */
const face = (no: number, name: string) => { const b = [...b16(no), ...new Array(16).fill(0), 0, 0, 1, 0x90, 0, 0, 0, 0x80, 0, 0, 0, 0, ...[...name].flatMap(c => b16(c.charCodeAt(0)))]; return [...b, ...new Array(170 - b.length).fill(0)]; };
/** 文字の記録。looks は [字数, 大きさ, R, G, B, 下線, 字送り]。faces は書体の続き [字数, 番号]、fonts は書体の表 [番号, 名前]。spare は使わない行を 1 つ付ける */
function text(units: number[], rows: Row[], looks: (number | Record<number, number>)[][], o: { layer?: number; kind?: number; turn?: number; spare?: boolean; fonts?: [number, string][]; faces?: [number, number][]; main?: number } = {}): Item {
  const n = units.length - 2, b: number[] = new Array(0x62).fill(0);
  const put = (at: number, v: number[]) => v.forEach((x, i) => { b[at + i] = x; });
  put(0, [o.layer ?? 1, 0, 0x16, 0x60]);
  put(8, b32(O, O, O + 1000, O + 200));
  put(0x22, [...b16(n), o.kind ?? 0x61, 1, ...b16(o.turn ?? 0)]);
  put(0x28, b16(o.main ?? 0));
  put(0x34, b16(148));
  for (const r of rows) b.push(...b32(1000), ...b16(r.y, 0, r.x, 0, r.low ?? r.h, r.h, 0), ...b32(r.w), ...b16(r.to));
  b.push(...new Array(o.spare === false ? 22 : 46).fill(0));
  for (const [c, size, r, g, bl, under = 0, gap = 0, set = {}] of looks as [number, number, number, number, number, number?, number?, Record<number, number>?][]) {
    const look = [...b16(c), under, 0, 0, 0, 0, 0, size & 255, size >> 8, ...b16(gap), 0, 0, 0, bl, g, r, 0, 0, 0, 0];
    for (const [at, v] of Object.entries(set)) look[+at] = v;
    b.push(...look);
  }
  for (const [c, f] of o.faces ?? [[n + 2, 0]]) b.push(...b16(c, f), 0, 0);
  while (b.length < 0xC4) b.push(0);
  b.push(...units.flatMap(u => b16(u)));
  for (const [no, name] of o.fonts ?? [[0, 'テスト明朝']]) b.push(...face(no as number, name as string));
  put(4, b32(b.length));
  return { type: 22, bytes: b };
}
const chars = (s: string) => [13, ...[...s].map(c => c.charCodeAt(0)), 13, 13];

/** 図面。pages は頁ごと、backs は背景の頁 */
function drawing(pages: Item[][], o: { backs?: Item[][]; masks?: [number, number][]; pane?: [number, number]; defs?: Item[] } = {}) {
  const index: number[] = new Array(0x296).fill(0), vec: number[] = [], txt: number[] = [], items: number[] = [];
  const all: Item[][] = [...Array.from({ length: 8 }, (_, i) => o.backs?.[i] ?? []), ...pages];
  // 部品の定義は先頭に置く (索引の +0x0C が数、+0x0E が定義の終わり)
  for (const it of o.defs ?? []) { items.push(...b32(vec.length), it.type, 0, ...b32(0, 0, 0, 0)); vec.push(...it.bytes); }
  [...b16(o.defs?.length ?? 0), ...b32(vec.length)].forEach((v, i) => { index[0x0C + i] = v; });
  all.forEach((list, k) => {
    for (const it of list) {
      const to = it.type === 22 ? txt : vec;
      items.push(...b32(to.length), it.type, 0, ...b32(0, 0, 0, 0));
      for (const v of it.bytes) to.push(v);
    }
    [...b16(list.length), ...b32(vec.length)].forEach((v, i) => { index[0x12 + 6 * k + i] = v; });
  });
  const style = new Array(0x110).fill(0);
  style[0x76] = 1;
  l32(21000).forEach((v, i) => { style[0x7C + i] = v; });
  l32(29700).forEach((v, i) => { style[0x80 + i] = v; });
  b32(500, 600, 1000, 700).forEach((v, i) => { style[0x100 + i] = v; });
  const page = [0, 0, 0, 0, ...Array.from({ length: 107 }, (_, k) => { const [v, m] = o.masks?.[k] ?? [0xFFFF, 0xFF]; return [...b16(1, v, v, m), ...new Array(12).fill(0)]; }).flat()];
  const pane = o.pane && [...new Array(0x1C).fill(0), ...b16(1, o.pane[0], 1, 1, 0xFFFF, 1, o.pane[1])];
  const u8 = (a: number[]) => new Uint8Array(a);
  return [u8([...index, ...items]), u8(vec), u8(txt), u8(style), u8(page), pane ? u8(pane) : null] as const;
}
/** まとめた図形: +6 中の数、+52 から中の記録の位置 */
const group = (items: Item[]): Item => {
  const b = [1, 0, 0x0B, 0x60, 0, 0, ...b16(items.length), ...new Array(44).fill(0)], at: number[] = [];
  let to = b.length + 2 * items.length;
  for (const it of items) { at.push(to); to += it.bytes.length; }
  b.push(...b16(...at), ...items.flatMap(it => it.bytes));
  b16(b.length).forEach((v, k) => { b[4 + k] = v; });
  return { type: 11, bytes: b };
};
const read = (...a: Parameters<typeof drawing>) => readHanako(...drawing(...a));
const svgOf = (r: ReturnType<typeof readHanako>, page = 0) => r.pages[page].filter(p => typeof p === 'string').join('');
const textsOf = (r: ReturnType<typeof readHanako>, page = 0) => r.pages[page].flatMap(p => typeof p !== 'string' && 't' in p ? p.l.map(l => l[4].map(q => q[0]).join('')) : []);
const T = (s: string, o: Parameters<typeof text>[3] = {}) => text(chars(s), [{ x: 0, y: 0, w: 148 * s.length, h: 148, to: s.length + 2 }], [[s.length + 3, 148, 0, 0, 0]], o);

describe('花子の図面', () => {
  test('用紙 (横置き・余白) と図形', () => {
    const r = read([[line(1, O, O, O + 400, O), arc(0, 0, 100, 0, 90), arc(0, 0, 50, 0, 0)]]);
    expect([r.w, r.h, r.x, r.y]).toEqual([297, 210, O - 400, O - 200]);
    const s = svgOf(r);
    expect(s).toContain('d="M-16384 -16384L-15984 -16384"');
    expect(s).toContain('stroke="#332211" stroke-width="16"');
    expect(s).toMatch(/M100(\.0)? 0(\.0)?A100 100 0 0 1 70\.7 70\.7A100 100 0 0 1 0(\.0)? 100(\.0)?"/);   // 0〜90 度は画面で時計回り
    expect(s).toMatch(/Z"/);   // 始まりと終わりが同じなら全周
    expect(r.cut).toBe(false);
  });
  test('線種: 番号の破線、ビットの並び、線なし', () => {
    const s = (o: Parameters<typeof line>[5]) => svgOf(read([[line(1, 0, 0, 100, 0, o)]]));
    expect(s({})).not.toContain('dasharray');
    expect(s({ flag: 0x100 })).toContain('stroke-dasharray');
    expect(s({ flag: 0x8000, tail: b16(8, 0xF000, 0) })).toContain('stroke-dasharray');
    expect(s({ flag: 0x8000, tail: b16(16, 0, 0) })).toBe('');
  });
  test('曲線: 印 0x00・0x02 の区間も曲線で引く。終わりの線の並びは印として読まない', () => {
    // 3 点の曲線。向きはどの区間も 0 でない
    const curve = (marks: number[], flag = 0, tail: number[] = []) => svgOf(read([[rec(9, 1, flag, [...b16(16), 0, 0, 0, 0, ...b32(3, 0, 0, 100, 0, 200, 0), ...b32(10, 10, -10, 10, 10, 10, -10, 10), ...marks, ...tail])]]));
    expect(curve([0x02, 0x00]).match(/C/g)).toHaveLength(2);
    expect(curve([0x02, 0x00])).not.toMatch(/M100 0C/);
    expect(curve([0x30, 0x30]).match(/C/g)).toHaveLength(2);
    // 線の並び (8 ビット) のある記録で、印が無いときは全部曲線
    expect(curve([], 0x8000, b16(8, 0xF000, 0)).match(/C/g)).toHaveLength(2);
  });
  test('塗る形の輪郭は、印が 0x00・0x02 でも向きがあれば曲線', () => {
    const e = rec(9, 1, 0, [...b16(16), 0, 0, 0, 0, ...b32(3, 0, 0, 100, 0, 200, 0), ...b32(10, 10, -10, 10, 10, 10, -10, 10), 0x02, 0x00]).bytes;
    const s = svgOf(read([[{ type: 10, bytes: [1, 0, 0x0A, 0x60, ...b16(46 + e.length, 0), 0, 0, 0, 0, ...l32(0), 8, 0, 0, 0, ...b32(-100, -100, 300, 100), 0, 0, 0, 255, 0, 255, 255, 255, ...b16(46), ...e] }]]));
    expect(s).toMatch(/d="M0 0C10 10 90 10 100 0C110 10 190 10 200 0[^"]*"/);
  });
  test('線種 5・6・8 は破線、7・9 は実線', () => {
    const dash = (kind: number) => /dasharray="([^"]*)"/.exec(svgOf(read([[line(1, 0, 0, 100, 0, { flag: kind << 8, width: 32 })]])))?.[1];
    expect([5, 6, 8].map(dash)).toEqual(['365.4 40.6 40.6 40.6', '284.2 40.6 40.6 40.6 40.6 40.6', '81.2 81.2']);
    expect([7, 9].map(dash)).toEqual([undefined, undefined]);
  });
  test('線種 1〜4 は 1 升 40.6 の並び', () => {
    const dash = (kind: number) => /dasharray="([^"]*)"/.exec(svgOf(read([[line(1, 0, 0, 100, 0, { flag: kind << 8, width: 32 })]])))?.[1];
    expect(dash(1)).toBe('40.6 40.6');
    expect(dash(2)).toBe('81.2 81.2');
    expect(dash(3)?.split(' ')).toHaveLength(4);
    expect(dash(4)?.split(' ')).toHaveLength(6);
  });
  test('行の位置は 1 行めの +4 との差 (縦組みも同じ)', () => {
    const rows = [{ x: 0, y: -80, w: 296, h: 148, to: 3 }, { x: 0, y: 120, w: 296, h: 148, to: 6 }];
    const ys = (kind: number) => { const t = read([[text(chars('ABCD'), rows, [[7, 148, 0, 0, 0]], { kind })]]).pages[0][0]; return typeof t !== 'string' && 't' in t && t.l.map(l => l[1]); };
    expect(ys(0x61)).toEqual([0, 200]);
    expect(ys(0x60)).toEqual([0, 200]);
  });
  test('字の見た目の +6 が 0x10 の字は、横を 1.25 倍にする', () => {
    const t = text(chars('見出'), [{ x: 0, y: 0, w: 400, h: 148, to: 4 }], [[5, 148, 0, 0, 0]]);
    const at = t.bytes.findIndex((v, i) => v === 0 && t.bytes[i + 1] === 5 && t.bytes[i + 8] === 148);
    t.bytes[at + 6] = 0x10;
    const r = read([[t]]), b = r.pages[0][0];
    expect(typeof b !== 'string' && 't' in b && b.l[0][4][0].slice(4)).toEqual([{ sx: 1.25 }]);
    const el = textEl(b as Parameters<typeof textEl>[0], r.fonts).querySelector('text')!;
    // 字の始まりから終わりまで 400。横に 1.25 倍するので、中の長さは 320
    expect(el.getAttribute('transform')).toContain('scale(1.25 1)');
    expect(el.getAttribute('textLength')).toBe('320.0');
  });
  test('縦組みは +6 が字の高さ、+7 が字の幅。幅が縮む字は列の左にそろえる', () => {
    const box = (v: number) => textEl({ t: 1, x: 100, y: 200, w: 100, h: 600, r: 0, v, l: [[0, 0, 0, 100, [['甲乙', 100, 0, 0, { sx: 0.5, sy: 0.8 }]]]] }, ['仮明朝']).querySelector('text')!;
    // 列は 100〜200。幅 80 の字の真ん中は 140、字の送りは 50 (中の長さは 100)
    expect(box(1).getAttribute('transform')).toBe('translate(140.0 200.0) scale(0.8 0.5)');
    expect(box(1).getAttribute('y')).toBe('0.0 100.0');
    expect(box(0).getAttribute('transform')).toBe('translate(100.0 286.0) scale(0.5 0.8)');
  });
  test('行の中の字は下の端にそろえ、縦組みは先頭と終わりを行の始まりと終わりに合わせる', () => {
    const box = (v: number, w: number) => textEl({ t: 1, x: 100, y: 200, w: 400, h: 600, r: 0, v, l: [[0, 50, w, 200, [['大', 200, 0, 0], ['小', 100, 0, 0], ['大', 200, 0, 0]]]] }, ['仮明朝']).querySelector('text')!;
    // 行の上端 250、高さ 200。並びの線は 450 − 字の大きさ × 0.14
    const t = box(0, 500);
    expect(t.getAttribute('y')).toBe('422.0');
    expect([...t.querySelectorAll('tspan')].map(s => s.getAttribute('dy'))).toEqual([null, '14.0', '-14.0']);
    // 字の大きさの和 500 を長さ 600 に空ける: 間は 50 ずつ。先頭は枠の上 200 から、終わりの字の下端は 800
    expect(box(1, 600).getAttribute('y')).toBe('200.0 450.0 600.0');
    expect(box(1, 0).getAttribute('y')).toBe('200.0 400.0 500.0');
  });
  test('文字: 行・大きさ・色・書体・制御・回転・縦組み', () => {
    const units = [13, 0x41, 0x1E, 6, 0x302, 0, 6, 0x1E, 0x42, 0x1C, 4, 4, 0x1C, 0x65E5, 0x1D, 1, 0x1D, 0x672C, 13, 13];
    const n = units.length - 2;
    const r = read([[text(units, [{ x: 10, y: 0, w: 300, h: 148, to: 9 }, { x: 20, y: 160, w: 280, h: 100, to: n + 1 }], [[9, 148, 0, 0, 0], [n + 2 - 9, 100, 255, 0, 1]], { turn: 90 })]]);
    const t = r.pages[0][0] as Exclude<(typeof r.pages)[0][0], string>;
    expect(t).toMatchObject({ t: 1, x: O, y: O, w: 1000, h: 200, r: 90, v: 0 });
    expect('l' in t && t.l).toEqual([[10, 0, 290, 148, [['AB', 148, 0, 0]]], [20, 160, 260, 100, [['日本', 100, '#ff0001', 0]]]]);
    expect(r.fonts).toEqual(['テスト明朝']);
    expect(read([[T('縦', { kind: 0x60 })]]).pages[0][0]).toMatchObject({ v: 1 });
  });
  test('後ろの 000D が 1 つの枠は、n 字を出す', () => {
    // +0x22 は 3。位置 0 と 4 が 000D で、位置 1〜3 が字。見た目の字数の合計は n + 2
    const item = text([13, ...chars('甲乙丙').slice(1, 4), 13], [{ x: 0, y: 0, w: 444, h: 148, to: 5 }], [[5, 148, 0, 0, 0, 7]]);
    const t = read([[item]]).pages[0][0] as Exclude<(ReturnType<typeof read>)['pages'][0][0], string>;
    expect('l' in t && t.l[0][4]).toEqual([['甲乙丙', 148, 0, 0, { u: 7 }]]);
  });
  test('+14 が +12 の 2 倍の行は、字の中心を +12 の位置にそろえる', () => {
    const line = (low: number, kind = 0x61) => {
      const r = read([[text(chars('甲'), [{ x: 0, y: 0, w: 0, h: 200, low, to: 3 }], [[4, 100, 0, 0, 0]], { kind })]]);
      const t = r.pages[0][0] as Parameters<typeof textEl>[0];
      return [t.l[0]![3], t.l[0]![5], textEl(t, ['仮明朝']).querySelector('text')!.getAttribute('y')];
    };
    // 中心は行の上端 + 100。字の大きさ 100 なので下端は +150、並びの線は 14 上
    expect(line(100)).toEqual([100, 1, (O + 136).toFixed(1)]);
    expect(line(200)).toEqual([200, undefined, (O + 186).toFixed(1)]);
    expect(line(120)).toEqual([200, undefined, (O + 186).toFixed(1)]);
    expect(line(100, 0x60)[1]).toBeUndefined();   // 縦組みは変えない
  });
  test('位置 0 が 000D でない枠は、n と n + 1 の 000D で探す', () => {
    // +0x22 は 4。位置 0 は関係のない値、位置 1〜3 が字、位置 4 と 5 が 000D
    const item = text([0x5A, ...chars('甲乙丙').slice(1, 4), 13, 13], [{ x: 0, y: 0, w: 444, h: 148, to: 5 }], [[6, 148, 0, 0, 0]]);
    const t = read([[item]]).pages[0][0] as Exclude<(ReturnType<typeof read>)['pages'][0][0], string>;
    expect('l' in t && t.l[0][4]).toEqual([['甲乙丙', 148, 0, 0]]);
  });
  test('行の表の無い短い枠 (+0x48 に字)。まとめた図形の中も。空白だけ・+0x24 が違う枠は出さない', () => {
    const short = (s: string, kind = 2, fonts: [number, string][] = []): Item => {
      const b: number[] = new Array(0x48).fill(0);
      [1, 0, 0x16, 0x60].forEach((v, i) => { b[i] = v; });
      b32(O, O, O + 600, O + 100).forEach((v, i) => { b[8 + i] = v; });
      [...b16(s.length + 1), kind].forEach((v, i) => { b[0x22 + i] = v; });
      b16(90).forEach((v, i) => { b[0x37 + i] = v; });
      b.push(...chars(s).flatMap(u => b16(u)));
      [0, 0x33, 0x66, 0x99].forEach((v, i) => { if (s === '色') b[0x3e + i] = v; });
      for (const [no, name] of fonts) b.push(...face(no, name));
      b[0x29] = 3;
      b32(b.length).forEach((v, i) => { b[4 + i] = v; });
      return { type: 22, bytes: b };
    };
    const t = read([[short('甲乙')]]).pages[0][0] as Exclude<(ReturnType<typeof read>)['pages'][0][0], string>;
    expect(t).toMatchObject({ t: 1, x: O, y: O, w: 600, h: 100, v: 0, l: [[0, 0, 600, 100, [['甲乙', 90, 0, 0]]]] });
    expect(textsOf(read([[group([{ ...short('丙'), type: 11 }])]]))).toEqual(['丙']);
    expect(read([[short('色')]]).pages[0][0]).toMatchObject({ l: [[0, 0, 600, 100, [['色', 90, '#996633', 0]]]] });
    expect(textsOf(read([[short('  '), short('甲', 0x61)]]))).toEqual([]);
    // 000D が 0・n − 1・n の枠 (+0x22 が 1 つ大きい)
    const odd = short('パッキン');
    odd.bytes[0x23]!++;
    odd.bytes.splice(odd.bytes.length, 0, 0, 0);
    b32(odd.bytes.length).forEach((v, i) => { odd.bytes[4 + i] = v; });
    expect(textsOf(read([[odd]]))).toEqual(['パッキン']);
    // 書体: 字の後ろの表の 2 つのうち、番号が +0x28 の物
    const f = read([[short('甲', 2, [[1, '仮ゴシック'], [3, '仮明朝']])]]), fb = f.pages[0][0];
    expect(typeof fb !== 'string' && 't' in fb && f.fonts[fb.l[0]![4][0]![3]]).toBe('仮明朝');
    // 半角の字は +0x2C の番号の書体。太さ 700 は太字
    const two = short('甲AB乙', 2, [[1, '仮Gothic720'], [3, '仮ゴシック']]);
    two.bytes[0x2d] = 1;
    two.bytes.splice(two.bytes.length - 340 + 18, 4, ...b32(700));
    const g = read([[two]]), gb = g.pages[0][0];
    expect(typeof gb !== 'string' && 't' in gb && gb.l[0]![4].map(r => [r[0], g.fonts[r[3]], r[4] ?? null])).toEqual([
      ['甲', '仮ゴシック', null], ['AB', '仮Gothic720', { b: 1 }], ['乙', '仮ゴシック', null]]);
  });
  test('行の +18 は終わりの位置。0 は長さが分からない', () => {
    const r = read([[text(chars('甲乙丙'), [{ x: 50, y: 0, w: 0, h: 148, to: 3 }, { x: 50, y: 160, w: 650, h: 148, to: 5 }], [[5, 148, 0, 0, 0]])]]);
    const t = r.pages[0][0] as Exclude<(typeof r.pages)[0][0], string>;
    expect('l' in t && t.l.map(l => [l[0], l[2]])).toEqual([[50, 0], [50, 600]]);
  });
  test('書体の番号 -3 の半角の英数字は +0x2C の書体。太さ 700 の書体は太字', () => {
    const run = (no: number) => {
      const item = text(chars('甲12ｱ'), [{ x: 0, y: 0, w: 600, h: 148, to: 6 }], [[7, 148, 0, 0, 0]], { fonts: [[0, '仮明朝'], [1, '仮Gothic720']], faces: [[7, no]], main: 0 });
      item.bytes[0x2d] = 1;
      item.bytes.splice(item.bytes.length - 170 + 18, 4, ...b32(700));
      const r = read([[item]]), t = r.pages[0][0];
      return typeof t !== 'string' && 't' in t && t.l[0]![4].map(x => [x[0], r.fonts[x[3]], x[4] ?? null]);
    };
    expect(run(-3)).toEqual([['甲', '仮明朝', null], ['12', '仮Gothic720', { b: 1 }], ['ｱ', '仮明朝', null]]);
    expect(run(-2)).toEqual([['甲12ｱ', '仮明朝', null]]);
    expect(run(1)).toEqual([['甲12ｱ', '仮Gothic720', { b: 1 }]]);
  });
  test('0.12171 途中で変わる書体・下線。字送りは色にしない', () => {
    const units = chars('甲乙丙丁戊');
    const r = read([[text(units, [{ x: 0, y: 0, w: 740, h: 148, to: 7 }], [[3, 148, 0, 0, 0, 7, -205], [5, 148, 255, 0, 0]],
      { fonts: [[0, '仮明朝'], [2, '仮ゴシック'], [1, 'Times New Roman']], faces: [[2, 0], [2, 2], [1, -3], [3, 1]], main: 2 })]]);
    const t = r.pages[0][0] as Exclude<(typeof r.pages)[0][0], string>;
    const at = (name: string) => r.fonts.indexOf(name);
    expect('l' in t && t.l[0][4]).toEqual([['甲', 148, 0, at('仮明朝'), { u: 7 }], ['乙', 148, 0, at('仮ゴシック'), { u: 7 }], ['丙丁', 148, '#ff0000', at('仮ゴシック')], ['戊', 148, '#ff0000', at('Times New Roman')]]);
    // 書体の続きの合計が合わない記録は、枠の和文の書体。番号が表に無ければ、表の 1 つめ
    const one = (o: Parameters<typeof T>[1]) => { const q = read([[T('甲', o)]]), b = q.pages[0][0]; return typeof b !== 'string' && 't' in b && q.fonts[b.l[0][4][0][3]]; };
    expect(one({ faces: [[1, 1]], main: 1, fonts: [[0, '仮明朝'], [1, '仮ゴシック']] })).toBe('仮ゴシック');
    expect(one({ faces: [[4, 9]], fonts: [[3, '仮明朝']] })).toBe('仮明朝');
  });
  test('字の飾り: 下線は +2、囲み線は +3 の下の 4 ビット。太字・斜体・反転・回転・中抜き・倍率', () => {
    const run = (set: Record<number, number>) => {
      const r = read([[text(chars('AB'), [{ x: 0, y: 0, w: 100, h: 50, to: 4 }], [[5, 50, 0, 0, 0, 0, 0, set]])]]);
      return (r.pages[0].find(p => typeof p !== 'string' && 't' in p) as Parameters<typeof textEl>[0]);
    };
    const deco = (set: Record<number, number>) => run(set).l[0]![4][0]![4];
    expect(deco({})).toBeUndefined();
    expect(deco({ 2: 1, 19: 255 })).toEqual({ u: 1, uc: '#0000ff' });
    expect(deco({ 3: 2 })).toEqual({ bx: 2 });
    expect(deco({ 3: 0x90 })).toEqual({ i: 5 });
    expect(deco({ 3: 0x70 })).toBeUndefined();
    expect(deco({ 3: 0xE0 })).toEqual({ i: 30 });
    expect(deco({ 4: 0x11, 5: 0x80 | 18 })).toEqual({ rv: 1, r: 90, st: 1, ms: 1 });
    expect(deco({ 6: 0x80 | 0x10, 7: 0x20 | 0x01 })).toEqual({ b: 1, o: 2, sx: 1.25, sy: 0.5 });
    expect(deco({ 6: 0x0B, 7: 0xE0 })).toEqual({ b: 2 });
    const html = (set: Record<number, number>) => textEl(run(set), ['仮明朝']).outerHTML;
    expect(html({ 2: 1 })).toContain('<path');
    expect(html({ 3: 1 })).toContain('<rect');
    expect(html({ 5: 0x80 })).toContain('fill="#ffffff"');
    expect(html({ 7: 0x20 })).toContain('font-weight="bold"');
    expect(html({ 6: 0x20 })).toContain('paint-order="stroke"');
    // 横 1.25 倍の字は、和 62.5 が行の長さ 100 より短いので、間を空ける
    expect(html({ 6: 0x10 })).toContain('scale(1.25 1)');
    expect(html({ 5: 18 }).match(/rotate\(90/g)).toHaveLength(2);
  });
  test('0.12171 縦組みの下線は下線の付いた字の右、横組みは下に線を引く', () => {
    const box = (v: number) => textEl({ t: 1, x: 100, y: 200, w: 400, h: 600, r: 0, v, l: [[10, 50, 300, 100, [['甲', 100, 0, 0], ['乙丙', 100, '#ff0000', 0, { u: 7, uc: '#ff0000' }]]]] }, ['仮明朝']);
    // 列は右から 50〜150。字は 210 から 100 ずつで、下線は 2 字めから 3 字めの終わりまで
    expect(box(1).querySelector('path')!.getAttribute('d')).toBe('M456.0 310.0V510.0M468.0 310.0V510.0');
    expect(box(1).querySelector('path')!.getAttribute('stroke')).toBe('#ff0000');
    expect(box(0).querySelector('path')!.getAttribute('d')).toBe('M210.0 347.0H410.0M210.0 359.0H410.0');
  });
  test('塗りの模様: 1 は塗らない、8 × 8 の点の模様、知らない番号は 1 色めの点', () => {
    const area = (pat: number, mark = 8) => { const e = arc(0, 0, 100, 0, 0).bytes; return svgOf(read([[{ type: 10, bytes: [1, 0, 0x0A, 0x60, ...b16(46 + e.length, 0), 0, 0, 0, 0, ...l32(pat), mark, 0, 0, 0, ...b32(-100, -100, 100, 100), 0, 0, 0, 255, 0, 255, 255, 255, ...b16(46), ...e] }]])); };
    expect(area(0)).toContain('fill="#ff0000"');
    expect(area(1)).toContain('fill="none"');
    expect(area(1)).not.toContain('<pattern');
    expect(area(10)).toContain('d="M1 0h1v1h-1zM3 0h1v1h-1z');
    expect(area(11)).toContain('d="M0 1h8v1h-8zM0 3h8v1h-8z');
    // 2〜89 は +16 の下の 1 ビットが 0 なら地を 2 色めで塗り、1 なら透ける
    for (const n of [7, 9, 10]) {
      expect(area(n)).toContain('<rect width="8" height="8" fill="#ffffff"/>');
      expect(area(n, 9)).not.toContain('<rect');
    }
    expect(area(512)).not.toContain('<rect');
    expect(area(96)).toContain('fill="#000000"');
    for (const n of [57, 70, 512]) expect(area(n)).toContain('fill="#ff0000"');
    // 指定の無い色の変わる塗りは、上から下へ
    expect(area(256)).toContain('x2="0" y2="1"');
  });
  test('輪郭が 2 つ以上ある塗りは、1 つの path にして塗る (穴がふさがらない)', () => {
    const one = arc(0, 0, 100, 0, 0).bytes, two = arc(0, 0, 40, 0, 0).bytes;
    const s = svgOf(read([[{ type: 10, bytes: [1, 0, 0x0A, 0x60, ...b16(48 + one.length + two.length, 0), 0, 0, 0, 0, ...l32(0), 8, 0, 0, 0, ...b32(-100, -100, 100, 100), 0, 0, 0, 255, 0, 255, 255, 255, ...b16(48, 48 + one.length), ...one, ...two] }]]));
    const filled = [...s.matchAll(/<path d="([^"]*)" fill="#ff0000" fill-rule="evenodd"\/>/g)];
    expect(filled).toHaveLength(1);
    expect(filled[0]![1]!.match(/M/g)).toHaveLength(2);
    expect(s.match(/fill="none" stroke="#000000"/g)).toHaveLength(2);
  });
  test('色の変わる塗り: 直線・楕円・四角と、途中の色', () => {
    const area = (shape: number, mid: number[] = []) => {
      const e = arc(0, 0, 100, 0, 0).bytes, len = mid.length ? 34 + mid.length : 32;
      const spec = [...b16(mid.length ? 2 : 1, len), ...b32(100, 100, 150, 180, 0, 0), 0, 0, 0, 0, ...(mid.length ? [...b16(2 + mid.length / 6), ...mid] : [])];
      return svgOf(read([[{ type: 10, bytes: [1, 0, 0x0A, 0x60, ...b16(46 + e.length + len, 0), 0, 0, 0, 0, ...l32(256), 8, 0, shape, 0, ...b32(-100, -100, 100, 100), 0, 0, 0, 255, 0, 255, 255, 255, ...b16(46), ...e, ...spec] }]]));
    };
    expect(area(0x22)).toContain('x1="0" y1="0" x2="50" y2="80"');
    expect(area(0x28)).toContain('gradientTransform="translate(0 0) scale(50 80)"');
    expect(area(0x24).match(/<linearGradient /g)).toHaveLength(4);
    expect(area(0x22, [...b16(40), 0, 0, 128, 0])).toContain('offset="0.4" stop-color="#008000"');
  });
  test('色の変わる塗りの中ほどは平均を明るさまで持ち上げた色、0x2a は頂点が P1 の正方形。模様 512 は記録の中の絵', () => {
    const area = (pat: number, shape: number, c1: number[], c2: number[], tail: number[]) => {
      const e = arc(0, 0, 100, 0, 0).bytes;
      return svgOf(read([[{ type: 10, bytes: [1, 0, 0x0A, 0x60, ...b16(46 + e.length + tail.length, 0), 0, 0, 0, 0, ...l32(pat), 8, 0, shape, 0, ...b32(-100, -100, 100, 100), ...c1, ...c2, ...b16(46), ...e, ...tail] }]]));
    };
    const spec = [...b16(1, 32), ...b32(100, 100, 150, 100, 0, 0), 0, 0, 0, 0];
    // 中ほどの色 (色は 00 青 緑 赤)。赤と青・橙と赤紫の値は花子の画面で確かめた物。ほかは同じ式の値
    const mid = (a: number[], b: number[]) => /<stop offset="0.5" stop-color="(#[0-9a-f]{6})"/.exec(area(256, 0x22, a, b, spec))?.[1];
    const red = [0, 0, 0, 255], blue = [0, 255, 0, 0], white = [0, 255, 255, 255];
    expect(mid(red, blue)).toBe('#ff00ff');
    // 途中の色がある塗りは、隣り合う色の間ごとに中ほどの色を置く (赤・緑 50%・青)
    const three = [...b16(2, 40), ...b32(100, 100, 150, 100, 0, 0), 0, 0, 0, 0, ...b16(3), ...b16(50), 0, 0, 255, 0];
    const s3 = area(256, 0x22, red, blue, three);
    expect(s3).toContain('<stop offset="0.25" stop-color="#ffff00"/>');
    expect(s3).toContain('<stop offset="0.75" stop-color="#00ffff"/>');
    expect(mid([0, 0, 153, 255], [0, 204, 0, 255])).toBe('#ff4c66');   // 橙 (255,153,0) と赤紫 (255,0,204)
    expect(mid(red, [0, 0, 255, 0])).toBe('#ffff00');
    expect(mid(white, blue)).toBe('#7f7fff');   // 直線で混ぜた色と同じ
    expect(mid([0, 0, 0, 0], [0, 0, 0, 0])).toBe('#000000');
    // 中心 (100, 100)、頂点 (150, 100): 辺の中ほどは (125, 125) など
    expect(area(256, 0x2a, [0, 0, 0, 255], [0, 255, 255, 255], spec)).toContain('x1="100" y1="100" x2="125" y2="125"');
    const bits = [0x80, 0x40, 0x20, 0x10, 0x08, 0x04, 0x02, 0x01];
    const user = [...b16(1, 0, 0), 8, 8, ...bits, 16, 16, ...new Array(32).fill(0)];
    const s = area(512, 0, [0, 0, 0, 255], [0, 255, 255, 255], user);
    expect(s).toContain('<rect width="8" height="8" fill="#ffffff"/><path d="M0 0h1v1h-1zM1 1h1v1h-1z');
  });
  test('字の見た目の表は、使わない行があっても無くても見つかる', () => {
    for (const spare of [true, false]) {
      const r = read([[text(chars('ABCD'), [{ x: 0, y: 0, w: 100, h: 50, to: 3 }, { x: 0, y: 60, w: 100, h: 50, to: 6 }], [[7, 50, 0, 128, 0]], { spare })]]);
      expect(JSON.stringify(r.pages[0][0])).toContain('[["AB",50,"#008000",0]]');
    }
  });
  test('部品: 定義はそのまま描かず、置く記録のたびに、ずらし・倍率・回転をかけて描く。輪になった参照では止まる', () => {
    const put = (n: number, dx: number, dy: number, s = 1024, a = 0): Item => ({ type: 12, bytes: [1, 0, 0x0C, 0x60, ...b16(42), 0, 0, ...b16(n), ...b32(dx, dy), ...b16(s, s, a, 0), ...b32(0, 0, 0, 0)] });
    const def = (kids: Item[]): Item => ({ ...group(kids), type: 11 });
    const erased = (it: Item) => { it.bytes[0] = 0xFF; return it; };
    const r = read([[put(0, 100, 200), put(0, 300, 0, 2048, 90 * 64), put(9, 0, 0), T('乙')]], { defs: [erased(def([line(0xFF, 0, 1, 1, 1), T('甲', { layer: 0xFF })]))] });
    const marks = r.pages[0].filter(p => typeof p !== 'string' && 'g' in p).map(p => (p as { g: string }).g);
    expect(marks).toEqual(['translate(-16284 -16184) rotate(0) scale(1 1) translate(16384 16384)', 'translate(-16084 -16384) rotate(90) scale(2 2) translate(16384 16384)']);
    expect(textsOf(r)).toEqual(['甲', '甲', '乙']);
    expect(svgOf(r).match(/<line|<path/g)).toHaveLength(2);
    // 自分を置く定義は 1 回だけ
    const loop = read([[put(0, 0, 0)]], { defs: [erased(def([line(0xFF, 0, 1, 1, 1), put(0, 0, 0)]))] });
    expect(loop.pages[0].filter(p => typeof p !== 'string' && 'g' in p)).toHaveLength(1);
  });
  test('部品の倍率を変えても、線の太さと点線の間隔は変わらない', () => {
    const put: Item = { type: 12, bytes: [1, 0, 0x0C, 0x60, ...b16(42), 0, 0, ...b16(0), ...b32(0, 0), ...b16(512, 512, 0, 0), ...b32(0, 0, 0, 0)] };
    const def = { ...group([line(0xFF, 0, 0, 100, 0, { flag: 0x100, width: 32 })]), type: 11 };
    def.bytes[0] = 0xFF;
    const s = svgOf(read([[put]], { defs: [def] }));
    expect(s).toContain('stroke-width="64.00"');
    expect(s).toContain('stroke-dasharray="81.20 81.20"');
  });
  test('貼った絵: FDMBitmap の中の位置は、前の絵の長さを足した所', () => {
    const pic = (len: number): Item => ({ type: 15, bytes: [1, 0, 0x0F, 0x60, ...b16(42), ...b32(10, 20, 110, 70), 0, 0, 0, 0, 0, 0, 0, 0, ...b32(len), 0, 0, 0, 0, 0, 0, 0, 0] });
    const r = read([[pic(100), group([pic(50)]), pic(7)]]);
    expect(r.pages[0].filter(p => typeof p !== 'string' && 'b' in p)).toEqual([[0, 100], [100, 50], [150, 7]].map(([b, n]) => ({ b, n, x: 10, y: 20, w: 100, h: 50 })));
  });
  test('貼った絵の中身: 8 ビットの色の表と、長さで詰めた形', () => {
    const head = (packed: number, at: number) => [...b16(1, packed), ...new Array(12).fill(0), ...b16(2, 2, 2, 8), ...b32(60, at), ...new Array(28).fill(0)];
    const table = [255, 0, 0, 0, 0, 255, ...new Array(762).fill(0)];
    const flat = [...head(0, 828), ...table, 0, 1, 1, 0];
    const packed = [...head(1, 0), ...new Array(44).fill(0), ...table, 1, 0, 1, 1, 0, 0, 0, 2, 1, 0, 0, 0];
    for (const d of [flat, packed]) {
      const bmp = hanakoBitmap(new Uint8Array(d))!;
      // BMP は下の行から、青・緑・赤の順
      expect([...bmp.slice(54, 60)]).toEqual([255, 0, 0, 0, 0, 255]);
      expect([...bmp.slice(62, 68)]).toEqual([0, 0, 255, 255, 0, 0]);
    }
    expect(hanakoBitmap(new Uint8Array(60))).toBeNull();
  });
  test('部品の定義があっても、本文の字は頁ごとに出る (頁の終わりは、頭から数えても定義の後ろから数えても同じ)', () => {
    const def = { ...group([line(0xFF, 0, 1, 1, 1)]), type: 11 };
    def.bytes[0] = 0xFF;
    const [index, ...rest] = drawing([[line(1, 0, 0, 10, 0), T('甲')], [T('乙'), line(1, 0, 5, 10, 5)]], { defs: [def] });
    const relative = index.slice(), v = new DataView(relative.buffer), head = v.getInt32(0x0E);
    for (let k = 0; k < 10; k++) v.setInt32(0x14 + 6 * k, Math.max(0, v.getInt32(0x14 + 6 * k) - head));
    for (const ix of [index, relative]) {
      const r = readHanako(ix, ...rest);
      expect([textsOf(r, 0), textsOf(r, 1)]).toEqual([['甲'], ['乙']]);
      expect([svgOf(r, 0), svgOf(r, 1)].map(s => s.match(/<line|<path/g)?.length)).toEqual([1, 1]);
    }
  });
  test('頁の分け方と、消した図形・貼り付けた物・重なりの順', () => {
    const r = read([[line(1, 0, 0, 10, 0), T('甲'), line(1, 0, 5, 10, 5)], [line(0xFF, 7, 7, 8, 8), pasted(3, 1, 2, 31, 42), T('乙')]]);
    expect(r.pages.map(p => p.map(q => typeof q === 'string' ? 's' : 't' in q ? 't' : 'p').join(''))).toEqual(['sts', 'pt']);
    expect(r.pages[1][0]).toEqual({ p: 3, x: 1, y: 2, w: 30, h: 40 });
    expect([textsOf(r, 0), textsOf(r, 1)]).toEqual([['甲'], ['乙']]);
  });
  test('まとめた図形の入れ子は上限の深さまで', () => {
    const nest = (n: number) => { let c: Item = line(1, 0, 0, 100, 0); for (let i = 0; i < n; i++) c = group([c]); return svgOf(read([[c]])); };
    expect(nest(10)).toContain('<path');
    expect(nest(30)).not.toContain('<path');
  });
  test('まとめた図形の中の文字・貼り付けた物・入れ子も、重なりの順に出す', () => {
    const r = read([[line(1, 0, 0, 1, 0), group([line(0xFF, 0, 1, 1, 1), T('甲', { layer: 0xFF }), line(0xFF, 0, 2, 1, 2), group([T('乙', { layer: 0xFF }), pasted(4, 1, 2, 31, 42)])]), line(1, 0, 3, 1, 3)]]);
    expect(r.pages[0].map(q => typeof q === 'string' ? 's' : 't' in q ? 't' : 'p').join('')).toBe('ststps');
    expect(textsOf(r)).toEqual(['甲', '乙']);
    expect(svgOf(r).match(/<path/g)).toHaveLength(4);
    // 自分を指す組・外を指す組でも止まらない
    const g = group([T('甲')]);
    for (const to of [0, 1, 8, 60000]) { const b = { ...g, bytes: [...g.bytes] }; b.bytes.splice(52, 2, ...b16(to)); expect(read([[b]]).pages[0].length).toBeLessThan(2); }
  });
  test('隠した画層は出さない。最後に見ていた頁の値が優先', () => {
    const page = [T('一'), T('二', { layer: 2 }), line(3, 0, 0, 10, 0)];
    expect(read([page]).hid).toBe(0);
    const masks: [number, number][] = [...Array.from({ length: 8 }, (): [number, number] => [0xFFFF, 0xFF]), [1, 0xFF]];
    const a = read([page], { masks });
    expect([textsOf(a), svgOf(a), a.hid]).toEqual([['一'], '', 2]);
    const b = read([page], { masks, pane: [2, 0xFF] });
    expect([textsOf(b), b.hid]).toEqual([['二'], 2]);
  });
  test('背景の頁は下に敷く (外してあれば出さない)', () => {
    const o = { backs: [[T('枠'), line(1, 0, 0, 99, 0)]] };
    const r = read([[T('甲')], [T('乙')]], o);
    expect([textsOf(r, 0), textsOf(r, 1)]).toEqual([['枠', '甲'], ['枠', '乙']]);
    expect(textsOf(read([[T('甲')]], { ...o, pane: [0xFFFF, 0xFE] }))).toEqual(['甲']);
  });
  test('途中で切れた・壊れたファイルでも止まらない', () => {
    const full = drawing([[line(1, 0, 0, 10, 0), T('甲乙'), pasted(1, 0, 0, 5, 5)], [T('丙')]]);
    for (let part = 0; part < 6; part++) {
      const src = full[part];
      if (!src) continue;
      for (let n = 0; n < src.length; n += Math.max(1, src.length >> 6)) {
        const a = [...full] as (Uint8Array | null)[];
        a[part] = src.slice(0, n);
        expect(readHanako(a[0]!, a[1]!, a[2], a[3], a[4], a[5]).pages.length).toBeGreaterThan(0);
      }
    }
    let seed = 11981;
    const rnd = (n: number) => { seed = (seed * 1103515245 + 12345) & 0x7FFFFFFF; return seed % n; };
    for (let i = 0; i < 1500; i++) {
      const a = full.map(p => p && p.slice()) as (Uint8Array | null)[];
      for (let k = 0; k < 4; k++) { const p = a[rnd(5)]!; p[rnd(p.length)] = [0, 255, 128, 1][rnd(4)]; }
      expect(Array.isArray(readHanako(a[0]!, a[1]!, a[2], a[3], a[4], a[5]).pages)).toBe(true);
    }
  });
});

test('形式の見分けと案内', () => {
  const ole = new Uint8Array([0xD0, 0xCF, 0x11, 0xE0, 0xA1, 0xB1, 0x1A, 0xE1, ...new Array(504).fill(0)]);
  expect(FormatId.sniff(ole, 'jhd')).toEqual({ key: 'jhd' });
  expect(FileTypeConfig.office.exts).toContain('jhd');
  expect(Icons.kindOf('図面.JHD')).toBe('slide');
  expect(foreignFormatMessage('図面.JHD')).toBeNull();
  expect(foreignFormatMessage('図面.jhdc')).toBeNull();
  expect(foreignFormatMessage('図面.jbh')).toBeNull();
  for (const n of ['図面.dra']) expect(foreignFormatMessage(n)).toContain('この版は表示できません');
  expect(FileTypeConfig.office.exts).toEqual(expect.arrayContaining(['jhdc', 'jhtc']));
  expect(FormatId.sniff(ole, 'jhdc')).toEqual({ key: 'jhd' });
});

// 【追加 0.14751】組の子の、先頭 0xFF で +1 の 0x10 が立つ円弧は基準の図形なので描かない
test('組の中の基準の図形は描かない', () => {
  const mark = (i: Item): Item => ({ ...i, bytes: [0xFF, 0x10, ...i.bytes.slice(2)] });
  const kids = [line(0xFF, 0, 0, 100, 0), arc(0, 0, 50, 0, 90)];
  const count = (items: Item[]) => (svgOf(read([[group(items)]])).match(/<(path|line|circle|ellipse|polyline)/g) || []).length;
  expect(count([kids[0]!, mark(kids[1]!)])).toBe(count([kids[0]!]));
  expect(count(kids)).toBeGreaterThan(count([kids[0]!]));
});
