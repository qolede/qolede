// 【追加 0.1600】rust/kernels (WebAssembly) の JWC の見出し・記録の読み取りが、0.1599 までの TypeScript (tests/unit/ref/jwc-ts.ts に凍結) と
// 同じ見出し・同じ記録・同じ例外 (種類と知らせ) を返すことを、組み立てた JWC・見本・それを壊したもので確かめる。
// 手元の見本: KERNELS_JWC=<フォルダー> の *.jwc もすべて比べる (ezjww の jwc_samples/generated など)。回数は KERNELS_FUZZ (既定 1500)。
import { describe, expect, test } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { JwcReader } from './ref/jwc-9902-ts';   // 【変更 0.9942】部品の jwc_read を呼ぶ 0.9941 の読み (本体は jwc_doc.rs)
import { JwcReader as JwcTs } from './ref/jwc-ts';
import { makeJwc } from './jwc-make';
import { jwcChanged } from './jwc-changed';   // 【追加 0.12861】

const N = Number(process.env.KERNELS_FUZZ || 1500);
let seed = 1600;
const rnd = (n: number) => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed % n; };
const run = (R: typeof JwcReader, u8: Uint8Array, stage: 0 | 1) => {
  try {
    const h = R.readHeader(u8);
    return stage ? { h, r: R.readRecords(u8, h) } : { h };
  } catch (e) { return { err: (e as Error).constructor.name + ': ' + (e as Error).message }; }
};
// 【変更 0.12861】文字列の番地の基 (referenceBase) は段 × 16 + 位置にしたので、前の値 (段 × 65536 + 位置) を直して比べる
const linear = (r: ReturnType<typeof run>) => { if ('h' in r && r.h) { const h = r.h as unknown as { referenceBase: number }; h.referenceBase = (h.referenceBase >>> 16) * 16 + (h.referenceBase & 0xFFFF); } return r; };
const same = (u8: Uint8Array) => { if (jwcChanged(u8)) return; for (const st of [0, 1] as const) expect(run(JwcReader, u8, st)).toEqual(linear(run(JwcTs as unknown as typeof JwcReader, u8, st))); };

describe('JWC の読み取り (WebAssembly と TypeScript)', () => {
  const made = [
    makeJwc(),
    makeJwc({
      lines: [[10, 20, 300, 200, 1, 2, 0x01], [0, 0, 518, 366, 0x12, 5, 0x23], [0, 0, 10, 0, 11, 1, 0], [0, 4, 10, 4, 0x23, 1, 0]],
      arcs: [{ c: [259, 183], r: 50, fl: 10000, s: 0, e: 0, t: 0 }, { c: [100, 100], r: 20, fl: 10000, s: 30, e: 120, t: 15 },
        { c: [200, 100], r: 30, fl: 5000, s: 10, e: 200, t: 30 }, { c: [300, 100], r: 10, fl: 20000, s: 0, e: 360, t: 0 },
        { c: [400, 100], r: 15, fl: 10000, s: -30, e: 400, t: 0 }],
      texts: [{ s: [50, 50], e: [80, 60], preset: 3, layer: 0x02, bytes: [0x41, 0x42, 0x83, 0x41] }, { s: [60, 70], e: [90, 70], preset: 0, layer: 0x02, bytes: [0x31, 0x0D, 0x0A, 0x33] },
        { s: [1, 1], e: [1, 1], preset: 1, layer: 0, bytes: [] }],
      points: [[5, 6, 0x01, 3]], temps: [[7, 8, 0x10], [9, 10, 0x21]], paper: 2, write: 0x12, hiddenLayer: 3, layerName: [1, 'WALL']
    }),
    makeJwc({ lines: [[0, 0, 10, 0, 0x1A, 1, 0]] }), makeJwc({ lines: [[1, 2, 3, 4, 1, 10, 0]] }), makeJwc({ texts: [{ s: [1, 1], e: [5, 1], preset: 1, layer: 0, bytes: [] }] }),
  ];
  // 2,389 バイトの見出し (縮尺が u16)
  const a = made[1], b = new Uint8Array(a.length - 32);
  b.set(a.subarray(0, 1797)); b[22] = 0x2E;
  for (let g = 0; g < 16; g++) new DataView(b.buffer).setUint16(1797 + 2 * g, g * 7, true);
  b.set(a.subarray(1797 + 64), 1797 + 32);
  made.push(b);
  const dir = process.env.KERNELS_JWC;
  const local = dir ? fs.readdirSync(dir).filter(f => /\.jwc$/i.test(f)).map(f => new Uint8Array(fs.readFileSync(path.join(dir, f)))) : [];
  const all = [...made, ...local];

  test('そのままの図面', () => { for (const u8 of all) same(u8); });
  test('切った・壊した・見出しの CSV を書き換えた', () => {
    const kinds: Record<string, number> = new Proxy({}, { get: (t: Record<string, number>, k: string) => t[k] ?? 0 }) as Record<string, number>;
    const csvChars = '0123456789,:.-+eEaAfFxX infINFnan';
    for (let it = 0; it < N; it++) {
      const src = all[it % all.length];
      let c: Uint8Array;
      const k = rnd(10);
      if (k < 2) c = src.subarray(0, rnd(src.length + 1));
      else if (k < 5) { c = src.slice(); for (let i = 0, m = 1 + rnd(6); i < m; i++) c[rnd(c.length)] = rnd(256); }
      else if (k < 8) {
        // 見出しの CSV (200〜798) を 1〜4 文字書き換える
        c = src.slice(); for (let i = 0, m = 1 + rnd(4); i < m; i++) c[200 + rnd(599)] = rnd(4) ? csvChars.charCodeAt(rnd(csvChars.length)) : rnd(2) ? 0 : rnd(256);
      } else {
        // 記録の中 (見出しのあと) の数を書き換える
        c = src.slice(); const from = Math.min(2389, c.length - 1);
        for (let i = 0, m = 1 + rnd(4); i < m; i++) c[from + rnd(c.length - from)] = [0, 0xFF, 0x7F, 0x80, 10, 11, 16, 20][rnd(8)];
      }
      same(c);
      const r = run(JwcReader, c, 1); kinds['err' in r ? String(r.err).replace(/[0-9]+/g, '#').slice(0, 60) : 'ok']++;
    }
    if (process.env.KERNELS_SHOW) console.log(kinds);
    expect(kinds.ok).toBeGreaterThan(N / 20);   // 読めるものも十分に混ざる
  }, 600000);
});
