// 【追加 DWG を Rust へ 段 0 (2026-12-19)】DWG の読み取りを Rust (rust/kernels) に移していく間の答え合わせ。tools/dwg-freeze.mjs が tests/unit/ref/dwg-ts/ に凍結した
// 前の TypeScript の読み取りと、今の src の読み取りで、図面全体 (図形・ブロック・画層・用紙・読み込みの記録) が同じかを比べる。
// 凍結が無いときは飛ばす。見本はリポジトリに入れない:
//   QD_DWG_SAMPLES=フォルダー (; 区切り、下の階層も)   実物の DWG を比べる
//   QD_DWG_FLIP=回数 (既定 0)                          実物のビットをランダムに反転した DWG も比べる (止まらないこと・同じ結果)。種は QD_DWG_SEED
//   QD_DWG_LIMIT=個数                                  実物を先頭から何個まで使うか
// 違いがあれば、ファイルと最初に違った所を出して落ちる。
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, test } from 'vitest';
import { DwgReader } from '../../src/cad-engine/dwg/reader';
import { ParseWarn } from '../../src/cad-engine/common/model';

const REF_DIR = path.resolve(__dirname, 'ref/dwg-ts');
const HAS_REF = fs.existsSync(path.join(REF_DIR, 'dwg.ts'));
const sha = (s: string | Uint8Array) => crypto.createHash('sha256').update(s).digest('hex');
let seed = Number(process.env.QD_DWG_SEED || 9061) >>> 0;
const rnd = (n: number) => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return n <= 0 ? 0 : Math.floor((seed / 4294967296) * n); };

// 図面を決まった並びの文字にする (数の -0・BigInt・バイト列・Map・Set も区別する。同じ物を 2 度は書かない)
export function dwgDocText(doc: object): string {
  const seen = new WeakSet<object>();
  const rep = (_k: string, v: unknown) => {
    if (typeof v === 'number') return Object.is(v, -0) ? '-0' : String(v);
    if (typeof v === 'bigint') return 'n' + String(v);
    if (v instanceof Uint8Array || v instanceof Uint8ClampedArray) return 'bytes:' + sha(new Uint8Array(v.buffer, v.byteOffset, v.byteLength));
    if (ArrayBuffer.isView(v)) return 'view:' + sha(new Uint8Array(v.buffer, v.byteOffset, v.byteLength));
    if (typeof v === 'function') return undefined;
    if (v && typeof v === 'object') {
      if (seen.has(v)) return '[seen]';
      seen.add(v);
      if (v instanceof Map) return { map: [...v] };
      if (v instanceof Set) return { set: [...v] };
      if (!Array.isArray(v)) return { cls: v.constructor?.name, ...v };
    }
    return v;
  };
  return JSON.stringify(doc, rep);
}
async function run(f: () => Promise<object>): Promise<string> {
  ParseWarn.reset();
  let out: string;
  try { out = 'ok ' + dwgDocText(await f()); } catch (e) { out = 'err ' + (e as Error).constructor.name + ': ' + (e as Error).message; }
  return out + ' | ' + JSON.stringify({ samples: ParseWarn.samples.map(String), count: ParseWarn.count, kinds: ParseWarn.kinds, truncated: ParseWarn.truncated, solids: ParseWarn.solids });
}
function firstDiff(a: string, b: string): string {
  let i = 0;
  while (i < a.length && a[i] === b[i]) i++;
  return `位置 ${i}: 凍結 …${a.slice(Math.max(0, i - 120), i + 120)}…\n今 …${b.slice(Math.max(0, i - 120), i + 120)}…`;
}
const files = () => {
  const out: string[] = [];
  for (const dir of (process.env.QD_DWG_SAMPLES || '').split(';').filter(Boolean)) {
    for (const f of fs.readdirSync(dir, { recursive: true }) as string[]) if (/\.dwg$/i.test(f)) out.push(path.join(dir, f));
  }
  out.sort();
  const lim = Number(process.env.QD_DWG_LIMIT || 0);
  return lim > 0 ? out.slice(0, lim) : out;
};

describe.skipIf(!HAS_REF)('DWG: 凍結した TS と今の読み取り', async () => {
  const ref = HAS_REF ? await import('./ref/dwg-ts/dwg') : null;
  const RefReader = ref?.DwgReader as typeof DwgReader;
  const both = async (u8: Uint8Array, name: string) => {
    const a = await run(() => RefReader.parse(u8.slice().buffer, name));
    const b = await run(() => DwgReader.parse(u8.slice().buffer, name));
    return { a, b };
  };
  const list = files();

  test.skipIf(!list.length)('実物 (QD_DWG_SAMPLES)', async () => {
    let n = 0, ok = 0;
    const bad: string[] = [];
    for (const f of list) {
      const { a, b } = await both(new Uint8Array(fs.readFileSync(f)), path.basename(f));
      n++;
      if (a.startsWith('ok ')) ok++;
      if (a !== b) bad.push(f + '\n' + firstDiff(a, b));
    }
    process.stderr.write(`DWG 実物: ${n} 個 (読めた ${ok} 個)、違い ${bad.length} 個\n`);
    expect(bad.slice(0, 3).join('\n\n')).toBe('');
  }, 3600000);

  const flips = Number(process.env.QD_DWG_FLIP || 0);
  test.skipIf(!list.length || !flips)('ビットを反転した実物 (QD_DWG_FLIP)', async () => {
    const bad: string[] = [];
    for (let i = 0; i < flips; i++) {
      const f = list[rnd(list.length)];
      const u8 = new Uint8Array(fs.readFileSync(f));
      const k = 1 + rnd(16);
      for (let j = 0; j < k; j++) { const p = rnd(u8.length); u8[p] ^= 1 << rnd(8); }
      // 時間は凍結した TS と比べる (壊れ方によっては凍結した TS も 1 分を超える。0.9851 で R2007 の 2 件を見た)
      const t0 = performance.now();
      const a = await run(() => RefReader.parse(u8.slice().buffer, path.basename(f)));
      const t1 = performance.now();
      const b = await run(() => DwgReader.parse(u8.slice().buffer, path.basename(f)));
      const t2 = performance.now();
      if (t2 - t1 > 2 * (t1 - t0) + 5000) bad.push(`${f} (種 ${seed}) が凍結した TS (${Math.round(t1 - t0)} ms) より遅い (${Math.round(t2 - t1)} ms)`);
      else if (t1 - t0 > 30000) process.stderr.write(`遅い壊れ方 (凍結した TS も): ${f} (種 ${seed}) ${Math.round(t1 - t0)} ms → ${Math.round(t2 - t1)} ms\n`);
      if (a !== b) bad.push(`${f} (種 ${seed})\n` + firstDiff(a, b));
    }
    process.stderr.write(`DWG 反転: ${flips} 回、違い ${bad.length} 回\n`);
    expect(bad.slice(0, 3).join('\n\n')).toBe('');
  }, 3600000);

  test('凍結の写しが揃っている', () => {
    expect(typeof RefReader?.parse).toBe('function');
  });
});
