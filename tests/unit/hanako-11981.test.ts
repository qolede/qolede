// @vitest-environment happy-dom
// 【追加 0.11981】花子の図面 (.jhd) の読み取りの試験。見本は使わず、docs/formats/hanako-jhd.md の決まりどおりに作ったバイト列で確かめる
import { describe, expect, test } from 'vitest';
import { FormatId } from '../../src/app/delivery/format-id';
import { FileTypeConfig, Icons } from '../../src/app/delivery/file-kinds';
import { foreignFormatMessage } from '../../src/common/foreign-formats';
import { readHanako } from '../../src/office-core/jhd';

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
interface Row { x: number; y: number; w: number; h: number; to: number; }
/** 文字の記録。looks は [字数, 大きさ, R, G, B]。spare は使わない行を 1 つ付ける */
function text(units: number[], rows: Row[], looks: number[][], o: { layer?: number; kind?: number; turn?: number; spare?: boolean; font?: string } = {}): Item {
  const n = units.length - 2, b: number[] = new Array(0x62).fill(0);
  const put = (at: number, v: number[]) => v.forEach((x, i) => { b[at + i] = x; });
  put(0, [o.layer ?? 1, 0, 0x16, 0x60]);
  put(8, b32(O, O, O + 1000, O + 200));
  put(0x22, [...b16(n), o.kind ?? 0x61, 1, ...b16(o.turn ?? 0)]);
  put(0x34, b16(148));
  for (const r of rows) b.push(...b32(1000), ...b16(r.y, 0, r.x, 0, r.h / 2, r.h, 0), ...b32(r.w), ...b16(r.to));
  b.push(...new Array(o.spare === false ? 22 : 46).fill(0));
  for (const [c, size, r, g, bl] of looks) b.push(...b16(c), 0, 0, 0, 0, 0, 0, size & 255, size >> 8, r, g, bl, 0, ...new Array(8).fill(0));
  while (b.length < 0xC4) b.push(0);
  b.push(...units.flatMap(u => b16(u)));
  // 書体: LOGFONT (太さ・文字の組 0x80 の後ろに 4 バイト、名前)
  b.push(0, 0, 1, 0x90, 0, 0, 0, 0x80, 0, 0, 0, 0, ...[...(o.font ?? 'テスト明朝')].flatMap(c => b16(c.charCodeAt(0))), 0, 0);
  put(4, b32(b.length));
  return { type: 22, bytes: b };
}
const chars = (s: string) => [13, ...[...s].map(c => c.charCodeAt(0)), 13, 13];

/** 図面。pages は頁ごと、backs は背景の頁 */
function drawing(pages: Item[][], o: { backs?: Item[][]; masks?: [number, number][]; pane?: [number, number] } = {}) {
  const index: number[] = new Array(0x296).fill(0), vec: number[] = [], txt: number[] = [], items: number[] = [];
  const all: Item[][] = [...Array.from({ length: 8 }, (_, i) => o.backs?.[i] ?? []), ...pages];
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
  test('文字: 行・大きさ・色・書体・制御・回転・縦組み', () => {
    const units = [13, 0x41, 0x1E, 6, 0x302, 0, 6, 0x1E, 0x42, 0x1C, 4, 4, 0x1C, 0x65E5, 0x1D, 1, 0x1D, 0x672C, 13, 13];
    const n = units.length - 2;
    const r = read([[text(units, [{ x: 10, y: 0, w: 300, h: 148, to: 9 }, { x: 20, y: 160, w: 280, h: 100, to: n + 1 }], [[9, 148, 0, 0, 0], [n + 2 - 9, 100, 255, 0, 1]], { turn: 90 })]]);
    const t = r.pages[0][0] as Exclude<(typeof r.pages)[0][0], string>;
    expect(t).toMatchObject({ t: 1, x: O, y: O, w: 1000, h: 200, r: 90, v: 0 });
    expect('l' in t && t.l).toEqual([[10, 0, 300, 148, [['AB', 148, 0]]], [20, 160, 280, 100, [['日本', 100, '#ff0001']]]]);
    expect(r.fonts).toEqual(['テスト明朝']);
    expect(read([[T('縦', { kind: 0x60 })]]).pages[0][0]).toMatchObject({ v: 1 });
  });
  test('字の見た目の表は、使わない行があっても無くても見つかる', () => {
    for (const spare of [true, false]) {
      const r = read([[text(chars('ABCD'), [{ x: 0, y: 0, w: 100, h: 50, to: 3 }, { x: 0, y: 60, w: 100, h: 50, to: 6 }], [[7, 50, 0, 128, 0]], { spare })]]);
      expect(JSON.stringify(r.pages[0][0])).toContain('[["AB",50,"#008000"]]');
    }
  });
  test('頁の分け方と、消した図形・貼り付けた物・重なりの順', () => {
    const r = read([[line(1, 0, 0, 10, 0), T('甲'), line(1, 0, 5, 10, 5)], [line(0xFF, 7, 7, 8, 8), pasted(3, 1, 2, 31, 42), T('乙')]]);
    expect(r.pages.map(p => p.map(q => typeof q === 'string' ? 's' : 't' in q ? 't' : 'p').join(''))).toEqual(['sts', 'pt']);
    expect(r.pages[1][0]).toEqual({ p: 3, x: 1, y: 2, w: 30, h: 40 });
    expect([textsOf(r, 0), textsOf(r, 1)]).toEqual([['甲'], ['乙']]);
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
  expect(foreignFormatMessage('図面.jhdc')).toMatch(/花子/);
});
