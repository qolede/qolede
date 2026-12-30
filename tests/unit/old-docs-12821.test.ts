// 【追加 0.12821】Ver.4 の行送りの指定 (1E 00 の種類 10) の試験。見本は使わず、形式の決まりどおりに作ったバイト列で確かめる
import { expect, test } from 'vitest';
import { readOldTaro } from '../../src/office-core/old/old-docs';

const NICHI = [0x93, 0xFA], END = [0xFE, 0x41];
const u16 = (v: number) => [v & 255, (v >> 8) & 255];

/** Ver.4 のかき混ぜ (old-docs-11921 と同じ) */
function mix(b: number[], s: number, kind: number): number[] {
  const out = [...b], k = s ^ kind;
  for (let at = 0; at < b.length; at += 1024) {
    let x = s;
    for (let i = at; i < Math.min(b.length, at + 1024); i += 2) { out[i] ^= x >> 8; out[i + 1] ^= x & 255; x = (((x << 1) | (x >> 15)) & 0xFFFF) ^ (x & 0x80 ? k : 0); }
  }
  return out;
}
/** 本文と書式の 2 区画の Ver.4 の文書 */
function v4(body: number[]): Uint8Array {
  const fmt = new Array(0x1a0).fill(0);
  [[0x2a, [11880, 8400, 1, 1, 999, 1000, 1000, 1080, 1280, 72, 30]], [0x18c, [142]]].forEach(([at, v]) => (v as number[]).flatMap(u16).forEach((x, i) => { fmt[(at as number) + i] = x; }));
  const b = new Uint8Array(0x800 + 2 * 0x400);
  b.set([0x44, 0x4F, 0x43, 0]); b.set(u16(1), 0x12); b.set([0x400, 6, 0x800, 0x400].flatMap(u16), 0xe2);
  [[2, body, 0xC245], [0, fmt, 0xF789]].forEach(([kind, x, key], i) => {
    const sec = x as number[];
    b.set([...u16(1), ...u16(kind as number), ...u16(0), ...u16(0), ...u16(i + 1)], 0x400 + i * 64);
    b.set([...u16(sec.length), 0, 0], 0x400 + i * 64 + 0x0c);
    b.set(mix([...sec, ...new Array(0x400 - sec.length).fill(0)], 0x4126, key as number), 0x800 + i * 0x400);
  });
  b.fill(255, 0x400 + 2 * 64, 0x400 + 3 * 64);
  b.set([1, 2, 0, 0, 0, 0, 0, 0, 0xFFFF, 0xFFFF].flatMap(u16), 0x100);
  return b;
}
/** 行送りの指定の欄を前に置いた 1 行 */
const block = (feed: number | null) => {
  const rec = feed === null ? [] : [0x1E, 0, ...[20, 10, 0, 0, 4, 1, 0, 0, feed].flatMap(u16)];
  return readOldTaro(v4([...rec, ...Array(20).fill(NICHI).flat(), ...END]), 'a.jsw').model.formatted!.blocks[0];
};

test('行送りの指定があれば、その行の行送りにする。指定の欄は本文にしない', () => {
  const [none, half, mm] = [block(null), block(2), block(0x8118)] as unknown as { feed: { kind: number; value: number } | null; runs: { text: string }[] }[];
  expect(none.feed).toBeNull();
  expect(half.feed).toMatchObject({ kind: 2 });   // 1/2
  expect(mm.feed).toMatchObject({ kind: 8, value: 700 });   // 7 mm
  expect(half.runs.map(r => r.text).join('')).toBe(none.runs.map(r => r.text).join(''));
});

test('指定はその行だけに使い、折り返しで続く次の行には残さない', () => {
  const rec = [0x1E, 0, ...[20, 10, 0, 0, 4, 1, 0, 0, 2].flatMap(u16)];
  const head = [0x1F, 0, 4, 0], soft = [0xFE, 0x48];
  const line = Array(20).fill(NICHI).flat();
  const blocks = readOldTaro(v4([...head, ...rec, ...line, ...soft, ...head, ...line, ...END]), 'a.jsw').model.formatted!.blocks as unknown as { feed: { kind: number } | null }[];
  expect(blocks.map(b => b.feed?.kind ?? null)).toEqual([2, null]);
});
