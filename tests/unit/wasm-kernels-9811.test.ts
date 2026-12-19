// 【追加 0.9811】JWK の見出しと記録の読み (rust/kernels/src/jwk.rs) を、0.9810 までの TypeScript (tests/unit/ref/jwk-ts.ts) と比べる。
// 乱した JWK (署名・見出しの区切り・CSV の数の書き方・上限・記録の値 (NaN・無限・0 の半径と扁平率・角度)・文字の番地と置き場・切れたもの)
// で、見出し・記録・断る理由・飛ばした記録の知らせ・図面にした結果が同じかを見る。回数は KERNELS_FUZZ (既定 3000)、種は KERNELS_SEED。
// KERNELS_JWK=フォルダーで実物の .jwk も比べる。
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { JwkReader } from '../../src/cad-engine/jwk';
import { ParseWarn } from '../../src/cad-engine/model';
import * as Ref from './ref/jwk-ts';

const N = Number(process.env.KERNELS_FUZZ || 3000);
let seed = Number(process.env.KERNELS_SEED || 9811) >>> 0;
const rnd = (n: number) => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return n <= 0 ? 0 : Math.floor((seed / 4294967296) * n); };
const pick = <T>(a: T[]): T => a[rnd(a.length)]!;
const cc = (s: string) => Array.from(s, c => c.charCodeAt(0) & 255);
const F = () => pick([0, 1.5, -100, 1800, 600.25, NaN, Infinity, -Infinity, 1e-30, 3.4e38, rnd(10000) - 5000]);
const f32 = (...v: number[]) => { const b = new Uint8Array(4 * v.length); const dv = new DataView(b.buffer); v.forEach((x, i) => dv.setFloat32(4 * i, x, true)); return [...b]; };
const i32 = (...v: number[]) => { const b = new Uint8Array(4 * v.length); const dv = new DataView(b.buffer); v.forEach((x, i) => dv.setInt32(4 * i, x | 0, true)); return [...b]; };
const u16 = (v: number) => [v & 255, (v >> 8) & 255];
const ANG = () => Math.round(pick([0, 90, 283.5, 360, -360, 720, 359.99999, 0.00001, -45, 1e4, rnd(720) - 360]) * 65536);
function jwk(): Uint8Array {
  const nl = rnd(4), na = rnd(4), np = rnd(3), nt = rnd(4);
  const L = Array.from({ length: nl }, () => [...f32(F(), F(), F(), F()), rnd(256), rnd(256), rnd(256), 0, ...u16(rnd(65536))]);
  const A = Array.from({ length: na }, () => [...f32(F(), F(), pick([F(), 0, -1, 50])), ...u16(pick([10000, 0, 5000, rnd(65536)])), ...i32(ANG(), ANG(), ANG()), rnd(256), rnd(256), rnd(256), 0, ...u16(rnd(65536))]);
  const P = Array.from({ length: np }, () => [...f32(F(), F()), rnd(256), rnd(256), ...u16(rnd(65536))]);
  const pool: number[] = [];
  const T: number[] = [];
  const strs = [cc('ABC'), [0x82, 0x60, 0x82, 0x61], [], cc('x'.repeat(rnd(3) ? 3 : 5000)), [0x81, 0x40, 0xff]];
  const base = 0x40000000;
  for (let i = 0; i < nt; i++) {
    const ref = rnd(5) === 0 ? rnd(2 ** 32) : base + pool.length + (rnd(6) === 0 ? 1000 : 0);
    T.push(...f32(F(), F(), F(), F()), ...i32(ref >>> 0 | 0), rnd(12), rnd(256), 2, 0);
    pool.push(...pick(strs), ...(rnd(5) ? [0] : []));
  }
  const head = new Array(400).fill(0x20);
  head.splice(0, 40, ...cc('jw_cad(c)sym' + '.'.repeat(27) + '\0'));
  for (let i = 40; i < 104; i++) head[i] = 0;
  head.splice(40, 10, ...pick([cc('name  '), [0x89, 0x9f, 0x93, 0xfc], [0x20, 0x82, 0x60, 0x20], []]));
  head.splice(72, 6, ...pick([cc('1/30'), cc(' x '), []]));
  head[199] = 0x0A; head[399] = 0x0A;
  const num = (v: number) => rnd(4) ? String(v) : pick([String(v), String(v), ' ' + v + ' ', v + '.0', v + 'e0', '+' + v, '-' + v, v ? '0' + v : '-0', '', '1.5', 'x', '1 2', '1e400', '.', v + '.']);
  let fields = [num(nl), num(na), num(np), num(nt), '4.000000', '4.000000', '0.048889', num(pool.length), rnd(2) ? '100' : pick(['100', '0', '-5', '1e999', '30.5', '', 'abc', ' 50 '])];
  if (rnd(10) === 0) fields = fields.slice(0, rnd(9));
  const csv = cc(fields.join(pick([',', ',', ', '])));
  head.splice(200, Math.min(csv.length, 199), ...csv.slice(0, 199));
  if (200 + csv.length < 399 && rnd(4)) head[200 + csv.length] = 0;
  if (rnd(20) === 0) head[pick([199, 399])] = 0x20;
  if (rnd(30) === 0) head[3] = 0x41;
  let b = [...head, ...L.flat(), ...A.flat(), ...P.flat(), ...T, ...pool, ...(rnd(4) === 0 ? Array.from({ length: rnd(40) }, () => rnd(256)) : [])];
  if (rnd(10) === 0) b = b.slice(0, rnd(b.length + 1));
  return Uint8Array.from(b);
}
const run = <T>(f: () => T) => { try { return { ok: f() }; } catch (e) { return { err: (e as Error).constructor.name + ': ' + (e as Error).message }; } };
const runA = async <T>(f: () => Promise<T>) => { try { return { ok: await f() }; } catch (e) { return { err: (e as Error).constructor.name + ': ' + (e as Error).message }; } };
const docOf = (d: any) => ({ v: d.header().variables, e: d.entities().map((x: any) => JSON.stringify(x)) });
afterEach(() => vi.restoreAllMocks());

