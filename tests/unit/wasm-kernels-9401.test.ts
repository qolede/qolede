// 【追加 0.9401】SFC の第 2 段 (rust/kernels の sxf_sfc.rs が、線・折れ線・円・円弧・スプライン・楕円・楕円弧・文字の引数の数を切り分けと一緒に読み、
// JS は引数の文字を作らずに数から図形を作る道) が、0.9391 までの道 (引数の文字を JS が parseInt・parseFloat・parseDoubleList で読む) と同じ図面を作るかを比べる。
// 図面全体 (SfcReader.parse) の図形・レイヤ・ブロック・線種・表題・図面確認・知らせを全部比べ、フィーチャの番号・名前・引数の文字 (使うときに作るもの) も比べる。
// 乱数の図面は、定義 (レイヤ・色・線種・線幅・文字フォント・用紙・表題) と形の図形・複合曲線・塗り・部分図・寸法を並べ、数の書き方
// (引用符の有無・空白・全角の空白・'1.'・'.5'・'-0'・'1e400'・長い桁・16 進・数でない文字・空)、並び (空白・空・括弧の無いもの・入れ子)、
// 引数の数 (足りない・多い)、文字 (\'…\'・''・\X2\・日本語) を混ぜる。回数は KERNELS_FUZZ (既定 400)、種は KERNELS_SEED。
// 実物は KERNELS_SXF (; で区切ったファイルかフォルダー。.sfc) で比べる (見本はリポジトリに入れない)。
import crypto from 'node:crypto';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';
import { SfcFastFeature, SfcReader, sxfSfcTuning } from '../../src/cad-engine/sxf-sfc';
import { ParseWarn } from '../../src/cad-engine/model';
import { sxfCutTuning } from '../../src/cad-engine/p21-text';

const N = Number(process.env.KERNELS_FUZZ || 400);
let seed = Number(process.env.KERNELS_SEED || 9401) >>> 0;
const rnd = (n: number) => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return (seed >>> 8) % n; };
const pick = <T>(a: T[]): T => a[rnd(a.length)];

// ---- 図面の指紋 (数は -0・NaN・Infinity も区別して文字にする。0.6952 の試験と同じ) ----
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
async function run(ab: ArrayBuffer, kernel: boolean): Promise<string> {
  sxfSfcTuning.kernel = kernel;
  ParseWarn.reset();
  let out: string;
  try { out = 'ok ' + fingerprint(await SfcReader.parse(ab, 'x.sfc')); } catch (e) { out = 'err ' + (e as Error).constructor.name + ': ' + (e as Error).message; }
  return out + ' | ' + JSON.stringify({ samples: ParseWarn.samples.map(String), count: ParseWarn.count, kinds: ParseWarn.kinds });
}
afterEach(() => { sxfSfcTuning.kernel = true; sxfCutTuning.step = 1 << 16; });
/** フィーチャの番号・名前・引数の文字 (部品の道は使うときに作る) */
function feats(text: string, fast: boolean) {
  const fs = fast ? SfcReader.extractFeaturesFast(text) : SfcReader.extractFeatures(text);
  return { list: fs.map(f => ({ id: f.id, name: f.name, params: f.params })), fast: fs.filter(f => f instanceof SfcFastFeature).length };
}
const stats = { fast: 0, all: 0 };
async function same(text: string, tag: string) {
  const ab = new TextEncoder().encode(text).buffer as ArrayBuffer;
  expect(await run(ab, true), tag).toBe(await run(ab, false));
  const t = SfcReader.decodeText(ab);
  const a = feats(t, true), b = feats(t, false);
  expect(a.list, tag + ' 引数').toEqual(b.list);
  stats.fast += a.fast; stats.all += a.list.length;
}

// ---- 乱数の SFC ----
const NUMS = ['0', '1', '2', '7', '-0', '12.5', '-3.25', '1.', '.5', '+2', '1e3', '1E+05', '2.5e-3', '1e400', '-1e400', '00012', '12345678901234567890',
  '0.99999999999999999999', '123456789012345.678', '9007199254740993', 'x', '', '0x10', '1e', '.', '-', '5e+', '1 2', '1.5.2', 'NaN', 'Infinity', '1,5', '3x', '-.5E-1'];
