// 【追加 0.9085】Access のデータベースを rust/kernels/src/mdb.rs と src/office-core/mdb/jet.ts で読むようにした src/office-core/mdb/mdb.ts が、
// 0.9084 までの版 (mdb-reader 3.2.2 で読む。tests/unit/ref/mdb-ts.ts に凍結) と同じ結果を返すかを比べる。
// 見本 (QD_MDB_SAMPLES = mdb-reader の test/data など。リポジトリには入れない) の全部のシートと、それを壊したもの (回数は KERNELS_FUZZ、
// 既定 1500 を見本の数で割る)。壊したものは、前の版が読めたなら同じ中身、読めなかったなら読めない (知らせの文は問わない) ことを確かめる。
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, test } from 'vitest';
import { readMdb } from '../../src/office-core/mdb/mdb';
import * as Ref from './ref/mdb-ts';

const N = Number(process.env.KERNELS_FUZZ || 1500);
let seed = 9085;
const rnd = (n: number) => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed % n; };
const canon = (v: unknown): unknown => {
  if (typeof v === 'number') return Number.isNaN(v) ? 'NaN' : Object.is(v, -0) ? '-0' : v;
  if (v instanceof Date) return 'D' + v.getTime();
  if (v instanceof Map) return [...v.entries()].map(([k, x]) => [canon(k), canon(x)]);
  if (Array.isArray(v)) return v.map(canon);
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).filter(([, x]) => typeof x !== 'function').map(([k, x]) => [k, canon(x)]));
  return v;
};
// 読めなかった知らせの文は比べない (前の版は Node の Buffer の文、今は Rust の文で、意味は同じでも言い回しが違う)
const quiet = (s: string) => s.replace(/(読めませんでした) \([^)]*\)/g, '$1 (…)');
async function observe(read: typeof readMdb, b: Uint8Array): Promise<string> {
  try {
    const { wb, props, info } = read(b.slice().buffer as ArrayBuffer);
    const sheets: unknown[] = [];
    for (const s of wb.sheets) sheets.push(s.load ? canon(await s.load()) : null);
    return quiet(JSON.stringify([canon(props), canon(info), sheets.length, canon(sheets)]));
  } catch (e) { return '例外: ' + (e as Error).name; }
}
function walk(d: string): string[] {
  return fs.readdirSync(d, { withFileTypes: true }).flatMap(e => e.isDirectory() ? walk(path.join(d, e.name)) : /\.(mdb|accdb|mde|accde)$/i.test(e.name) ? [path.join(d, e.name)] : []);
}

describe('Access を Rust で読む版が mdb-reader の版と同じ', () => {
  const dir = process.env.QD_MDB_SAMPLES;
  const files = dir && fs.existsSync(dir) ? walk(dir) : [];
  test.skipIf(!files.length)('見本の全部のシート', async () => {
    let ok = 0;
    for (const f of files) {
      const b = new Uint8Array(fs.readFileSync(f));
      const a = await observe(readMdb, b), r = await observe(Ref.readMdb, b);
      expect(a, f).toBe(r);
      if (!a.startsWith('例外')) ok++;
    }
    expect(ok).toBeGreaterThan(files.length / 2);
  }, 600000);
  test.skipIf(!files.length)('壊した見本', async () => {
    const per = Math.max(1, Math.floor(N / files.length));
    for (const f of files) {
      const b0 = new Uint8Array(fs.readFileSync(f));
      for (let i = 0; i < per; i++) {
        const b = b0.slice(0, rnd(4) ? b0.length : rnd(b0.length));
        for (let j = rnd(8) + 1; j > 0; j--) b[4096 + rnd(Math.max(1, b.length - 4096))] = rnd(256);
        const r = await observe(Ref.readMdb, b);
        const a = await observe(readMdb, b);
        if (r.startsWith('例外')) expect(a.startsWith('例外'), f).toBe(true);
        else expect(a, f).toBe(r);
      }
    }
  }, 600000);
});
