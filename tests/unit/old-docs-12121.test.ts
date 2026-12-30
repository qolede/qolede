// 【追加 0.12121】古い一太郎の飾り (線種・下線・書体・上付き)、行の表、行の書式、柱の読み取りの試験。見本は使わず、形式の決まりどおりに作ったバイト列で確かめる
import { describe, expect, test } from 'vitest';
import { readOldTaro } from '../../src/office-core/old/old-docs';

const TEST = [0x83, 0x65, 0x83, 0x58, 0x83, 0x67], NICHI = [0x93, 0xFA], END = [0xFE, 0x41];
const asc = (s: string) => [...s].map(c => c.charCodeAt(0));
const u16 = (v: number) => [v & 255, (v >> 8) & 255];
const u32 = (v: number) => [...u16(v & 0xffff), ...u16(v >>> 16)];
const FD = (...x: number[]) => x.flatMap(v => [0xFD, v]);
type Deco = [number[], number];   // [飾りの 4 バイト, 本文のバイト数]
type Line = [number, number, number];   // [本文のバイト数, 行送り 1/40 mm (0 なら前の行と同じ), 印]
const PAGE = [[0x3061, [0, 0, 11880, 8400, 1000, 1000, 1080, 1280].flatMap(u16)], [0x3062, [0, 72, 88, 34, 88, 22, 87, 30, 317, 0, 142].flatMap(u16)]] as [number, number[]][];

/** Ver.4 のかき混ぜ (old-docs-11921 と同じ) */
function mix(b: number[], s: number, kind: number): number[] {
  const out = [...b], k = s ^ kind;
  for (let at = 0; at < b.length; at += 1024) {
    let x = s;
    for (let i = at; i < Math.min(b.length, at + 1024); i += 2) { out[i] ^= x >> 8; out[i + 1] ^= x & 255; x = (((x << 1) | (x >> 15)) & 0xFFFF) ^ (x & 0x80 ? k : 0); }
  }
  return out;
}
/** 区画を続けて並べた「DOC\0」の文書 (ver: 1 = Ver.4、2 = 5、3 = 6) */
function doc(ver: number, secs: [number, number[]][]): Uint8Array {
  const v4 = ver === 1, unit = v4 ? 0x400 : 0x200, dir = v4 ? 0x400 : 0x600, num = ver === 3 ? u32 : u16, end = ver === 3 ? 0xFFFFFFFF : 0xFFFF;
  const need = secs.map(s => Math.max(1, Math.ceil(s[1].length / unit))), total = need.reduce((a, n) => a + n, 0), b = new Uint8Array(0x800 + total * unit), next: number[] = [];
  b.set(asc('DOC')); b.set(u16(ver), 0x12); b.set([dir, 6, 0x800, unit].flatMap(u16), 0xe2);
  let at = 1;
  secs.forEach(([kind, x], i) => {
    b.set([...u16(1), ...u16(kind), ...u32(0), ...u32(at)], dir + i * 64); b.set(u32(x.length), dir + i * 64 + (ver === 3 ? 0x10 : 0x0c));
    const full = [...x, ...new Array(need[i] * unit - x.length).fill(0)];
    b.set(v4 ? mix(full, 0x4126, kind === 2 ? 0xC245 : kind === 3 ? 0x8826 : 0xF789) : full, 0x800 + (at - 1) * unit);
    for (let k = 1; k <= need[i]; k++) next.push(k < need[i] ? at + k : end);
    at += need[i];
  });
  b.fill(255, dir + secs.length * 64, dir + secs.length * 64 + 64);
  b.set([1, total, 0].flatMap(num), 0x100); b.set(next.flatMap(num), 0x100 + (ver === 3 ? 0x20 : 0x10));
  return b;
}
const sized = (x: number[]) => [...u32(x.length + 4), ...x];
function v56(body: number[], { ver = 2, decos = [] as Deco[], lines = [] as Line[], fmt = [] as [number, number[]][] } = {}): Uint8Array {
  const rows = lines.flatMap(([n, pitch, mark]) => [...u16(pitch ? n : n | 0x8000), ...u16(mark), ...(pitch ? [0, 0, 0, pitch, 152, 0, 0, 0, 72].flatMap(u16) : [])]);
  return doc(ver, [[2, sized(body)], [0, sized([...PAGE, ...fmt].flatMap(([t, c]) => [...u16(t), ...u16(c.length + 4), ...c]))],
    ...(decos.length ? [[3, sized(decos.flatMap(d => d[0]))], [15, sized(decos.flatMap(d => u32(d[1])))]] as [number, number[]][] : []),
    ...(lines.length ? [[14, [...u32(rows.length + 6), ...u16(lines.length), ...rows]]] as [number, number[]][] : [])]);
}
interface Para { type: string; align: string; pageBreakBefore: boolean; feed: object | null; indent: Record<string, unknown> | null; runs: { text: string; lineBreak?: boolean; style: object }[]; rows: { feed: object | null; lines: { verticals: number[][]; middle: number[][] } }[] }
const read = (b: Uint8Array, name = 'a.jaw', ctl: Uint8Array | null = null, atr: Uint8Array | null = null) => { const f = readOldTaro(b, name, ctl, atr).model.formatted!; return { f, blocks: f.blocks as unknown as Para[] }; };
const runs = (p: Para) => p.runs.map(r => [r.text, r.style]);

