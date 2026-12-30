// 【追加 0.12151】古い一太郎の残りの飾り (太字・色・網掛けなど)、罫線の色、Ver.4 の均等割付・貼った図・段組の読み取りの試験。見本は使わず、形式の決まりどおりに作ったバイト列で確かめる
import { describe, expect, test } from 'vitest';
import { readOldTaro } from '../../src/office-core/old/old-docs';

const NICHI = [0x93, 0xFA], HON = [0x96, 0x7B], END = [0xFE, 0x41];
const u16 = (v: number) => [v & 255, (v >> 8) & 255], u32 = (v: number) => [...u16(v & 0xffff), ...u16(v >>> 16)];
const sized = (x: number[]) => [...u32(x.length + 4), ...x];
type Deco = [number[], number];   // [飾りの 4 バイト, 本文のバイト数]
type Sec = [number, number[], number?];   // [種類, 中身, 1 本文・2 図]
const KEY: Record<number, number> = { 0: 0xF789, 2: 0xC245, 3: 0x8826, 4: 0x004C, 7: 0xB076 };   // 【変更 0.12171】7: 図の物の目次
const FIG_TEXT = 0x0F2F;      // 図の中の文字 (種類 2) の区画

/** Ver.4 のかき混ぜ (old-docs-11921 と同じ) */
function mix(b: number[], s: number, kind: number): number[] {
  const out = [...b], k = s ^ kind;
  for (let at = 0; at < b.length; at += 1024) {
    let x = s;
    for (let i = at; i < Math.min(b.length, at + 1024); i += 2) { out[i] ^= x >> 8; out[i + 1] ^= x & 255; x = (((x << 1) | (x >> 15)) & 0xFFFF) ^ (x & 0x80 ? k : 0); }
  }
  return out;
}
/** 区画を 1 ブロックずつ並べた「DOC\0」の文書 (ver: 1 = Ver.4、2 = Ver.5) */
function doc(ver: number, secs: Sec[]): Uint8Array {
  const unit = 0x400, dir = 0x400, b = new Uint8Array(0x800 + secs.length * unit);
  b.set([0x44, 0x4F, 0x43]); b.set(u16(ver), 0x12); b.set([dir, 8, 0x800, unit].flatMap(u16), 0xe2);
  secs.forEach(([kind, x, group = 1], i) => {
    b.set([...u16(group), ...u16(kind), ...u32(0), ...u32(i + 1), ...u32(x.length)], dir + i * 64);
    const full = [...x, ...new Array(unit - x.length).fill(0)];
    b.set(ver === 1 ? mix(full, 0x4126, group === 2 && kind === 2 ? FIG_TEXT : KEY[kind]) : full, 0x800 + i * unit);
  });
  b.fill(255, dir + secs.length * 64, dir + secs.length * 64 + 64);
  b.set([1, secs.length, 0].flatMap(u16), 0x100); b.set(secs.flatMap(() => u16(0xFFFF)), 0x110);
  return b;
}
const v5 = (body: number[], decos: Deco[], { width = 8400, chars = 72 } = {}) => doc(2, [[2, sized(body)],
  [0, sized([[0x3061, [0, 0, 11880, width, 1000, 1000, 1080, 1280]], [0x3062, [0, chars, 88, 34, 88, 22, 87, 30, 317, 0, 142]]].flatMap(([t, c]) => [...u16(t as number), ...u16((c as number[]).length * 2 + 4), ...(c as number[]).flatMap(u16)]))],
  [3, sized(decos.flatMap(d => d[0]))], [15, sized(decos.flatMap(d => u32(d[1])))]]);
/** Ver.4 の書式 (用紙と、段の間 0x48・0x4e) */
function form(width = 8400, gap = 0, mark = 2): number[] {
  const f = new Array(0x1a0).fill(0);
  const set = (at: number, ...v: number[]) => v.flatMap(u16).forEach((x, i) => { f[at + i] = x; });
  set(0x2a, 11880, width, 1, 1, 999, 1000, 1000, 1080, 1280, 72, 30); set(0x48, gap); set(0x4e, mark); set(0x18c, 142);
  return f;
}
const v4 = (body: number[], decos: Deco[] = [], more: Sec[] = [], f = form()) => doc(1, [[2, body], [0, f], ...(decos.length ? [[3, decos.flatMap(d => [...d[0], ...u16(d[1])])]] as Sec[] : []), ...more]);
interface Block { runs: { text: string; anchor?: number; style: Record<string, unknown> }[]; rows: { lines: { verticals: unknown[][]; middle: unknown[][]; below: unknown[][] } }[] }
const read = (b: Uint8Array, name = 'a.jaw') => { const m = readOldTaro(b, name).model; return { m, blocks: m.formatted!.blocks as unknown as Block[] }; };
const runs = (p: Block) => p.runs.map(r => [r.text, r.style]);

