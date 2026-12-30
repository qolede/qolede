// 【追加 0.10011】LAZ の展開を laz-perf 0.0.7 (C++ を Emscripten で WASM にしたもの) から rust/laszip (laz-rs 0.14、Apache-2.0) に換えた。
// - 壊れた VLR・塊の表・塊を渡しても、部品が落ちず (RuntimeError にならず) FormatError か UserError になること。
// - KERNELS_LAZ=フォルダー (; 区切り) の .laz を、同じ点の圧縮しない LAS (フォルダー/plain/名前.las、または同じフォルダーの名前.las) と
//   比べる (laz-perf が読めなかった波形つきの点形式 4・5・9・10 もここで確かめる)。凍結の laz-perf との比べは wasm-kernels-9781。
//   さらに各 .laz のバイトを乱したもの KERNELS_FUZZ 個 (既定 300) を読み、例外は FormatError・UserError だけであること。
//   見本は tests/fixtures/points/make-laz.py で作れる (リポジトリには入れない)。KERNELS_VERBOSE で laz-perf との速さを出す。
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, test } from 'vitest';
import { FormatError, UserError } from '../../src/common/errors';
import { Laszip } from '../../src/common/archive/laszip';
import { PointRead } from '../../src/app/formats/points/point-read';
import * as Ref from './ref/point-read-ts';

(globalThis as unknown as { window: unknown }).window = globalThis;
const N = Number(process.env.KERNELS_FUZZ || 300);
let seed = Number(process.env.KERNELS_SEED || 10011) >>> 0;
const rnd = (n: number) => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return n <= 0 ? 0 : Math.floor((seed / 4294967296) * n); };
const file = (b: Uint8Array, name: string) => new File([b as BlobPart], name);
const hex = (a: ArrayBufferView | null) => a ? crypto.createHash('sha256').update(new Uint8Array(a.buffer, a.byteOffset, a.byteLength)).digest('hex') : 'null';
const randBytes = (n: number) => { const u = new Uint8Array(n); for (let i = 0; i < n; i++) u[i] = rnd(256); return u; };
const known = (e: unknown) => e instanceof FormatError || e instanceof UserError;

type PS = Awaited<ReturnType<typeof PointRead.read>>;
/** LAS と LAZ で違ってよい「形式の名前」と見出しの範囲 (laz-perf の見本は LAS と LAZ で見出しの最大値の末の桁が違う) を除いた中身 */
function fp(ps: PS): string {
  if (!ps) return 'null';
  return JSON.stringify({
    n: ps.n, total: ps.total, pos: hex(ps.pos), col: hex(ps.col), inten: hex(ps.inten), cls: hex(ps.cls),
    org: ps.org, format: ps.format.replace(/^LAZ/, 'LAS'), notes: ps.notes, cs: ps.cs ?? null,
  });
}

/** 正しい laszip の VLR (点形式 3、塊 50000) */
function vlr3(): Uint8Array {
  const b = new Uint8Array(34 + 3 * 6), dv = new DataView(b.buffer);
  dv.setUint16(0, 2, true); dv.setUint8(4, 2); dv.setUint8(5, 2); dv.setUint32(12, 50000, true);
  dv.setBigInt64(16, -1n, true); dv.setBigInt64(24, -1n, true); dv.setUint16(32, 3, true);
  [[6, 20, 2], [7, 8, 2], [8, 6, 2]].forEach(([t, s, v], i) => { dv.setUint16(34 + i * 6, t, true); dv.setUint16(36 + i * 6, s, true); dv.setUint16(38 + i * 6, v, true); });
  return b;
}