describe('飾りの並び', () => {
  for (const ver of [2, 3]) test('Ver.' + (ver + 3) + ': 罫線の線種 (向きごと) と下線の線種', () => {
    const top = FD(0x85, 0x8C, 0x89), side = [...FD(0x83), ...NICHI, ...FD(0x83)], body = [...top, 0xFE, 0x45, ...side, ...END, ...NICHI, ...NICHI, ...END];
    const { blocks: [t, p] } = read(v56(body, { ver, decos: [[[3, 0x83, 7, 7], 8], [[3, 0x83, 1, 1], 8], [[0, 0, 0, 0], 2], [[0, 0, 0, 12], 2], [[0, 0, 0, 0], 2]] }));
    expect(t.rows[0].lines.verticals.map(v => v.slice(3))).toEqual([[3, 3], [3, 3]]);
    expect(t.rows[0].lines.middle.map(m => m[2])).toEqual([7]);
    expect(runs(p)).toEqual([['日', {}], ['日', { underline: 12 }]]);
  });
  test('合計が本文と合わない並びは、合う分だけを使い、止まらない', () => {
    expect(runs(read(v56([...NICHI, ...NICHI, ...END], { decos: [[[0, 0, 0, 1], 2]] })).blocks[0]).map(r => r[0]).join('')).toBe('日日');
    expect(runs(read(v56([...NICHI, ...END], { decos: [[[0, 0, 0, 1], 0xFFFFFFF]] })).blocks[0]).map(r => r[0]).join('')).toBe('日');
  });
  test('Ver.4 (6 バイトずつ、かき混ぜあり)', () => {
    const f = new Array(0x1a0).fill(0); [[0x2a, [11880, 8400, 1, 1, 999, 1000, 1000, 1080, 1280, 72, 30]], [0x18c, [142]]].forEach(([at, v]) => (v as number[]).flatMap(u16).forEach((x, i) => { f[(at as number) + i] = x; }));
    const body = [...NICHI, ...NICHI, ...NICHI, ...END], decos = [[0, 0, 0, 0, ...u16(2)], [0, 0, 0, 1, ...u16(2)], [0, 0, 0, 0, ...u16(4)]].flat();
    expect(runs(read(doc(1, [[2, body], [0, f], [3, decos]]), 'a.jsw').blocks[0])).toEqual([['日', {}], ['日', { underline: 1 }], ['日', {}]]);
  });
  test('Ver.2・3 (.atr): 5 バイトずつ、並びは左・右・上・下', () => {
    const jxw = new Uint8Array([...NICHI, ...NICHI, 0x0D, 0x0A, 0x1A]), atr = new Uint8Array([0, 0, 0, 0, 2, 0, 1, 0, 0, 2, 0, 0, 0, 0, 2]);
    expect(runs(read(jxw, 'a.jxw', null, atr).blocks[0])).toEqual([['日', {}], ['日', { underline: 1 }]]);
    expect(runs(read(jxw, 'a.jxw', null, atr.slice(0, 5)).blocks[0])).toEqual([['日日', {}]]);   // 合わない .atr は使わない
  });
});

test('書体の番号 (ゴシック) と、上付き・下付きの 1/4 の字', () => {
  const face = (no: number, kind: number) => [0, 0, ...u16(no), 0, 0, 0, 4, kind, ...new Array(55).fill(0)];
  const body = [0x11, 0x10, 0, ...NICHI, 0x11, 8, 0, ...NICHI, 0x12, 0x10, 1, 0x33, 0x12, 0x10, 0, 0x32, ...END];
  const { f, blocks: [p] } = read(v56(body, { fmt: [[0x30a1, [0, 0, ...face(8, 1), ...face(0x10, 2)]]] }));
  expect(f.fonts.get(1)).toBe('ＭＳ ゴシック');
  expect(runs(p)).toEqual([['日', { font: 1 }], ['日', {}], ['3', { baseline: expect.any(Number) }], ['2', { baseline: expect.any(Number) }]]);
  const [up, down] = p.runs.slice(2).map(r => (r.style as { baseline: number }).baseline);
  expect([up > 0, down < 0]).toEqual([true, true]);
});

