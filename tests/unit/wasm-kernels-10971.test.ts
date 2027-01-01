// 【追加 0.10971】SXF のフィーチャの形 (SFC と P21 のフィーチャの形) の図面の組み立てを rust/kernels/src/sxf_feat.rs に移した (4 回目の洗い出しの 1 の第 1 段)。
// 0.10815 の TypeScript (tests/unit/ref/sxf-10971/ に凍結) と同じ図面になるかを比べる。図形 (点・属性の共有も含む)・レイヤ・ブロック・線種・表題・
// 図面確認と、知らせの数・種類。乱数の図面は tests/unit/sxf-make.ts (0.9692 の試験の作り方に表記要素・塗り・ハッチング・パターン・クロソイドなどを足した)。
// 回数は KERNELS_FUZZ (既定 400)、種は KERNELS_SEED。実物は KERNELS_SXF (; で区切ったファイルかフォルダー。.sfc と .p21。見本はリポジトリに入れない)
import crypto from 'node:crypto';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';
import { SfcReader } from '../../src/cad-engine/sxf/sfc';
import { P21Reader } from '../../src/cad-engine/sxf/p21';
import { ParseWarn } from '../../src/cad-engine/common/model';
import { sxfCutTuning } from '../../src/cad-engine/sxf/p21-text';
import * as R from './ref/sxf-10971/sxf-sfc';
import { sxfDrawing, sxfSeed } from './sxf-make';

const N = Number(process.env.KERNELS_FUZZ || 400);
sxfSeed(Number(process.env.KERNELS_SEED || 10971));

/** 図面の指紋 (数は -0・NaN・Infinity も区別。同じ物を 2 度目に見たら [seen] にして、共有の仕方も比べる) */
export function fingerprint(doc: object): string {
  const h = crypto.createHash('sha256');
  const seen = new WeakSet<object>();
  const rep = (_k: string, v: unknown) => {
    if (typeof v === 'number') return Object.is(v, -0) ? '-0' : String(v);
    if (v && typeof v === 'object') {
      if (seen.has(v)) return '[seen]';
      seen.add(v);
      if (v instanceof Map) return { map: [...v] };
      if (v instanceof Set) return { set: [...v] };
      if (!Array.isArray(v)) return { cls: v.constructor?.name, ...v };
    }
    return v;
  };
  const d = doc as Record<string, unknown>;
  for (const e of (d._entities as object[]) || []) h.update(JSON.stringify({ cls: e.constructor.name, ...e }, rep) + '\n');
  const rest: Record<string, unknown> = {};
  for (const k of Object.keys(d)) if (k !== '_entities' && k !== '_sxfDup') rest[k] = d[k];   // _sxfDup は 0.14571 で足した (前の TS には無い)
  h.update(JSON.stringify(rest, rep));
  return h.digest('hex');
}
async function wrap(f: () => Promise<object> | object): Promise<string> {
  ParseWarn.reset();
  let out: string;
  try { out = 'ok ' + fingerprint(await f()); } catch (e) { out = 'err ' + (e as Error).constructor.name + ': ' + (e as Error).message; }
  return out + ' | ' + JSON.stringify({ count: ParseWarn.count, kinds: ParseWarn.kinds, truncated: ParseWarn.truncated });
}
afterEach(() => { sxfCutTuning.step = 1 << 16; });
const enc = (t: string) => new TextEncoder().encode(t).buffer as ArrayBuffer;
async function same(text: string, tag: string) {
  const ab = enc(text);
  expect(await wrap(() => SfcReader.parse(ab, 'x.sfc')), tag + ' SFC').toBe(await wrap(() => R.SfcReader.parse(ab, 'x.sfc')));
  // 同じフィーチャを P21 のフィーチャの形 (注釈と素のインスタンス) としても読む
  expect(await wrap(() => P21Reader.parse(ab, 'x.p21')), tag + ' P21').toBe(await wrap(() => R.refP21Parse(ab)));
}

describe('0.10971 SXF のフィーチャの形の組み立て (rust/kernels の sxf_feat) と 0.10815 の TypeScript', () => {
  test('乱数の図面 (SFC と P21 のフィーチャの形)', async () => {
    for (let i = 0; i < N; i++) {
      const t = sxfDrawing();
      sxfCutTuning.step = i % 4 ? 1 << 16 : 1 + (i % 60);   // 記録の区切りをまたぐ所
      try { await same(t, `#${i}`); } catch (e) { console.log(JSON.stringify(t)); throw e; }
    }
  }, 900000);
  test('壊れた並び', async () => {
    for (const t of ['', 'DATA;', 'HEADER;\nENDSEC;\n', 'DATA;\n/*SXF\n#1 = line_feature(\nSXF*/', 'DATA;\n#1=LINE_FEATURE(\'1\',\'1\');\n#1=LINE_FEATURE(\'2\');\n']) await same(t, JSON.stringify(t));
  });
  const dirs = (process.env.KERNELS_SXF || '').split(';').filter(Boolean);
  test.skipIf(!dirs.length)('実物 (KERNELS_SXF)', async () => {
    const files: string[] = [];
    for (const d of dirs) {
      if (statSync(d).isDirectory()) for (const f of readdirSync(d)) { if (/\.(sfc|p21)$/i.test(f)) files.push(join(d, f)); }
      else files.push(d);
    }
    let n = 0;
    for (const f of files) {
      const b = readFileSync(f);
      const ab = b.buffer.slice(b.byteOffset, b.byteOffset + b.length);
      if (/\.sfc$/i.test(f)) expect(await wrap(() => SfcReader.parse(ab, 'x.sfc')), f).toBe(await wrap(() => R.SfcReader.parse(ab, 'x.sfc')));
      else {
        if (P21Reader.decodeText(ab).includes('AP202_mode')) continue;   // AP202 は別の道
        expect(await wrap(() => P21Reader.parse(ab, 'x.p21')), f).toBe(await wrap(() => R.refP21Parse(ab)));
      }
      n++;
    }
    console.log('一致', n, '個');
  }, 900000);
});