const SPS = ['', '', '', ' ', '  ', '\u3000', '\t', '\u00a0'];
function num(): string {
  const n = rnd(4) ? pick(NUMS.slice(0, 16)) : pick(NUMS);
  const r = rnd(12);
  if (r < 7) return "'" + n + "'";
  if (r < 9) return n;
  if (r < 10) return pick(SPS) + "'" + n + "'" + pick(SPS);
  if (r < 11) return "'" + pick(SPS) + n + pick(SPS) + "'";
  return pick(["'" + n, n + "'", "\\'" + n + "\\'", "''", '$']);
}
function list(k: number): string {
  const items = Array.from({ length: k }, () => (rnd(10) ? pick(NUMS.slice(0, 16)) : pick(NUMS)));
  const sep = rnd(4) ? ',' : pick([', ', ' ,', ' , ', ',\u3000']);
  const r = rnd(14);
  const body = items.join(sep);
  if (r < 9) return "'(" + body + ")'";
  if (r < 10) return '(' + body + ')';
  if (r < 11) return "'" + body + "'";
  if (r < 12) return "'()'";
  if (r < 13) return "'( " + body + " )'";
  return pick(["'((" + body + "))'", "'(" + body + ",)'", "'(" + body + "'", "'(,)'"]);
}
const TXT = ["'abc'", "'日本語の文字'", "\\'a,b\\'", "''", "'\\X2\\65E5672C\\X0\\'", "'it''s'", "\\'33°41'24\"\\'", "'😀'", "' '", "'$$ATRU$$1$$名$$属性$$値'"];
const LN = () => pick(['1', '2', '3', '1', '9', '0', 'x']);
const lay = () => (rnd(10) ? "'" + LN() + "'" : num());
/** n 個の頭 (レイヤ・色・線種・線幅) */
const head4 = () => [lay(), rnd(8) ? "'" + pick(['1', '2', '5', '16', '17', '18', '0', '99']) + "'" : num(), rnd(8) ? "'" + pick(['1', '2', '3', '16', '17', '0']) + "'" : num(),
  rnd(8) ? "'" + pick(['1', '2', '9', '10', '11', '12', '0']) + "'" : num()];
function trimLen(ps: string[]) {
  const r = rnd(14);
  if (r === 0) return ps.slice(0, Math.max(0, ps.length - 1 - rnd(3)));   // 足りない
  if (r === 1) return [...ps, num(), num()];   // 多い
  return ps;
}
function geom(): [string, string[]] {
  const k = rnd(8);
  const xy = () => [num(), num()];
  switch (k) {
    case 0: return ['line_feature', [...head4(), ...xy(), ...xy()]];
    case 1: { const c = rnd(5); return ['polyline_feature', [...head4(), "'" + c + "'", list(c || rnd(3)), list(c || rnd(3))]]; }
    case 2: return ['circle_feature', [...head4(), ...xy(), num()]];
    case 3: return ['arc_feature', [...head4(), ...xy(), num(), pick(["'0'", "'1'", num()]), num(), num()]];
    case 4: { const c = pick([0, 1, 4, 7, 5]); return ['spline_feature', [...head4(), "'" + c + "'", "'0'", list(c), list(c)]]; }
    case 5: return ['ellipse_feature', [...head4(), ...xy(), num(), num(), num()]];
    case 6: return ['ellipse_arc_feature', [...head4(), ...xy(), num(), num(), pick(["'0'", "'1'", num()]), num(), num(), num()]];
    default: return ['text_string_feature', [lay(), "'" + pick(['1', '2', '17']) + "'", "'" + pick(['1', '2', '3', '0']) + "'", pick(TXT), ...xy(), num(), num(), num(), num(), num(),
      "'" + pick(['1', '2', '3', '5', '9', '0', '10']) + "'", "'" + pick(['1', '2', '0']) + "'"]];
  }
}
function drawing(): string {
  let id = 10;
  const out: string[] = [];
  const F = (name: string, ps: string[]) => {
    const i = rnd(40) ? id : pick([id - 10, 5, 0]);   // 同じ番号を 2 度・0
    id += 10;
    const sp = rnd(10) ? '' : pick([' ', '  ', '\u3000']);
    const up = rnd(30) ? name : name.toUpperCase();   // 大文字の名前は前の道で読む
    out.push('/*SXF\n#' + i + sp + ' = ' + up + '(' + ps.join(rnd(12) ? ',' : ', ') + ')\n' + pick(['SXF*/', 'SXF3*/', 'SXF3.1*/']) + '\n');
  };
  if (rnd(3)) for (let k = 0; k < 1 + rnd(3); k++) F('layer_feature', [pick(["\\'レイヤ" + k + "\\'", "'L" + k + "'"]), "'" + rnd(2) + "'"]);
  if (rnd(2)) F('user_defined_colour_feature', ["'10'", "'200'", "'30'"]);
  if (rnd(2)) F('user_defined_font_feature', ["\\'dot\\'", "'2'", "'(1.5,1.0)'"]);
  if (rnd(2)) F('width_feature', ["'0.084667'"]);
  if (rnd(2)) F('text_font_feature', [pick(["\\'ＭＳ ゴシック\\'", "\\'@ＭＳ 明朝\\'"])]);
  if (rnd(2)) F('drawing_sheet_feature', ["\\'s\\'", "'" + pick(['1', '3', '9']) + "'", "'1'", "'420'", "'297'"]);
  let curves = 0;
  const n = 3 + rnd(25);
  for (let k = 0; k < n; k++) {
    const r = rnd(20);
    if (r < 14) { const [nm, ps] = geom(); F(nm, trimLen(ps)); continue; }
    if (r < 16) {   // 複合曲線 (前に構成要素の線・円弧・折れ線)
      const pts = [[0, 0], [10, 0], [10, 10], [0, 10]];
      for (let q = 0; q < 4; q++) {
        const [a, b] = [pts[q], pts[(q + 1) % 4]];
        if (rnd(3)) F('line_feature', [lay(), "'1'", "'1'", "'1'", "'" + a[0] + "'", "'" + a[1] + "'", "'" + b[0] + "'", "'" + b[1] + "'"]);
        else F('polyline_feature', [lay(), "'1'", "'1'", "'1'", "'2'", "'(" + a[0] + ',' + b[0] + ")'", "'(" + a[1] + ',' + b[1] + ")'"]);
      }
      F('composite_curve_org_feature', ["'" + pick(['1', '2']) + "'", "'1'", "'1'", "'" + rnd(2) + "'"]);
      curves++;
      continue;
    }
    if (r < 17 && curves) { F('fill_area_style_colour_feature', [lay(), "'" + pick(['1', '3']) + "'", "'" + (1 + rnd(curves)) + "'", "'0'", "'()'"]); continue; }
    if (r < 18) { F('sfig_org_feature', [pick(["\\'P" + k + "\\'", "\\'G\\'"]), "'" + pick(['1', '2', '3', '4']) + "'"]); F('sfig_locate_feature', [lay(), "\\'P" + k + "\\'", num(), num(), num(), "'1'", "'1'"]); continue; }
    if (r < 19) {
      F('linear_dim_feature', [...head4(), "'0'", "'0'", "'10'", "'0'", "'1'", "'0'", "'0'", "'0'", "'-1'", "'0'", "'-1'", "'1'", "'10'", "'0'", "'10'", "'-1'", "'10'", "'-1'",
        "'1'", "'1'", "'0'", "'0'", "'1'", "'1'", "'1'", "'10'", "'0'", "'1'", "'1'", "'1'", "\\'10\\'", "'5'", "'1'", "'2'", "'5'", "'0'", "'0'", "'0'", "'2'", "'1'"]);
      continue;
    }
    out.push(pick(['/*SXF\n#xx = line_feature(1)\nSXF*/\n', '/* note */\n', '/*SXF\nbroken\nSXF*/\n']));
  }
  return "ISO-10303-21;\nHEADER;\nFILE_NAME('x.sfc','2026-12-18',(''),(''),'SCADEC_API_Ver3.10$$3.1','','');\nENDSEC;\nDATA;\n" + out.join('') + 'ENDSEC;\nEND-ISO-10303-21;\n';
}