test('行の表: 自動の折り返し・行送り・ページの頭', () => {
  const body = [...TEST, ...NICHI, ...END, ...NICHI, ...END, ...NICHI, ...END];
  const lines: Line[] = [[6, 200, 0], [4, 0, 1], [4, 100, 1], [4, 200, 0x41]], { f, blocks } = read(v56(body, { lines }));
  expect(f).toMatchObject({ oldRows: true });
  expect(blocks.map(p => [p.runs.map(r => r.lineBreak ? '/' : r.text).join(''), p.pageBreakBefore])).toEqual([['テスト/日', false], ['日', false], ['日', true]]);
  expect(blocks.map(p => p.feed)).toEqual([500, 250, 500].map(value => ({ kind: 8, value })));   // 1/100 mm
  // バイト数の合計が本文と合わない表は使わない
  const bad = read(v56(body, { lines: lines.slice(1) }));
  expect(bad.f).toMatchObject({ oldRows: false });
  expect(bad.blocks.map(p => p.pageBreakBefore)).toEqual([false, false, false]);
});

test('行の書式: 字下げと中央揃え。書式は段落の終わりまで', () => {
  const form = (...x: number[]) => [0x1F, 0, ...u16(4 + x.length), ...x];
  const { blocks: [a, b, c] } = read(v56([...form(5, 2, 2, 4, 6, 2, 0, 2), ...NICHI, ...END, ...form(12, 2, 2, 0), ...NICHI, ...END, ...NICHI, ...END]));
  expect(a).toMatchObject({ align: 'left', indent: { mm: false } });
  expect(a.indent).not.toBe(null);
  expect([b.align, b.indent, c.align]).toEqual(['center', null, 'left']);
});

test('上下の柱とページ番号', () => {
  const fmt: [number, number[]][] = [[0x3069, [0, 0, 0, 0, 0, 0, 0, 0, ...u16(5)]], [0x306a, [0, 0, 1, 0, ...asc('- ? -'), 0]], [0x306c, [0, 0, 0, 0, ...u16(400)]],
    [0x3071, [0, 0, ...u16(400), ...u16(2)]], [0x3072, [0, 0, 0x81, 0x93, 0x82, 0x65, 0]], [0x3073, [0, 0, ...u16(400), ...u16(3)]], [0x3074, [0, 0, ...TEST, 0]]];
  const { f } = read(v56([...NICHI, ...END], { fmt }), '文書.jaw');
  expect(f.page).toMatchObject({ pageStart: 5 });
  const heads = f.page!.headers as unknown as { place: number; align: number; distMm: number; blocks: Para[] }[];
  expect(heads.map(h => [h.place, h.align, h.distMm, h.blocks[0].runs.map(r => r.text).join('')])).toEqual([[2, 2, 10, '文書.jaw'], [8, 1, 10, expect.any(String)]]);
});

test('何も書いていない文書は、空の文書として開く', () => {
  const b = doc(2, []);
  const r = readOldTaro(b, 'a.jaw');
  expect(r.salvaged).toBe(false);
  expect(r.model.stats.chars).toBe(0);
});

test('壊れた飾り・行の表・書式で止まらない', () => {
  const src = v56([...FD(0x85, 0x8C, 0x89), 0xFE, 0x45, ...TEST, ...END, ...NICHI, ...END], { decos: [[[3, 0x83, 7, 7], 8], [[0, 0, 0, 5], 12]], lines: [[8, 200, 0], [8, 0, 1], [4, 100, 0x41]], fmt: [[0x3071, [0, 0, 0, 0, 0, 0]], [0x30a1, new Array(66).fill(2)]] });
  let x = 7;
  for (let t = 0; t < 300; t++) {
    const c = src.slice(0, t % 3 ? src.length : src.length - t * 9);
    for (let i = 0; i < 10; i++) { x = (x * 1103515245 + 12345) & 0x7fffffff; c[(t % 2 ? 0x800 : 0) + (x >> 8) % (c.length - 0x800)] = x >> 16; }
    try { readOldTaro(c, 'a.jaw', null, c.slice(0x800)); } catch (e) { expect((e as Error).name).not.toBe('RuntimeError'); }
  }
});
