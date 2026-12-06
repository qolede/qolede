// 【追加 0.594】inflate の Rust 版 (コミットされた pack) の試験。
// 【変更 0.876】TypeScript の版を消したので、0.875 までの TypeScript の版の出力を記録した台帳 (tests/fixtures/inflate-ledger.json) と比べる。
// 実物は ../samples の DWF・DGN (repo の外)。無ければ飛ばす。QD_REQUIRE_SAMPLES=1 なら失敗にする。
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { constants, deflateRawSync, gunzipSync } from 'node:zlib';
import { describe, expect, test } from 'vitest';
import { W2D_EXPANDED_BYTES } from '../../src/common/limits';
import { DgnReader, DwfReader, ParseWarn } from '../../src/cad-engine/index';
import { inflateRaw, useInflateEngine } from '../../src/cad-engine/inflate';
import { inflateEngineFromWasm, prepareInflate } from '../../src/cad-engine/inflate-wasm';

const pack = fs.readFileSync(path.resolve(__dirname, '../../src/vendor/packs/qd-inflate-pack.b64'), 'utf8').trim();
const wasmBytes = gunzipSync(Buffer.from(pack, 'base64'));
// 【変更 0.910】台帳 (tests/fixtures/inflate-ledger.json) はリポジトリに入れない。手元にあるときだけ比べる
const LEDGER = path.resolve(__dirname, '../fixtures/inflate-ledger.json');
const ledger = fs.existsSync(LEDGER) ? JSON.parse(fs.readFileSync(LEDGER, 'utf8')) : null;
const SAMPLES = path.resolve(__dirname, '../../../samples');
const EMPTY = new Uint8Array(0);
const sha = (b: Uint8Array) => crypto.createHash('sha256').update(b).digest('hex');
// 台帳と同じ形の 1 行 (結果か例外)
const outcome = (input: Uint8Array, start: number, prefix: Uint8Array) => {
  try { const r = inflateRaw(input, start, prefix); return 'ok ' + r.consumed + ' ' + sha(r.bytes); } catch (e) { return (e as Error).constructor.name + ' ' + (e as Error).message; }
};

