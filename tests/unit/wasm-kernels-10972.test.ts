// 【追加 0.10972】SXF の P21 (AP202 の形) の図形を作る所 (表の値・表記要素から図形・レイヤの割り当て・部分図の写像・表題・図面確認の材料) を
// rust/kernels/src/cad/sxf/ap202/doc.rs に移した道が、0.10971 の道 (tests/unit/ref/sxf-10972/sxf-p21.ts: 部品の表 + JS の図形作り、部品が読みきれないときは
// 前の TypeScript の道) と同じ図面を作るかを比べる。図形・レイヤ・ブロック・線種・表題・図面確認・知らせを全部比べる (物の持ち物の並びの違いは見ない。
// 同じ物を 2 か所で使うかは見る)。乱数の図面は tests/unit/ap202-make.ts (回数 KERNELS_FUZZ、既定 400、種 KERNELS_SEED)。
// 実物は KERNELS_SXF (; で区切ったファイルかフォルダー。.p21) で比べる (見本はリポジトリに入れない)。
import crypto from 'node:crypto';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import { P21Ap202Parser, P21Reader } from '../../src/cad-engine/sxf/p21';
import * as R from './ref/sxf-10972/sxf-p21';
import { ParseWarn } from '../../src/cad-engine/common/model';
import { ap202Doc, ap202Rnd as rnd, ap202Seed, ap202SeedNow } from './ap202-make';

const N = Number(process.env.KERNELS_FUZZ || 400);
ap202Seed(Number(process.env.KERNELS_SEED || 10972));

function fingerprint(doc: object): string {
  const h = crypto.createHash('sha256');
  const seen = new WeakSet<object>();
  const norm = (v: unknown): unknown => {
    if (typeof v === 'number') return Object.is(v, -0) ? '-0' : String(v);
    if (typeof v === 'function' || v === undefined) return undefined;
    if (v && typeof v === 'object') {
      if (seen.has(v)) return '[seen]';
      seen.add(v);
      if (v instanceof Map) return { map: [...v].map(norm) };
      if (v instanceof Set) return { set: [...v].map(norm) };
      if (Array.isArray(v)) return v.map(norm);
      const o: Record<string, unknown> = { cls: v.constructor?.name };
      for (const k of Object.keys(v).sort()) { const x = norm((v as Record<string, unknown>)[k]); if (x !== undefined) o[k] = x; }
      return o;
    }
    return v;
  };
  const d = doc as Record<string, unknown>;
  for (const e of (d._entities as object[]) || []) h.update(JSON.stringify(norm(e)) + '\n');
  const rest: Record<string, unknown> = {};
  for (const k of Object.keys(d).sort()) if (k !== '_entities') rest[k] = d[k];
  h.update(JSON.stringify(norm(rest)));
  return h.digest('hex');
}
function run(f: () => object): string {
  ParseWarn.reset();
  let out: string;
  try { out = 'ok ' + fingerprint(f()); } catch (e) { out = 'err ' + (e as Error).constructor.name + ': ' + (e as Error).message; }
  return out + ' | ' + JSON.stringify({ samples: ParseWarn.samples.map(String), count: ParseWarn.count, kinds: ParseWarn.kinds });
}
const stats = { ok: 0, err: 0 };
function same(text: string, tag: string) {
  const a = run(() => P21Ap202Parser.parse(text, {}));
  const b = run(() => R.P21Ap202Parser.parse(text, {}));
  expect(a, tag).toBe(b);
  if (a.startsWith('ok')) stats.ok++; else stats.err++;
}

describe('SXF の P21 (AP202) の図形を部品で作る (0.10972)', () => {
  test('乱数の図面', () => {
    for (let i = 0; i < N; i++) {
      const s0 = ap202SeedNow();
      const t = ap202Doc(20 + rnd(i % 10 === 0 ? 600 : 200));
      same(t, 'seed ' + s0 + ' #' + i + '\n' + t.slice(0, 3000));
    }
    expect(stats.ok).toBeGreaterThan(N * 0.6);
  }, 1200000);
  test('小さな図面: 円・ハッチング・文字・写像', () => {
    const t = "DATA;\n#1=CARTESIAN_POINT(' ',(1.,2.));\n#2=DIRECTION(' ',(1.,0.));\n#3=AXIS2_PLACEMENT_2D(' ',#1,#2);\n#4=CIRCLE(' ',#3,5.);\n#5=COLOUR_RGB('c',1.,0.,0.);\n" +
      "#6=DRAUGHTING_PRE_DEFINED_CURVE_FONT('dashed');\n#7=LENGTH_MEASURE_WITH_UNIT(POSITIVE_LENGTH_MEASURE(0.5),#1);\n#8=CURVE_STYLE(' ',#6,#7,#5);\n" +
      "#9=PRESENTATION_STYLE_ASSIGNMENT((#8));\n#10=STYLED_ITEM(' ',(#9),#4);\n#11=PRESENTATION_LAYER_ASSIGNMENT('L1',' ',(#10));\nENDSEC;\n";
    same(t, 'circle');
    const doc = P21Ap202Parser.parse(t, {});
    const c = doc.entities()[0] as any;
    expect(c.constructor.name).toBe('CadCircle');
    expect(c.properties().color.r).toBe(255);
    expect(c.properties().layerName).toBe('L1');
    expect(c.properties().lineTypeName).toBe('DASHED');
    same(t.replace('#10=', '#0x1234567890ABCDEF1='), 'hex');
  });
  const dirs = (process.env.KERNELS_SXF || '').split(';').filter(Boolean);
  test.skipIf(!dirs.length)('実物 (KERNELS_SXF)', () => {
    const files: string[] = [];
    for (const d of dirs) {
      if (statSync(d).isDirectory()) for (const f of readdirSync(d)) { if (/\.p21$/i.test(f)) files.push(join(d, f)); }
      else files.push(d);
    }
    let n = 0;
    for (const f of files) {
      const b = readFileSync(f);
      const t = P21Reader.decodeText(b.buffer.slice(b.byteOffset, b.byteOffset + b.length));
      if (!t.includes('AP202_mode')) continue;
      same(t, f);
      n++;
    }
    process.stderr.write('AP202 の実物 ' + n + ' 個が一致\n');
  }, 1800000);
});
