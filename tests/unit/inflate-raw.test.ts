// 【追加 0.1491】DWF の W2D と DGN V8 の展開 (cad-engine/inflate-raw.ts、TypeScript) の試験。0.594〜0.1490 の WASM (rust/inflate) の
// 試験 (wasm-compare-inflate.test.ts) を引き継いだ。0.1490 の WASM と、壊した入力 13 万件・実物の展開 223 回で結果が同じことを確かめてから移した。
// 台帳 (tests/fixtures/inflate-ledger.json、0.875 までの TypeScript の版 = 0.876〜0.1490 の WASM の結果) はリポジトリに入れない。手元にあるときだけ比べる。
// 実物は ../samples の DWF・DGN (repo の外)。無ければ飛ばす。QD_REQUIRE_SAMPLES=1 なら失敗にする。
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { constants, deflateRawSync, inflateRawSync } from 'node:zlib';
import { describe, expect, test, vi } from 'vitest';
import { W2D_EXPANDED_BYTES } from '../../src/common/limits';
import { DgnReader, DwfReader, ParseWarn } from '../../src/cad-engine/index';
import { inflateRaw } from '../../src/cad-engine/common/inflate-raw';
import type { Expanded } from '../../src/cad-engine/common/inflate-raw';

// 実物の読み取りの中の展開を 1 回ずつ記録する (台帳と同じ形)
const calls = vi.hoisted(() => ({ log: null as null | ((line: string) => void) }));
vi.mock('../../src/cad-engine/common/inflate-raw', async (orig) => {
  const m = await orig<typeof import('../../src/cad-engine/common/inflate-raw')>();
  const { createHash } = await import('node:crypto');
  const sha = (b: Uint8Array) => createHash('sha256').update(b).digest('hex');
  return {
    ...m,
    inflateRaw: (input: Uint8Array, start: number, prefix: Uint8Array, limit?: number): Expanded => {
      if (!calls.log) return m.inflateRaw(input, start, prefix, limit);
      try { const r = m.inflateRaw(input, start, prefix, limit); calls.log('ok ' + r.consumed + ' ' + sha(r.bytes)); return r; } catch (e) { calls.log((e as Error).constructor.name + ' ' + (e as Error).message); throw e; }
    },
  };
});

const LEDGER = path.resolve(__dirname, '../fixtures/inflate-ledger.json');
const ledger = fs.existsSync(LEDGER) ? JSON.parse(fs.readFileSync(LEDGER, 'utf8')) : null;
const SAMPLES = path.resolve(__dirname, '../../../samples');
const EMPTY = new Uint8Array(0);
const sha = (b: Uint8Array) => crypto.createHash('sha256').update(b).digest('hex');
// 台帳と同じ形の 1 行 (結果か例外)
const outcome = (input: Uint8Array, start: number, prefix: Uint8Array) => {
  try { const r = inflateRaw(input, start, prefix); return 'ok ' + r.consumed + ' ' + sha(r.bytes); } catch (e) { return (e as Error).constructor.name + ' ' + (e as Error).message; }
};

// 【追加 0.1541】zlib と比べるための結果 (展開できたら中身のハッシュ、できなければ「壊れている」)
const outcomeZ = (c: Uint8Array) => { try { return 'ok ' + sha(inflateRaw(c, 0, EMPTY).bytes); } catch { return 'broken'; } };
const outcomeZlib = (c: Uint8Array) => { try { return 'ok ' + sha(inflateRawSync(c)); } catch { return 'broken'; } };

