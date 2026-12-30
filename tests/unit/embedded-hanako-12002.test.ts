// @vitest-environment happy-dom
// 【追加 0.12002】一太郎の文書に貼った花子の図を、中に残っている元データから描く所の試験。見本は使わず、docs/formats/hanako-jhd.md の決まりどおりに作ったバイト列で確かめる
import { describe, expect, test } from 'vitest';
import { hanakoFigure } from '../../src/office-core/old/jhd';
import { readJtd } from '../../src/office-core/jtd/read';
import type { JtdLink } from '../../src/office-core/jtd/read';
import type { JtdVector } from '../../src/office-core/jtd/entry';

const b16 = (...v: number[]) => v.flatMap(x => [(x >> 8) & 255, x & 255]);
const b32 = (...v: number[]) => v.flatMap(x => [(x >>> 24) & 255, (x >>> 16) & 255, (x >>> 8) & 255, x & 255]);
type Item = [type: number, bytes: number[], x: number, y: number, x1: number, y1: number];
const line = (x: number, y: number, x1: number, y1: number): Item => [1, [1, 0, 1, 0x60, ...b16(32, 0, 16), 0, 0x11, 0x22, 0x33, 0, 0, ...b32(x, y, x1, y1)], Math.min(x, x1), Math.min(y, y1), Math.max(x, x1), Math.max(y, y1)];
const pasted = (n: number, x: number, y: number, x1: number, y1: number): Item => {
  const b = new Array(92).fill(0), put = (at: number, v: number[]) => v.forEach((q, i) => { b[at + i] = q; });
  put(0, [1, 0, 13, 0x60, 0, 0, ...b16(92)]); put(14, b32(x, y, x1, y1)); put(86, b16(n));
  return [13, b, x, y, x1, y1];
};
/** 格納庫。流れの名前は '/' でつなぐ */
function store(pages: Item[][], more: Record<string, Uint8Array> = {}) {
  const index: number[] = new Array(0x296).fill(0), vec: number[] = [], items: number[] = [];
  [...Array.from({ length: 8 }, () => [] as Item[]), ...pages].forEach((list, k) => {
    for (const [type, bytes, x, y, x1, y1] of list) { items.push(...b32(vec.length), type, 0, ...b32(x, x1, y, y1)); vec.push(...bytes); }
    [...b16(list.length), ...b32(vec.length)].forEach((v, i) => { index[0x12 + 6 * k + i] = v; });
  });
  const all: Record<string, Uint8Array> = { FDMIndex: new Uint8Array([...index, ...items]), FDMVector: new Uint8Array(vec), ...more };
  return { at: (...path: string[]) => all[path.slice(1).join('/')] ?? null } as unknown as Parameters<typeof hanakoFigure>[0];
}
const PNG = new Uint8Array([0x89, 0x50, 0x4E, 0x47, 13, 10, 26, 10, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, 0, 0, 0, 1, 0, 0, 0, 1, 8, 6, 0, 0, 0, 0x1F, 0x15, 0xC4, 0x89]);

describe('元データから図にする', () => {
  test('図形のある最初の頁を、全体の外形 (端の線の分 0.2 mm を足す) で切り出す', () => {
    const v = hanakoFigure(store([[], [line(-16000, -16300, -15000, -16100), line(-15500, -16100, -14800, -15900)]]), ['E'])!;
    expect(v.svg).toContain('viewBox="-16008 -16308 1216 416"');
    expect(v.svg).toContain('preserveAspectRatio="none"');
    expect(v.svg.match(/<path/g)).toHaveLength(2);
    expect([v.width, v.height].map(n => Math.round(n * 25.4 / 96 * 40))).toEqual([1216, 416]);
  });
  test('点: 小さな点・黒丸 (大きさ 2 つ)・丸の輪郭', () => {
    const dot = (kind: number, size: number, x: number): Item => [0, [1, 0, 0, 0x60, ...b16(24, kind << 8, size), 0, 0, 0, 0, 0, 0, ...b32(x, 5)], x, 5, x, 5];
    const s = hanakoFigure(store([[dot(0, 1, 1), dot(1, 0, 2), dot(1, 1, 3), dot(5, 1, 4)]]), ['E'])!.svg;
    expect([...s.matchAll(/cx="(\d)" cy="5" r="(\d+)" fill="([^"]+)"( stroke)?/g)].map(m => m.slice(1, 5).join(' ').trim())).toEqual(['1 6 #000000', '2 18 #000000', '3 30 #000000', '4 30 none  stroke']);
  });
  test('貼り付けた絵は SVG の中に埋め込み、絵にできない物は枠にする', () => {
    const v = hanakoFigure(store([[pasted(3, 0, 0, 100, 50), pasted(4, 0, 60, 100, 90)]], { 'EmbedItems/Embedding 3/Contents': new Uint8Array([...new Array(32).fill(0), ...PNG]) }), ['E'])!;
    expect(v.svg).not.toContain('blob:');
    expect(v.svg.match(/<(image|rect)/g)).toHaveLength(3);   // 地・絵・枠
  });
  test('花子の図でない・空の・大きすぎる図は null', () => {
    expect(hanakoFigure({ at: () => null } as never, ['E'])).toBeNull();
    expect(hanakoFigure(store([[]]), ['E'])).toBeNull();
    expect(hanakoFigure(store([[line(-2000000000, 0, 2000000000, 5)]]), ['E'])).toBeNull();
  });
});

describe('文書の読みとのつなぎ', () => {
  const chars = (t: string) => [...t].map(c => c.charCodeAt(0));
  const words = chars('本文の文字'), BODY = new Uint8Array([...chars('SsmgV.01'), ...new Array(12).fill(0), ...chars('TextV.01'), ...b32(words.length), ...b16(...words)]);
  const draw = (): JtdVector => ({ format: 'hanako', width: 10, height: 10, svg: '<svg/>', texts: [], unsupportedRecords: [], approximate: false });
  const run = (presses: number[], hana: [number, () => JtdVector | null][]) => {
    const m = readJtd(BODY, true, null, [], { info: null, frame: null, hana: new Map(hana) } as JtdLink, presses.map(n => ({ n, bytes: new Uint8Array(40) })));
    return { ns: m.vectors.map((v: { n?: number }) => v.n), bad: m.warnings.filter((w: string) => w.startsWith('文字枠・図形のうち')) };
  };
  test('控えの無い図と、読めない控えの図を描き、読めない数に入れない', () => {
    expect(run([1, 2], [[1, draw], [2, () => null], [5, draw], [6, () => null]])).toEqual({ ns: [1, 5], bad: [expect.stringContaining(' 1 個')] });
    expect(run([1], [[1, draw]]).bad).toEqual([]);
    expect(run([1], []).bad).toHaveLength(1);
  });
});