describe('文字の飾り', () => {
  const old = (v: object) => ({ old: { strike: false, box: false, upright: false, tone: 0, ...v } });
  test.each([
    ['太字', [0x10, 0, 0, 0], { bold: true }], ['斜体', [0x40, 0, 0, 0], { italic: true }], ['赤', [0, 0, 5, 0], { color: '#ff0000' }], ['青', [0, 0, 6, 0], { color: '#0000ff' }],
    ['緑', [0, 0, 3, 0], { color: '#00ff00' }], ['黒 (7)', [0, 0, 7, 0], {}], ['取消線', [0, 0, 0x40, 0], old({ strike: true })], ['囲み', [0, 0x10, 0, 0], old({ box: true })],
    ['縦書き用の字形', [0, 1, 0, 0], old({ upright: true })], ['網掛けと 2 本の波線', [0, 0, 0, 0x1E], { underline: 14, ...old({ tone: 1 }) }],
    ['意味の分からないビットのあるもの', [0xB8, 0x31, 5, 0xC1], { underline: 1 }]
  ] as [string, number[], object][])('%s', (_name, d, style) => {
    expect(runs(read(v5([...NICHI, ...HON, ...END], [[[0, 0, 0, 0], 2], [d, 2], [[0, 0, 0, 0], 2]])).blocks[0]).map(r => r[1])).toEqual(Object.keys(style).length ? [{}, style] : [{}]);
  });
});

test('罫線の色と、行の下の横線の線種・色', () => {
  const body = [0xFD, 0x83, ...NICHI, 0xFD, 0x83, 0xFE, 0x45, 0x1F, 0, ...u16(4 + 4), 2, 2, 12, 12, ...NICHI, ...END];
  const { blocks: [t] } = read(v5(body, [[[0x31, 0xB1, 0, 0], 2], [[0, 0, 0, 0], 2], [[1, 0x81, 0, 0], 2], [[0, 0, 0, 0], 2], [[0x94, 0x80, 1, 1], 6], [[0, 0, 0x47, 0x47], 1], [[0, 0, 0, 0], 5]]));
  expect(t.rows[0].lines.verticals.map(v => v.slice(3))).toEqual([[1, 1, '#00ff00', '#00ff00'], [1, 1]]);
  expect(t.rows[1].lines.below).toEqual([[0, 2, 7, '#ff00ff'], [2, 4, 1]]);
});