describe('inflate (TypeScript)', () => {
  const text = Buffer.from('(Layer 1 abc)'.repeat(2000) + Array.from({ length: 30000 }, (_, i) => (i * 7919) % 251).join(','));
  const rand = Buffer.alloc(100000);
  for (let i = 0, s = 1; i < rand.length; i++) { s = (s * 1664525 + 1013904223) >>> 0; rand[i] = s >>> 24; }

  test('作った流れ (無圧縮・固定・動的・辞書つき・途中から・後ろにごみ) が元に戻る', () => {
    const opts = [{ level: 0 }, { level: 1 }, { level: 6 }, { level: 9 }, { strategy: constants.Z_FIXED }, { strategy: constants.Z_HUFFMAN_ONLY }, { strategy: constants.Z_RLE }, { level: 9, memLevel: 1 }];
    for (const src of [text, rand, Buffer.alloc(0), Buffer.from('a')]) {
      for (const o of opts) {
        const z = deflateRawSync(src, o);
        for (const tail of [[0x7d, 0x41], [], [0, 0, 0, 0, 0, 0]]) {
          const r = inflateRaw(Buffer.concat([Buffer.from([1, 2, 3]), z, Buffer.from(tail)]), 3, EMPTY);
          expect(Buffer.from(r.bytes).equals(src)).toBe(true);
          expect(r.consumed).toBe(z.length);
        }
      }
    }
    const dict = text.subarray(0, 32768);
    expect(Buffer.from(inflateRaw(deflateRawSync(text, { dictionary: dict, level: 9 }), 0, dict).bytes).equals(text)).toBe(true);
  });

  test('途中で切れた流れは FormatError、壊した入力も FormatError か結果 (ほかの例外にならない)', () => {
    const z = deflateRawSync(text, { level: 9 });
    for (let i = 0; i < z.length; i += 13) expect(outcome(z.subarray(0, i), 0, EMPTY)).toBe('FormatError W2D の圧縮データが壊れています。');
    let s = 99;
    const rnd = (k: number) => (s = (s * 1103515245 + 12345) & 0x7fffffff) % k;
    for (let t = 0; t < 4000; t++) {
      const c = Uint8Array.from(z);
      for (let k = 1 + rnd(3); k > 0; k--) c[rnd(t % 2 ? 90 : c.length)] ^= 1 << rnd(8);
      expect(outcome(c, 0, EMPTY)).toMatch(/^(ok \d+ [0-9a-f]{64}|FormatError W2D の圧縮データが壊れています。|UserError W2D の展開後の大きさが上限を超えました。)$/);
    }
  });

  // 【変更 0.1541】壊れの見分けを zlib と同じにした (NLEN・溢れた/足りない符号の組) ので、壊した入力は台帳 (0.1490 の WASM) ではなく
  // zlib (node:zlib) と比べる。展開できるかどうかと、展開した中身が同じこと。0.1540 までは台帳のハッシュと比べていた
  test.skipIf(!ledger)('壊れた入力 (1 ビット反転・切り詰め・でたらめ) の結果が zlib と同じ', () => {
    let s = 12345;
    const rnd = (k: number) => (s = (s * 1103515245 + 12345) & 0x7fffffff) % k;
    let n = 0;
    const same = (c: Uint8Array) => { n++; expect(outcomeZ(c)).toBe(outcomeZlib(c)); };
    for (const b64 of ledger.fuzzBase as string[]) {
      const z = Buffer.from(b64, 'base64');
      for (let t = 0; t < 3000; t++) {
        const c = Uint8Array.from(z);
        for (let k = 1 + rnd(3); k > 0; k--) c[rnd(t % 2 ? Math.min(c.length, 90) : c.length)] ^= 1 << rnd(8);
        same(c);
      }
      for (let i = 0; i < z.length; i += 7) same(z.subarray(0, i));
    }
    for (let t = 0; t < 3000; t++) same(Uint8Array.from({ length: 1 + rnd(300) }, () => rnd(256)));
    expect(n).toBeGreaterThan(3000);
  });

  test('展開後の上限 (辞書を含む) を超えると UserError', () => {
    const z = deflateRawSync(Buffer.alloc(W2D_EXPANDED_BYTES + 1), { level: 1 });
    expect(outcome(z, 0, EMPTY)).toBe('UserError W2D の展開後の大きさが上限を超えました。');
    const small = deflateRawSync(Buffer.alloc(100, 7));
    expect(() => inflateRaw(small, 0, new Uint8Array(10), 109)).toThrow('上限');
    expect(inflateRaw(small, 0, new Uint8Array(10), 110).bytes.length).toBe(100);
  }, 120000);
});

describe('実物の DWF・DGN', () => {
  const required = process.env.QD_REQUIRE_SAMPLES === '1';
  const names = ledger ? Object.keys(ledger.files) as string[] : [];
  const present = names.filter(n => fs.existsSync(path.join(SAMPLES, n)));
  test.runIf(present.length > 0 || required)('展開のすべての呼び出しが台帳と同じ', async () => {
    if (required) expect(present.length).toBe(names.length);
    let all = 0;
    try {
      for (const n of present) {
        const u = fs.readFileSync(path.join(SAMPLES, n)), buf = u.buffer.slice(u.byteOffset, u.byteOffset + u.byteLength) as ArrayBuffer;
        const h = crypto.createHash('sha256');
        let here = 0;
        calls.log = (line) => { here++; h.update(line + '\n'); };
        ParseWarn.reset();
        try { await (n.startsWith('dgn/') ? DgnReader : DwfReader).parse(buf, path.basename(n)); } catch (e) { h.update('parse ' + (e as Error).message); }
        expect({ n, calls: here, sha256: h.digest('hex') }).toEqual({ n, ...ledger.files[n] });
        all += here;
      }
    } finally { calls.log = null; }
    console.log(`実物 ${present.length} 件を台帳と比べた: 呼び出し ${all} 回`);
  }, 600000);
});
