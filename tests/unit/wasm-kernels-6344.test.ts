// 【追加 0.6344】rust/kernels の dcz_rows を区切って呼ぶ DczReader.unpack が、0.6343 までの TypeScript の版
// (tests/unit/ref/dcz-unpack-ts.ts に凍結) と同じ結果 (戻した本体・打ち切り・読み終えた位置) を返すかを比べる。回数は KERNELS_FUZZ (既定 1500)。
// 区切り (26 万行) をまたぐ大きなもの・ファイルの終わりを越える組・上限ちょうども入れる。KERNELS_DCZ= (; 区切り) で実物の .dcz も比べる。
import crypto from 'node:crypto';
import fs from 'node:fs';
import { describe, expect, test } from 'vitest';
import { DczReader } from '../../src/cad-engine/dcz/reader';
import * as Ref from './ref/dcz-unpack-ts';

const N = Number(process.env.KERNELS_FUZZ || 1500);
const sha = (b: Uint8Array) => crypto.createHash('sha256').update(b).digest('hex');
let seed = 5894;
const rnd = (n: number) => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed % n; };

function make(rows: number) {
  const parts: number[] = [];
  for (let r = 0; r < rows; r++) {
    const m = rnd(4) === 0 ? 0 : rnd(4) === 0 ? 0xffffffff : (rnd(65536) | (rnd(65536) << 16)) >>> 0;
    parts.push(m & 255, (m >>> 8) & 255, (m >>> 16) & 255, m >>> 24);
    for (let k = 0, x = m; x; k++, x &= x - 1) parts.push(rnd(256));
  }
  return parts;
}
const same = (u8: Uint8Array, pos: number, max: number, tag: string) => {
  const a = DczReader.unpack(u8, pos, max), b = Ref.unpack(u8, pos, max);
  expect([a.data.length, a.truncated, a.end], tag).toEqual([b.data.length, b.truncated, b.end]);
  expect(sha(a.data), tag).toBe(sha(b.data));
};

describe('kernels の dcz_rows', () => {
  test(`小さなもの ${N} 回`, () => {
    for (let i = 0; i < N; i++) {
      const pre = Array.from({ length: rnd(20) }, () => rnd(256));
      let bytes = pre.concat(make(rnd(200)));
      if (rnd(3) === 0) bytes = bytes.slice(0, rnd(bytes.length + 1));
      const u8 = Uint8Array.from(bytes), pos = rnd(pre.length + 3);
      const max = [rnd(10000), rnd(64) * 32, 32 * 64, 2040 << 20, rnd(40)][rnd(5)];
      same(u8, pos, max, 'i=' + i);
    }
  });
  test('区切りをまたぐ大きなもの', () => {
    for (const rows of [(1 << 18) - 1, 1 << 18, (1 << 18) + 1, 700000]) {
      const u8 = Uint8Array.from(make(rows));
      for (const max of [2040 << 20, rows * 32, rows * 32 - 32, (1 << 18) * 32, 1000 * 32 + 5]) same(u8, 0, max, `rows=${rows} max=${max}`);
      same(u8.subarray(0, u8.length - 3), 0, 2040 << 20, `rows=${rows} 終わりを切る`);
    }
  }, 120000);
  const files = (process.env.KERNELS_DCZ || '').split(';').filter(Boolean);
  test.skipIf(!files.length)(`実物 ${files.length} 個`, () => {
    for (const f of files) {
      const u8 = new Uint8Array(fs.readFileSync(f));
      for (const c of DczReader.candidates(u8)) same(u8, c, 2040 << 20, f + ' ' + c);
    }
  }, 600000);
});
