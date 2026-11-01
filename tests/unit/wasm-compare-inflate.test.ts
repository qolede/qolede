// 【追加 0.594】inflate の Rust 版 (コミットされた pack) と TypeScript 版を同じ入力に通し、結果がバイト単位で同じことを確かめる。
// 実物は ../samples の DWF・DGN (repo の外)。無ければ飛ばす。QD_REQUIRE_SAMPLES=1 なら失敗にする。
import fs from 'node:fs';
import path from 'node:path';
import { constants, deflateRawSync, gunzipSync } from 'node:zlib';
import { afterEach, describe, expect, test } from 'vitest';
import { W2D_EXPANDED_BYTES } from '../../src/common/limits';
import { DgnReader, DwfReader, ParseWarn } from '../../src/cad-engine/index';
import { Expanded, inflateRawTs, InflateEngine, useInflateEngine } from '../../src/cad-engine/11-dwf-inflate';
import { inflateEngineFromWasm, prepareInflate } from '../../src/cad-engine/11-dwf-inflate-wasm';

const packFile = path.resolve(__dirname, '../../src/vendor/packs/qd-inflate-pack.b64');
const pack = fs.readFileSync(packFile, 'utf8').trim();
const wasmBytes = gunzipSync(Buffer.from(pack, 'base64'));
const SAMPLES = path.resolve(__dirname, '../../../samples');
const EMPTY = new Uint8Array(0);

type Outcome = { ok: true; hex: Buffer; consumed: number } | { ok: false; kind: string; message: string };
const run = (f: () => Expanded | null): Outcome => {
  try {
    const r = f()!;
    return { ok: true, hex: Buffer.from(r.bytes), consumed: r.consumed };
  } catch (e) {
    return { ok: false, kind: (e as Error).constructor.name, message: (e as Error).message };
  }
};
const same = (a: Outcome, b: Outcome) => a.ok === b.ok && (a.ok ? a.hex.equals((b as typeof a).hex) && a.consumed === (b as typeof a).consumed : a.kind === (b as any).kind && a.message === (b as any).message);

afterEach(() => useInflateEngine(null));

describe('Rust の inflate と TypeScript の inflate', () => {
  const text = Buffer.from('(Layer 1 abc)'.repeat(2000) + Array.from({ length: 30000 }, (_, i) => (i * 7919) % 251).join(','));
  const rand = Buffer.alloc(100000);
  for (let i = 0, s = 1; i < rand.length; i++) { s = (s * 1664525 + 1013904223) >>> 0; rand[i] = s >>> 24; }

  test('作った流れ (無圧縮・固定・動的・辞書つき・途中から・後ろにごみ)', async () => {
    const w = (await inflateEngineFromWasm(wasmBytes))!;
    const opts = [{ level: 0 }, { level: 1 }, { level: 6 }, { level: 9 }, { strategy: constants.Z_FIXED }, { strategy: constants.Z_HUFFMAN_ONLY }, { strategy: constants.Z_RLE }, { level: 9, memLevel: 1 }];
    let n = 0;
    for (const src of [text, rand, Buffer.alloc(0), Buffer.from('a')]) {
      for (const o of opts) {
        const z = deflateRawSync(src, o);
        for (const input of [z, Buffer.concat([Buffer.from([1, 2, 3]), z, Buffer.from([0x7d, 0x41])])]) {
          const start = input === z ? 0 : 3;
          const a = run(() => inflateRawTs(input, start, EMPTY)), b = run(() => w(input, start, EMPTY));
          expect(a.ok && a.hex.equals(src)).toBe(true);
          expect(same(a, b)).toBe(true);
          n++;
        }
      }
    }
    const dict = text.subarray(0, 32768);
    const zd = deflateRawSync(text, { dictionary: dict, level: 9 });
    expect(same(run(() => inflateRawTs(zd, 0, dict)), run(() => w(zd, 0, dict)))).toBe(true);
    expect(n).toBe(64);
  });

  test('壊れた入力 (1 ビット反転・切り詰め・でたらめ) でも、結果か同じ例外になる', async () => {
    const w = (await inflateEngineFromWasm(wasmBytes))!;
    const z = deflateRawSync(text.subarray(0, 20000), { level: 9 }), zf = deflateRawSync(text.subarray(0, 2000), { strategy: constants.Z_FIXED });
    let s = 12345;
    const rnd = (k: number) => (s = (s * 1103515245 + 12345) & 0x7fffffff) % k;
    const tally = { ok: 0, ng: 0 };
    const check = (c: Uint8Array) => {
      const a = run(() => inflateRawTs(c, 0, EMPTY)), b = run(() => w(c, 0, EMPTY));
      if (!same(a, b)) throw new Error('違う: ' + Buffer.from(c.subarray(0, 64)).toString('hex') + ' TS=' + JSON.stringify(a.ok ? a.consumed : a) + ' Rust=' + JSON.stringify(b.ok ? b.consumed : b));
      if (a.ok) tally.ok++; else tally.ng++;
    };
    for (const src of [z, zf]) {
      for (let t = 0; t < 4000; t++) {
        const c = Uint8Array.from(src);
        // 表のある頭の方を多めに壊す
        for (let k = 1 + rnd(3); k > 0; k--) c[rnd(t % 2 ? Math.min(c.length, 90) : c.length)] ^= 1 << rnd(8);
        check(c);
      }
      for (let i = 0; i < src.length; i += 7) check(src.subarray(0, i));
    }
    for (let t = 0; t < 4000; t++) check(Uint8Array.from({ length: 1 + rnd(300) }, () => rnd(256)));
    expect(tally.ok).toBeGreaterThan(0);
    expect(tally.ng).toBeGreaterThan(1000);
  });

  test('展開後の上限を超えると同じ例外になる', async () => {
    const w = (await inflateEngineFromWasm(wasmBytes))!;
    const z = deflateRawSync(Buffer.alloc(W2D_EXPANDED_BYTES + 1), { level: 1 });
    const a = run(() => inflateRawTs(z, 0, EMPTY)), b = run(() => w(z, 0, EMPTY));
    expect(a).toMatchObject({ ok: false, kind: 'UserError' });
    expect(same(a, b)).toBe(true);
  }, 120000);

  test('pack を展開して差し替えられ、読めない pack では TypeScript の版のまま', async () => {
    const z = deflateRawSync(text);
    const { inflateRaw } = await import('../../src/cad-engine/11-dwf-inflate');
    await prepareInflate(pack);
    expect(Buffer.from(inflateRaw(z, 0, EMPTY).bytes).equals(text)).toBe(true);
    useInflateEngine(null);
    const warn = console.warn;
    console.warn = () => {};
    try { await prepareInflate('AAAA'); } finally { console.warn = warn; }
    expect(Buffer.from(inflateRaw(z, 0, EMPTY).bytes).equals(text)).toBe(true);
  });
});