// 【変更 0.1151】台帳が要るのは「壊れた入力」の 1 件だけ。0.910 から台帳が無いと 6 件とも飛んでいた (取り出したばかりの作業ツリーでは
// 本番の inflate (WASM) の単体試験が 1 件も走らなかった)
describe('inflate (WASM)', () => {
  const text = Buffer.from('(Layer 1 abc)'.repeat(2000) + Array.from({ length: 30000 }, (_, i) => (i * 7919) % 251).join(','));
  const rand = Buffer.alloc(100000);
  for (let i = 0, s = 1; i < rand.length; i++) { s = (s * 1664525 + 1013904223) >>> 0; rand[i] = s >>> 24; }

  test('作った流れ (無圧縮・固定・動的・辞書つき・途中から・後ろにごみ) が元に戻る', () => {
    const opts = [{ level: 0 }, { level: 1 }, { level: 6 }, { level: 9 }, { strategy: constants.Z_FIXED }, { strategy: constants.Z_HUFFMAN_ONLY }, { strategy: constants.Z_RLE }, { level: 9, memLevel: 1 }];
    for (const src of [text, rand, Buffer.alloc(0), Buffer.from('a')]) {
      for (const o of opts) {
        const z = deflateRawSync(src, o);
        const r = inflateRaw(Buffer.concat([Buffer.from([1, 2, 3]), z, Buffer.from([0x7d, 0x41])]), 3, EMPTY);
        expect(Buffer.from(r.bytes).equals(src)).toBe(true);
        expect(r.consumed).toBe(z.length);
      }
    }
    const dict = text.subarray(0, 32768);
    expect(Buffer.from(inflateRaw(deflateRawSync(text, { dictionary: dict, level: 9 }), 0, dict).bytes).equals(text)).toBe(true);
  });

  test.skipIf(!ledger)('壊れた入力 (1 ビット反転・切り詰め・でたらめ) の結果と例外が台帳と同じ', () => {
    let s = 12345;
    const rnd = (k: number) => (s = (s * 1103515245 + 12345) & 0x7fffffff) % k;
    const h = crypto.createHash('sha256');
    for (const b64 of ledger.fuzzBase as string[]) {
      const z = Buffer.from(b64, 'base64');
      for (let t = 0; t < 3000; t++) {
        const c = Uint8Array.from(z);
        for (let k = 1 + rnd(3); k > 0; k--) c[rnd(t % 2 ? Math.min(c.length, 90) : c.length)] ^= 1 << rnd(8);
        h.update(outcome(c, 0, EMPTY) + '\n');
      }
      for (let i = 0; i < z.length; i += 7) h.update(outcome(z.subarray(0, i), 0, EMPTY) + '\n');
    }
    for (let t = 0; t < 3000; t++) h.update(outcome(Uint8Array.from({ length: 1 + rnd(300) }, () => rnd(256)), 0, EMPTY) + '\n');
    expect(h.digest('hex')).toBe(ledger.fuzz);
  });

  test('展開後の上限を超えると UserError', () => {
    const z = deflateRawSync(Buffer.alloc(W2D_EXPANDED_BYTES + 1), { level: 1 });
    expect(outcome(z, 0, EMPTY)).toBe('UserError W2D の展開後の大きさが上限を超えました。');
  }, 120000);

  test('pack を読めないとき・メモリが足りないときは分かりやすい例外', async () => {
    const z = deflateRawSync(text);
    useInflateEngine(null);
    const warn = console.warn;
    console.warn = () => {};
    try { expect(await prepareInflate('AAAA')).toBe(false); } finally { console.warn = warn; }
    expect(outcome(z, 0, EMPTY)).toBe('UserError DWF・DGN の展開に使う部品 (WASM) を読み込めませんでした。');
    useInflateEngine(() => null);
    expect(outcome(z, 0, EMPTY)).toBe('UserError DWF・DGN の展開に使うメモリが足りません。');
    expect(await prepareInflate(pack)).toBe(true);
    expect(Buffer.from(inflateRaw(z, 0, EMPTY).bytes).equals(text)).toBe(true);
  });

  test('Rust から作り直した wasm と、pack の中身が同じ (docs/wasm.txt の SHA-256)', () => {
    const line = fs.readFileSync(path.resolve(__dirname, '../../docs/wasm.txt'), 'utf8').split('\n').find(l => l.startsWith('inflate '))!;
    expect(line.split(' ')[3]).toBe(sha(wasmBytes));
  });
});

describe('実物の DWF・DGN', () => {
  const required = process.env.QD_REQUIRE_SAMPLES === '1';
  const names = ledger ? Object.keys(ledger.files) as string[] : [];   // 【変更 0.910】台帳が無ければ 0 件
  const present = names.filter(n => fs.existsSync(path.join(SAMPLES, n)));
  test.runIf(present.length > 0 || required)('展開のすべての呼び出しが台帳と同じ', async () => {
    if (required) expect(present.length).toBe(names.length);
    const w = (await inflateEngineFromWasm(wasmBytes))!;
    let calls = 0;
    for (const n of present) {
      const u = fs.readFileSync(path.join(SAMPLES, n)), buf = u.buffer.slice(u.byteOffset, u.byteOffset + u.byteLength) as ArrayBuffer;
      const h = crypto.createHash('sha256');
      let here = 0;
      // 呼び出しごとに WASM の結果 (または例外) を台帳と同じ形で記録してから、読み取りに返す
      useInflateEngine((input, start, prefix) => {
        here++;
        try { const r = w(input, start, prefix)!; h.update('ok ' + r.consumed + ' ' + sha(r.bytes) + '\n'); return r; } catch (e) { h.update((e as Error).constructor.name + ' ' + (e as Error).message + '\n'); throw e; }
      });
      ParseWarn.reset();
      try { await (n.startsWith('dgn/') ? DgnReader : DwfReader).parse(buf, path.basename(n)); } catch (e) { h.update('parse ' + (e as Error).message); }
      expect({ n, calls: here, sha256: h.digest('hex') }).toEqual({ n, ...ledger.files[n] });
      calls += here;
    }
    console.log(`実物 ${present.length} 件を台帳と比べた: 呼び出し ${calls} 回`);
  }, 600000);
});
