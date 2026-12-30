// 【追加 0.6952】SXF の P21 (AP202 の形) の番号の解決と表を作る所を rust/kernels (sxf_ap202.rs) に移した道 (処理全般の WASM 化 5 の第 2 段) が、
// 0.6951 までの道 (切り分けの後に JS で referencedFirst・_ap202Basics・_ap202StylesAndCurves・_ap202Placed) と同じ図面を作るかを比べる。
// 図面全体 (P21Ap202Parser.parse) の図形・レイヤ・ブロック・線種 (ユーザ定義線種を含む)・表題・図面確認・知らせを全部比べる。
// 乱数の図面は、AP202 サブセットの種類 (点・置き方・色・線種・様式・線・円・楕円・折れ線・ベジェ・クロソイド・切った曲線・複合曲線・記号・
// 文字・塗り・ハッチング・タイル・写像・レイヤ・表題・複合インスタンス) を互いに指させて作り、番号を後ろへ指す・同じ番号を 2 度書く・引数を壊す・
// 16 進や長い番号 (部品が読みきれず前の道に戻る) を混ぜる。回数は KERNELS_FUZZ (既定 600)、種は KERNELS_SEED。
// 実物は KERNELS_SXF (; で区切ったファイルかフォルダー。AP202 の .p21) で比べる (見本はリポジトリに入れない)。
import crypto from 'node:crypto';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';
import { P21Reader } from '../../src/cad-engine/sxf/p21';
// 【変更 0.10972】比べる 2 つの道は 0.10971 の写し (src の AP202 は部品だけになった)
import { P21Ap202Parser, sxfAp202Tuning } from './ref/sxf-10972/sxf-p21';
import { ap202Doc, ap202Rnd as rnd, ap202Seed, ap202SeedNow } from './ap202-make';
import { ParseWarn } from '../../src/cad-engine/common/model';

const N = Number(process.env.KERNELS_FUZZ || 600);
ap202Seed(Number(process.env.KERNELS_SEED || 6702));

// ---- 図面の指紋 (数は -0・NaN・Infinity も区別して文字にする) ----
function fingerprint(doc: object): string {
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
  for (const k of Object.keys(d)) if (k !== '_entities') rest[k] = d[k];
  h.update(JSON.stringify(rest, rep));
  return h.digest('hex');
}
function run(text: string, kernel: boolean): { out: string; last: string } {
  sxfAp202Tuning.kernel = kernel;
  sxfAp202Tuning.strict = true;
  ParseWarn.reset();
  let out: string;
  try { out = 'ok ' + fingerprint(P21Ap202Parser.parse(text, {})); } catch (e) { out = 'err ' + (e as Error).constructor.name + ': ' + (e as Error).message; }
  return { out: out + ' | ' + JSON.stringify({ samples: ParseWarn.samples.map(String), count: ParseWarn.count, kinds: ParseWarn.kinds }), last: sxfAp202Tuning.last };
}
afterEach(() => { sxfAp202Tuning.kernel = true; sxfAp202Tuning.strict = false; });
const stats = { kernel: 0, fallback: 0 };
function same(text: string, tag: string) {
  const a = run(text, true), b = run(text, false);
  expect(a.out, tag).toBe(b.out);
  stats[a.last as 'kernel' | 'fallback']++;
  return a;
}

describe('SXF の P21 (AP202) の表を部品で作る (0.6952)', () => {
  test('乱数の図面', () => {
    for (let i = 0; i < N; i++) {
      const t = ap202Doc(20 + rnd(i % 10 === 0 ? 600 : 200));
      same(t, 'seed ' + ap202SeedNow() + ' #' + i + '\n' + t.slice(0, 4000));
    }
    // 部品の道で読めたものが十分にある (前の道に戻ったものばかりでは比べたことにならない)
    expect(stats.kernel).toBeGreaterThan(N * 0.6);
    // 【変更 0.10972】部品が長い 16 進の番号も読むので、前の道に戻るのは表を作れない (JS でも例外になる) 図面だけ
  }, 600000);
  test('部品の道で読む・前の道に戻る', () => {
    const t = "DATA;\n#1=CARTESIAN_POINT(' ',(1.,2.));\n#2=DIRECTION(' ',(1.,0.));\n#3=AXIS2_PLACEMENT_2D(' ',#1,#2);\n#4=CIRCLE(' ',#3,5.);\n#5=COLOUR_RGB('c',1.,0.,0.);\n" +
      "#6=DRAUGHTING_PRE_DEFINED_CURVE_FONT('dashed');\n#7=LENGTH_MEASURE_WITH_UNIT(POSITIVE_LENGTH_MEASURE(0.5),#1);\n#8=CURVE_STYLE(' ',#6,#7,#5);\n" +
      "#9=PRESENTATION_STYLE_ASSIGNMENT((#8));\n#10=STYLED_ITEM(' ',(#9),#4);\nENDSEC;\n";
    const a = same(t, 'circle');
    expect(a.last).toBe('kernel');
    const doc0 = P21Ap202Parser.parse(t, {});
    const c = doc0.entities()[0] as any;
    expect(c.constructor.name).toBe('CadCircle');
    expect(c.properties().color.r).toBe(255);
    // 【変更 0.10972】16 進の長い番号も部品が JS の parseInt と同じに読む (0.10971 までは前の道で読んだ)
    expect(same(t.replace('#10=', '#0x1234567890ABCDEF='), 'hex').last).toBe('kernel');
    expect(same(t.replace('#10=', '#0x1234567890ABCDEF1=').replace('(#9),#4', '(#0x9),#0x00000000000000000004'), 'hex2').last).toBe('kernel');
  });
  const dirs = (process.env.KERNELS_SXF || '').split(';').filter(Boolean);
  test.skipIf(!dirs.length)('実物 (KERNELS_SXF)', () => {
    const files: string[] = [];
    for (const d of dirs) {
      if (statSync(d).isDirectory()) for (const f of readdirSync(d)) { if (/\.p21$/i.test(f)) files.push(join(d, f)); }
      else files.push(d);
    }
    for (const f of files) {
      const b = readFileSync(f);
      const t = P21Reader.decodeText(b.buffer.slice(b.byteOffset, b.byteOffset + b.length));
      if (!t.includes('AP202_mode') && !/STYLED_ITEM/.test(t)) continue;
      const a = same(t, f);
      process.stderr.write('一致 ' + a.last + ' ' + f + ' ' + b.length + '\n');
    }
  }, 1800000);
});
