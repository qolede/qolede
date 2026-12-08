// 【追加 0.1599】rust/kernels (WebAssembly) の JPEG の復号が、0.1598 までの TypeScript (tests/unit/ref/jpeg-decode-ts.ts に凍結) と
// 同じ絵・同じ知らせ・同じ断る理由を返すことを、libjpeg-turbo の試験の画像 (取れないときは飛ばす)・小さな可逆 JPEG・壊した入力で確かめる。
// 手元の見本: KERNELS_JPEG=<フォルダー> の *.jpg もすべて比べる。回数は KERNELS_FUZZ (既定 1500)。
import { describe, expect, test } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { decodeJpeg } from '../../src/app/formats/image/jpeg-decode';
import { decodeJpeg as decodeTs } from './ref/jpeg-decode-ts';

const N = Number(process.env.KERNELS_FUZZ || 1500);
let seed = 1599;
const rnd = (n: number) => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed % n; };
const run = (f: () => ReturnType<typeof decodeJpeg>) => {
  try {
    const r = f();
    return { w: r.width, h: r.height, nc: r.components, p: r.precision, m: r.maxval, cs: r.colorSpace, warn: r.warnings,
      ty: r.data.constructor.name, data: Buffer.from(r.data.buffer, r.data.byteOffset, r.data.byteLength).toString('base64') };
  } catch (e) { return { err: (e as Error).constructor.name + ': ' + (e as Error).message }; }
};
const same = (b: Uint8Array, max = Infinity) => expect(run(() => decodeJpeg(b, max))).toEqual(run(() => decodeTs(b, max)));

// 可逆 (SOF3) の 1 成分・予測 1 の小さな書き手 (区分 0〜16 に 5 ビットの符号)
function lossless(w: number, h: number, prec: number, px: (x: number, y: number) => number): Uint8Array {
  const out = [0xFF, 0xD8];
  const seg = (m: number, b: number[]) => out.push(0xFF, m, (b.length + 2) >> 8, (b.length + 2) & 255, ...b);
  seg(0xC3, [prec, h >> 8, h & 255, w >> 8, w & 255, 1, 1, 0x11, 0]);
  const counts = new Array(16).fill(0); counts[4] = 17;
  seg(0xC4, [0, ...counts, ...Array.from({ length: 17 }, (_, i) => i)]);
  seg(0xDA, [1, 1, 0, 1, 0, 0]);
  let acc = 0, n = 0;
  const put = (v: number, len: number) => { for (let i = len - 1; i >= 0; i--) { acc = (acc << 1) | ((v >> i) & 1); if (++n === 8) { out.push(acc); if (acc === 0xFF) out.push(0); acc = 0; n = 0; } } };
  const mask = (1 << prec) - 1, at = (x: number, y: number) => px(x, y) & mask;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const p = y === 0 ? (x === 0 ? 1 << (prec - 1) : at(x - 1, 0)) : (x === 0 ? at(0, y - 1) : at(x - 1, y));
    let d = (at(x, y) - p) & 0xFFFF; if (d >= 32768) d -= 65536;
    if (d === -32768) { put(16, 5); continue; }
    const a = Math.abs(d), s = a ? 32 - Math.clz32(a) : 0;
    put(s, 5); if (s) put(d < 0 ? d + (1 << s) - 1 : d, s);
  }
  if (n) put(0x7F, 8 - n);
  out.push(0xFF, 0xD9);
  return new Uint8Array(out);
}

const BASE = 'https://raw.githubusercontent.com/libjpeg-turbo/libjpeg-turbo/3.1.x/testimages/';
async function get(name: string): Promise<Uint8Array | null> {
  try { const r = await fetch(BASE + name, { signal: AbortSignal.timeout(8000) }); return r.ok ? new Uint8Array(await r.arrayBuffer()) : null; } catch { return null; }
}

describe('JPEG の復号 (WebAssembly と TypeScript)', async () => {
  const names = ['testimgari.jpg', 'testimgint.jpg', 'testorig.jpg', 'testorig12.jpg', 'testimgcrop.jpg'];
  const net = (await Promise.all(names.map(get))).filter((b): b is Uint8Array => !!b);
  const mine = [lossless(17, 9, 8, (x, y) => x * 13 + y * 7), lossless(5, 4, 16, (x, y) => (x * 40961 + y * 7919) & 0xFFFF), lossless(3, 3, 12, (x, y) => x * 1000 + y)];
  const dir = process.env.KERNELS_JPEG;
  const local = dir ? fs.readdirSync(dir).filter(f => /\.jpe?g$/i.test(f)).map(f => new Uint8Array(fs.readFileSync(path.join(dir, f)))) : [];
  const all = [...net, ...mine, ...local];

  test('そのままの画像', () => { for (const b of all) same(b); });
  test('大きさの上限', () => { for (const b of all) { same(b, 1); same(b, 64); } });
  test('切った・壊した・でたらめ', () => {
    for (let it = 0; it < N; it++) {
      const b = all[it % all.length];
      let c: Uint8Array;
      const k = rnd(10);
      if (k < 3) c = b.subarray(0, rnd(b.length + 1));
      else if (k < 9) { c = b.slice(); for (let i = 0, m = 1 + rnd(8); i < m; i++) c[rnd(c.length)] = rnd(2) ? rnd(256) : 0xFF; }
      else { c = new Uint8Array(rnd(400)); for (let i = 0; i < c.length; i++) c[i] = rnd(256); if (c.length > 2) { c[0] = 0xFF; c[1] = 0xD8; } }
      same(c, 2048 * 2048);
    }
  }, 600000);
});