describe('JWK の読み (jwk.rs)', () => {
  test(`乱した JWK ${N} 個`, async () => {
    const seen: string[][] = [];
    vi.spyOn(ParseWarn, 'skip').mockImplementation((w: string, e: unknown) => { seen.push([w, String(e)]); });
    let ok = 0, recs = 0;
    for (let i = 0; i < N; i++) {
      const u = jwk();
      seen.length = 0;
      const g = run(() => { const h = JwkReader.readHeader(u); return { h, r: JwkReader.readRecords(u, h) }; }); const gw = seen.splice(0);
      const r = run(() => { const h = Ref.JwkReader.readHeader(u); return { h, r: Ref.JwkReader.readRecords(u, h) }; }); const rw = seen.splice(0);
      expect(g, 'i=' + i + ' ' + Buffer.from(u.subarray(200, 260)).toString('latin1')).toStrictEqual(r);
      expect(gw).toStrictEqual(rw);
      expect(JwkReader.isJwk(u)).toBe(Ref.JwkReader.isJwk(u));
      if ('ok' in r) { ok++; recs += r.ok.r.length; }
      if (i % 10 === 0) {
        const gd = await runA(async () => docOf(await JwkReader.parse(u.slice().buffer))), rd = await runA(async () => docOf(await Ref.JwkReader.parse(u.slice().buffer)));
        expect(gd, 'parse i=' + i).toStrictEqual(rd);
      }
    }
    console.log('読めた ' + ok + '・記録 ' + recs);
    expect(ok).toBeGreaterThan(N / 5);
  });
});

describe.skipIf(!process.env.KERNELS_JWK)('実物 (KERNELS_JWK)', () => {
  test('.jwk', async () => {
    const files: string[] = [];
    const walk = (d: string) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) walk(p); else if (/\.jwk$/i.test(e.name)) files.push(p); } };
    for (const d of process.env.KERNELS_JWK!.split(';')) walk(d);
    for (const f of files) {
      const u = new Uint8Array(fs.readFileSync(f));
      expect(await runA(async () => docOf(await JwkReader.parse(u.slice().buffer))), f).toStrictEqual(await runA(async () => docOf(await Ref.JwkReader.parse(u.slice().buffer))));
    }
    console.log('実物 ' + files.length + ' 個');
  });
});