// 図面全体の結果を比べられる形にする。関数は落ち、数値・文字はそのまま残る
const snapshot = (doc: any) => JSON.stringify({ doc, warn: ParseWarn.snapshot() }, (_k, v) => (typeof v === 'number' && !Number.isFinite(v) ? String(v) : v));

describe('実物の DWF・DGN', () => {
  const list = (dir: string, ext: string) => {
    const d = path.join(SAMPLES, dir);
    return fs.existsSync(d) ? fs.readdirSync(d).filter(f => f.toLowerCase().endsWith(ext)).map(f => path.join(d, f)) : [];
  };
  const files = [...list('dwf', '.dwf'), ...list('dgn', '.dgn')];
  const required = process.env.QD_REQUIRE_SAMPLES === '1';
  test.runIf(files.length > 0 || required)('展開のすべての呼び出しと、図面の全体が同じ', async () => {
    if (required) expect(files.length).toBe(39);
    const w = (await inflateEngineFromWasm(wasmBytes))!;
    let calls = 0, bytes = 0, withInflate = 0;
    for (const f of files) {
      const u = fs.readFileSync(f), buf = u.buffer.slice(u.byteOffset, u.byteOffset + u.byteLength) as ArrayBuffer;
      const R = f.toLowerCase().endsWith('.dgn') ? DgnReader : DwfReader;
      const parse = async () => { ParseWarn.reset(); try { return snapshot(await R.parse(buf.slice(0), path.basename(f))); } catch (e) { return 'ERR ' + (e as Error).message; } };
      useInflateEngine(null);
      const ts = await parse();
      let here = 0;
      const both: InflateEngine = (input, start, prefix) => {
        const a = run(() => inflateRawTs(input, start, prefix)), b = run(() => w(input, start, prefix));
        if (!same(a, b)) throw new Error('展開の結果が違う: ' + path.basename(f) + ' 呼び出し ' + here);
        here++; if (a.ok) bytes += a.hex.length;
        return w(input, start, prefix);
      };
      useInflateEngine(both);
      const rs = await parse();
      if (ts !== rs) throw new Error('図面が違う: ' + path.basename(f));
      expect(ts.startsWith('ERR ')).toBe(false);
      calls += here; if (here) withInflate++;
    }
    console.log(`実物 ${files.length} 件を試した: inflate を使う図面 ${withInflate} 件、呼び出し ${calls} 回、展開 ${bytes.toLocaleString()} バイト`);
    expect(calls).toBeGreaterThan(0);
  }, 600000);
});