describe('LAZ の展開 (rust/laszip = laz-rs)', () => {
  test('正しい VLR から記録の長さと作りを読む', async () => {
    const z = await Laszip.open(vlr3());
    expect(z.recLen).toBe(34);
    expect(z.compressor).toBe(2);
  });
  test('壊れた VLR・塊の表・塊は FormatError か UserError (部品は落ちない)', async () => {
    const bad: string[] = [];
    for (let t = 0; t < 400; t++) {
      const v = vlr3();
      if (t % 4 === 0) v.set(randBytes(1 + rnd(4)), rnd(v.length - 4));
      const vb = t % 4 === 1 ? randBytes(rnd(60)) : t % 4 === 2 ? v.subarray(0, rnd(v.length)) : v;
      try {
        const z = await Laszip.open(vb);
        try { z.table(randBytes(rnd(40))); } catch (e) { if (!known(e)) bad.push('table ' + String(e)); }
        try { z.chunk(randBytes(rnd(400)), 1 + rnd(50)); } catch (e) { if (!known(e)) bad.push('chunk ' + String(e)); }
      } catch (e) { if (!known(e)) bad.push('open ' + String(e)); }
    }
    expect(bad.slice(0, 5)).toEqual([]);
  });

  const dirs = (process.env.KERNELS_LAZ || '').split(';').filter(Boolean);
  const lazFiles = () => dirs.flatMap((d) => fs.readdirSync(d).filter((f) => /\.laz$/i.test(f)).map((f) => path.join(d, f)));
  const twin = (p: string) => {
    const d = path.dirname(p), b = path.basename(p);
    for (const c of [path.join(d, 'plain', b.replace(/\.laz$/i, '.las')), path.join(d, b.replace(/\.laz$/i, '.las')), path.join(d, b.replace(/\.laz$/i, ''))])
      if (c !== p && /\.las$/i.test(c) && fs.existsSync(c)) return c;
    return null;
  };
  test.skipIf(!dirs.length)('実物の .laz と同じ点の LAS が同じ点群になる (KERNELS_LAZ)', async () => {
    let n = 0;
    for (const p of lazFiles()) {
      const t = twin(p);
      if (!t) continue;
      const u = new Uint8Array(fs.readFileSync(p)), w = new Uint8Array(fs.readFileSync(t));
      for (const cap of [undefined, 1000, 37]) {
        const run = async (b: Uint8Array, nm: string) => { try { return fp(await PointRead.read(file(b, nm), { cap })); } catch (e) { return 'ERR ' + (e as Error).message; } };
        const a = await run(u, path.basename(p)), b = await run(w, path.basename(t));
        expect({ p, cap, a }).toEqual({ p, cap, a: b });
      }
      n++;
    }
    expect(n).toBeGreaterThan(0);
  }, 600000);
  test.skipIf(!dirs.length)('実物の .laz を乱したもの (KERNELS_LAZ)', async () => {
    const files = lazFiles(), bad: string[] = [];
    let ok = 0, err = 0;
    for (let t = 0; t < N; t++) {
      const p = files[t % files.length], u = new Uint8Array(fs.readFileSync(p));
      const k = rnd(4), dataOff = new DataView(u.buffer).getUint32(96, true);
      let v: Uint8Array;
      if (k === 0) v = u.subarray(0, dataOff + rnd(u.length - dataOff));                         // 途中で切れた
      else if (k === 1) { v = u.slice(); for (let i = 0; i < 1 + rnd(8); i++) v[dataOff + rnd(v.length - dataOff)] = rnd(256); }   // 点の記録を乱す
      else if (k === 2) { v = u.slice(); new DataView(v.buffer).setBigInt64(dataOff, BigInt(rnd(v.length + 100)), true); }   // 塊の表の位置
      else { v = u.slice(); const at = Math.max(dataOff, v.length - 40) + rnd(40); if (at < v.length) v[at] = rnd(256); }   // 塊の表の中身
      try { await PointRead.read(file(v, 'a.laz'), { cap: [undefined, 500][rnd(2)] }); ok++; }
      catch (e) { if (known(e)) err++; else bad.push(path.basename(p) + ' ' + k + ' ' + String(e)); }
    }
    if (process.env.KERNELS_VERBOSE) console.log({ ok, err });
    expect(bad.slice(0, 5)).toEqual([]);
  }, 600000);
  test.skipIf(!dirs.length || !process.env.KERNELS_VERBOSE)('速さ (laz-perf と比べる)', async () => {
    for (const p of lazFiles()) {
      const u = new Uint8Array(fs.readFileSync(p));
      if (u.length < 1e6) continue;
      const time = async (f: () => Promise<unknown>) => { await f().catch(() => 0); const t0 = performance.now(); for (let i = 0; i < 3; i++) await f().catch(() => 0); return (performance.now() - t0) / 3; };
      const a = await time(() => PointRead.read(file(u, 'a.laz'), {})), b = await time(() => Ref.PointRead.read(file(u, 'a.laz'), {}));
      console.log(path.basename(p), (u.length / 1e6).toFixed(1) + ' MB', 'laz-rs ' + a.toFixed(0) + ' ms', 'laz-perf ' + b.toFixed(0) + ' ms');
    }
  }, 600000);
});