describe('Ver.4', () => {
  test('均等割付: 終わりの中黒を除いた字を、続きの幅に広げる', () => {
    const body = [...NICHI, ...HON, 0xA5, 0xA5, 0xA5, 0xA5, ...NICHI, ...END, ...new Array(40).fill([...NICHI, ...HON]).flat(), ...END];
    expect(runs(read(v4(body, [[[0, 4, 0, 0], 8], [[0, 0, 0, 0], 166]]), 'a.jsw').blocks[0]).map(r => r[0]).join('')).toBe('日    本日');
  });
  // 塗りつぶしの三角 1 つと線 1 本の、2000×1000 (1/40 mm) の図
  const path = (head: number[], ...p: number[]) => [...head, 6, 0, 0x0701, p.length / 2, ...p];
  const figure = [1, 10, 0x23, 1, ...path([0x10, 0x1F, 0xFF], 10, 10, 500, 10, 10, 500), 1, 10, ...path([1], 0, 0, 900, 900), 0x010F, 6, 1, 0x0700, 5, 0, 0, 2000, 0, 2000, 1000, 0, 1000, 0, 0].flatMap(u16);
  const spot = (row: number) => { const n = 10, x = [...u16(0), ...u16(20 + (row ? 0 : 8) + n)].slice(2); return [0x1E, 0, ...x, ...u16(3), ...u16(0), ...u16(n), ...u16(2), ...u16(0), ...u16(0), ...u16(1), ...u16(row), ...(row ? [] : [0, 0, ...u16(2000), ...u16(1000), 0, 0]), ...new Array(n).fill(32)]; };
  test('貼った図: 線と塗りを描き、欄の桁の位置に置く。図の行は幅の分だけ空ける', () => {
    const { m, blocks } = read(v4([...NICHI, ...spot(0), ...HON, ...END, ...NICHI, ...spot(1), ...HON, ...END], [], [[4, figure, 2]]), 'a.jsw');
    expect(m.vectors).toHaveLength(1);
    expect(m.vectors![0].svg).toContain('d="M10 10L500 10L10 500Z" fill="#000000"');
    expect(m.vectors![0].svg).toContain('d="M0 0L900 900" stroke="#000000"');
    expect(m.vectors![0].geometry).toMatchObject({ width: 5000, height: 2500, anchorByte: 0 });
    expect(m.vectors![0].geometry!.x).toBeCloseTo(6400 / 72 * 2 / 40 * 100, -1);
    expect(blocks.map(p => p.runs.map(r => r.text).join(''))).toEqual(['日          本', '日          本']);
  });
  test('0.12171 図の中の文字: 物の目次で図ごとに分け、枠の真ん中に置く', () => {
    const word = (x: number, codes: number[]) => { const b = new Array(0xA9).fill(0), p = (at: number, ...v: number[]) => v.flatMap(u16).forEach((q, i) => { b[at + i] = q; }), t = [13, ...codes, 13, 13]; p(0, 1, 0x14, 0, x, 100, x + 158, 298, 0xA9 + t.length * 2); p(0x60, 150); p(0xA7, t.length * 2); return [...b, ...t.flatMap(u16)]; };
    const row = (kind: number, next: number) => [0, kind, 0, 9, 0, 9, next].flatMap(u16);
    const index = [...u16(0x1234), ...new Array(0x25A).fill(0), ...row(10, 5), ...row(0x14, 9), ...row(6, 7), ...row(0x14, 9), ...row(6, 0), ...row(0x14, 9), ...row(6, 0)];
    const two = [...figure, ...figure.slice(2)];
    const { m } = read(v4([...NICHI, ...END], [], [[4, two, 2], [2, [...word(100, [0x824F]), ...word(300, [0x8254, 0x41]), ...word(500, [0x3C])], 2], [7, index, 2]]), 'a.jsw');
    expect(m.vectors!.map(v => v.texts)).toEqual([['０ ５A'], ['<']]);
    expect(m.vectors![0].svg).toContain('<text x="179" y="199" font-size="150" fill="#000000" text-anchor="middle" dominant-baseline="central">０</text>');
    expect(m.vectors![1].svg).toContain('&lt;</text>');
  });
  test('段組: 段の間と、1 行の字数の入る幅のある文書だけ', () => {
    const columns = (f: number[]) => { const p = read(v4([...NICHI, ...END], [], [], f), 'a.jsw').m.formatted!.page!; return [p.columns, p.colGapMm]; };
    expect([columns(form(16000, 400, 0)), columns(form(16000, 400, 2)), columns(form(8400, 400, 0))]).toEqual([[2, 10], [1, 0], [1, 0]]);
  });
  test('壊れた図と飾りで止まらない', () => {
    const src = v4([...NICHI, ...spot(0), ...HON, ...END, ...NICHI, 0xA5, 0xA5, ...END], [[[0, 0, 0, 0], 42], [[0, 4, 0, 0], 4], [[0, 0, 0, 0], 2]], [[4, figure, 2]]);
    let x = 5;
    for (let t = 0; t < 200; t++) {
      const c = src.slice(0, t % 3 ? src.length : src.length - t * 9);
      for (let i = 0; i < 8; i++) { x = (x * 1103515245 + 12345) & 0x7fffffff; c[(t % 2 ? 0x800 : 0) + (x >> 8) % (c.length - 0x800)] = x >> 16; }
      try { readOldTaro(c, 'a.jsw'); } catch (e) { expect((e as Error).name).not.toBe('RuntimeError'); }
    }
  });
});

test('Ver.5: 字数 × 字送りの行が 2 つ入る用紙は 2 段組', () => {
  const page = (width: number) => read(v5([...NICHI, ...END], [[[0, 0, 0, 0], 4]], { width })).m.formatted!.page!;
  expect([page(16000).columns, page(8400).columns]).toEqual([2, 1]);
  expect(page(16000).colGapMm).toBeCloseTo((14000 - 72 * 88 * 2) / 40);
});