describe('0.9401 SFC の第 2 段 (Rust) と 0.9391 の道', () => {
  test('乱数の図面', async () => {
    for (let i = 0; i < N; i++) {
      const t = drawing();
      sxfCutTuning.step = rnd(4) ? 1 << 16 : 1 + rnd(60);   // 記録の区切りをまたぐ所 (値の写しが回ごと)
      try { await same(t, `#${i}`); } catch (e) { console.log(JSON.stringify(t)); throw e; }
    }
    // 部品の道と前の道の両方を十分に通ったこと (試験が空回りしていないこと)
    expect(stats.fast).toBeGreaterThan(N * 3);
    expect(stats.all - stats.fast).toBeGreaterThan(N * 3);
  }, 600000);
  test('数の書き方 1 つずつ (parseInt・parseFloat と同じ値)', async () => {
    for (const n of NUMS) for (const q of [n, "'" + n + "'", " '" + n + "' ", "'\u3000" + n + "'"]) {
      const ps = [q, q, q, q, q, q, q, q];
      const t = 'DATA;\n/*SXF\n#10 = line_feature(' + ps.join(',') + ')\nSXF*/\n/*SXF\n#20 = polyline_feature(' + [q, q, q, q, "'2'", "'(" + n + ',' + n + ")'", '(' + n + ', 1)'].join(',') +
        ')\nSXF*/\n/*SXF\n#30 = text_string_feature(' + [q, q, q, "'a'", q, q, q, q, q, q, q, q, q].join(',') + ')\nSXF*/\n';
      await same(t, JSON.stringify(q));
    }
  });
  const dirs = (process.env.KERNELS_SXF || '').split(';').filter(Boolean);
  test.skipIf(!dirs.length)('実物 (KERNELS_SXF)', async () => {
    const files: string[] = [];
    for (const d of dirs) {
      if (statSync(d).isDirectory()) for (const f of readdirSync(d)) { if (/\.sfc$/i.test(f)) files.push(join(d, f)); }
      else files.push(d);
    }
    for (const f of files) {
      const b = readFileSync(f);
      const ab = b.buffer.slice(b.byteOffset, b.byteOffset + b.length);
      expect(await run(ab, true), f).toBe(await run(ab, false));
      const t = SfcReader.decodeText(ab);
      expect(feats(t, true).list, f + ' 引数').toEqual(feats(t, false).list);
      console.log('一致', f, b.length);
    }
  }, 600000);
});
