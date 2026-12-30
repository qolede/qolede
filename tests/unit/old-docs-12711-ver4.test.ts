// 【追加 0.12711】Ver.4 の 1 字の飾り (1D xx) の縦倍 (ビット 3) と 2/3 の大きさ (ビット 5) の試験。見本は使わず、形式の決まりどおりに作ったバイト列で確かめる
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
const styles = (bits: number[]) => {
  const body = [...bits.flatMap(v => (v ? [0x1D, v, ...NICHI] : NICHI)), ...END];
  const p = readOldTaro(v4(body), 'a.jsw').model.formatted!.blocks[0] as unknown as { runs: { text: string; style: Record<string, number> }[] };
  return p.runs.map(r => r.style);
};

test('ビット 1 は横倍、ビット 3 は縦倍で、書体は変えない', () => {
  const [plain, wide, tall, both] = styles([0, 0x02, 0x08, 0x0A]);
  expect(plain).toEqual({});
  expect(wide).toEqual({ scaleX: 200 });
  expect(tall).toEqual({ scaleY: 200 });
  expect(both).toEqual({ scaleX: 200, scaleY: 200 });
});

test('ビット 5 は標準の 2/3 の大きさで、倍角と重なる', () => {
  const [, small, smallBig] = styles([0, 0x20, 0x2A]);
  expect(small.sizePt).toBeGreaterThan(0);
  expect(small.scaleY).toBeUndefined();
  expect(smallBig).toEqual({ sizePt: small.sizePt, scaleX: 200, scaleY: 200 });
});
