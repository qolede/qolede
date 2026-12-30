// 【追加 0.9829】Word 97-2003・6.0 / 95 の表の行の書式 (列の境目・セルの結合と罫線・塗り・表全体とセルの範囲の罫線) を
// rust/kernels/src/office/word/sprm.rs (doc_tap) にした。0.9828 までの readTap (tests/unit/ref/doc-ts.ts に凍結) と同じ結果
// (または同じ種類の例外) になるかを、乱数で組んだ行の書式と、見本 (QD_DOC_SAMPLES、リポジトリには入れない) の readDoc で比べる。
// 回数は KERNELS_FUZZ (既定 1500)。
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, test } from 'vitest';
import { readCfb } from '../../src/office-core/common/cfb';
import { readDoc, readDocTap } from '../../src/office-core/word/reader';
import type { DocPap } from '../../src/office-core/word/model';
import * as Ref from './ref/doc-ts';

const N = Number(process.env.KERNELS_FUZZ || 1500);
let seed = 9829;
const rnd = (n: number) => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed % n; };
const run = (f: () => unknown) => { try { return JSON.stringify(f()); } catch (e) { return '例外: ' + (e as Error).constructor.name; } };

describe('Word の表の行の書式を Rust で読む版が凍結した TypeScript と同じ', () => {
  test('乱数で組んだ行の書式', () => {
    let withBrc = 0, thrown = 0;
    for (let t = 0; t < N * 4; t++) {
      const w6 = !rnd(3);
      const wd = new Uint8Array(40 + rnd(rnd(4) ? 400 : 2000));
      for (let i = 0; i < wd.length; i++) wd[i] = rnd(4) ? rnd(256) : 0;
      const range = (minLen: number) => { const s = rnd(wd.length); return [s, Math.min(wd.length, s + (rnd(4) ? minLen + rnd(minLen * 2 + 4) : rnd(20)))]; };
      const s = rnd(wd.length);
      const n = rnd(4) ? rnd(12) : rnd(256);
      if (rnd(3)) wd[s] = n;
      const tcSize = w6 ? 10 : 20;
      const P: DocPap = { tdef: [s, Math.min(wd.length, s + 1 + (n + 1) * 2 + n * tcSize - (rnd(4) ? 0 : rnd(30)))], rowH: rnd(3) ? rnd(500) : undefined, tjc: rnd(2) ? rnd(3) : undefined };
      if (!rnd(3)) P.shd = range(10 * (n || 1));
      if (!rnd(3)) P.shd80 = range(2 * (n || 1));
      if (!rnd(3)) P.tbrc = range(48);
      if (!rnd(3)) P.tbrc80 = range(24);
      if (!rnd(2)) P.tsetbrc = Array.from({ length: 1 + rnd(3) }, () => { const sz = rnd(2) ? 8 : 4, r = range(3 + sz); return [r[0], r[1], sz]; });
      if (!rnd(10)) delete P.tdef;
      const dv = new DataView(wd.buffer);
      const a = run(() => readDocTap(P, wd, w6));
      expect(a, '乱数 ' + t).toBe(run(() => Ref.readTap(P, wd, dv, w6)));
      if (a.includes('"brc":{')) withBrc++;
      if (a.startsWith('例外')) thrown++;
    }
    // 罫線のあるセルを作れた回と、ファイルの外を指して止まった回の両方を確かめている
    expect(withBrc).toBeGreaterThan(N);
    expect(thrown).toBeGreaterThan(0);
  });

  const dir = process.env.QD_DOC_SAMPLES;
  test.skipIf(!dir)('見本の文書 (readDoc の結果)', () => {
    let n = 0;
    for (const f of fs.readdirSync(dir!).filter(x => /\.doc$/i.test(x)).sort()) {
      const b = new Uint8Array(fs.readFileSync(path.join(dir!, f)));
      const open = () => readCfb(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer);
      try { open(); } catch { continue; }
      expect(run(() => readDoc(open())), f).toBe(run(() => Ref.readDoc(open())));
      n++;
    }
    expect(n).toBeGreaterThan(0);
  }, 600000);
});
