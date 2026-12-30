// 【追加 0.9692】SFC の第 2 段の続き。どのフィーチャのどの引数の数も rust/kernels の sxf_sfc.rs が JS の parseInt・parseFloat と同じ決まりで読み
// (SxfArgs の I・D・DL・IL)、JS の数読み (SxfFeatureParser.parseInt・parseDouble・parseDoubleList と、0.9691 の前の道) は消した。
// 0.9691 の JS の読み (tests/unit/ref/sxf-sfc-ts.ts に凍結) と同じ図面を作るかを比べる。SFC (SfcReader.parse) と P21 のフィーチャの形
// (P21Reader.parseInstances → SxfFeatureParser.convert) の両方。図形・レイヤ・ブロック・線種・表題・図面確認と、知らせの数・種類を比べる
// (読めない引数の例外の文は JS の内部の文だったので比べない)。引数 1 つずつの値も、凍結した parseInt などと比べる (JS の空白・16 進・Infinity・長い桁)。
// 乱数の図面の作り方は 0.9691 の試験と同じ。回数は KERNELS_FUZZ (既定 400)、種は KERNELS_SEED。実物は KERNELS_SXF (; で区切ったファイルかフォルダー。
// .sfc と .p21。見本はリポジトリに入れない)。0.9691 の試験 (wasm-kernels-9691) は前の道を消したのでこれに替えた
import crypto from 'node:crypto';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';
// 【変更 0.10971】組み立ては部品 (sxf_feat.rs) に移したので、0.9692〜0.10815 の JS (ref/sxf-10971) を 0.9691 と比べる (部品の側は wasm-kernels-10971)
import { SfcReader, SxfFeatureParser, refP21Instances } from './ref/sxf-10971/sxf-sfc';
import { P21Reader } from '../../src/cad-engine/sxf/p21';
import { ParseWarn } from '../../src/cad-engine/common/model';
import { sxfCutTuning } from '../../src/cad-engine/sxf/p21-text';
import * as R from './ref/sxf-sfc-ts';

const N = Number(process.env.KERNELS_FUZZ || 400);
let seed = Number(process.env.KERNELS_SEED || 9692) >>> 0;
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
async function wrap(f: () => Promise<object> | object): Promise<string> {
  ParseWarn.reset();
  let out: string;
  try { out = 'ok ' + fingerprint(await f()); } catch (e) { out = 'err ' + (e as Error).constructor.name + ': ' + (e as Error).message; }
  return out + ' | ' + JSON.stringify({ count: ParseWarn.count, kinds: ParseWarn.kinds });
}
afterEach(() => { sxfCutTuning.step = 1 << 16; });
/** 0.9691 の P21 のフィーチャの形の道 (P21Reader.parse と同じ版・ヘッダーの値で) */
function p21Pair(text: string) {
  const hv = P21Reader.extractHeaderMetadata(text);
  return [
    () => SxfFeatureParser.convert(refP21Instances(text), hv, SxfFeatureParser.headerVersion(text)),
    () => R.SxfFeatureParser.convert(R.refP21Features(text), hv, R.SxfFeatureParser.headerVersion(text)),
  ] as const;
}
let checkedArgs = 0;
/** 引数 1 つずつ: 文字が同じで、数が凍結した読みと同じ */
function sameArgs(text: string, tag: string) {
  const a = SfcReader.extractFeatures(text), b = R.SfcReader.extractFeatures(text);
  expect(a.length, tag).toBe(b.length);
  const P = R.SxfFeatureParser;
  const num = (v: number) => (Object.is(v, -0) ? '-0' : String(v));
  for (let i = 0; i < a.length; i++) {
    const f = a[i], g = b[i];
    expect([f.id, f.name, f.n], tag).toEqual([g.id, g.name, g.params.length]);
    expect(f.params, tag).toEqual(g.params);
    for (let k = 0; k < f.n; k++) {
      const s = g.params[k];
      const got = [num(f.I(k)), num(f.D(k)), f.DL(k).map(num), f.IL(k).map(num)];
      const want = [num(P.parseInt(s)), num(P.parseDouble(s)), P.parseDoubleList(s).map(num), P.parseIntList(s).map(num)];
      expect(got, tag + ' ' + JSON.stringify(s)).toEqual(want);
      checkedArgs++;
    }
  }
}
async function same(text: string, tag: string) {
  const ab = new TextEncoder().encode(text).buffer as ArrayBuffer;
  expect(await wrap(() => SfcReader.parse(ab, 'x.sfc')), tag).toBe(await wrap(() => R.SfcReader.parse(ab, 'x.sfc')));
  sameArgs(SfcReader.decodeText(ab), tag);
  // 同じフィーチャを P21 のフィーチャの形 (注釈) としても読む
  const [x, y] = p21Pair(text);
  expect(await wrap(x), tag + ' P21').toBe(await wrap(y));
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

// ---- 引数 1 つの書き方 (JS の空白・16 進・Infinity・長い桁など) ----
const WS = [' ', '\t', '\u00a0', '\u1680', '\u2000', '\u200a', '\u2028', '\u2029', '\u202f', '\u205f', '\u3000', '\ufeff', '\u200b', '\u180e', '\u0085'];
const PIECES = ['0', '1', '9', '.', 'e', 'E', '+', '-', 'x', 'X', '0x', '0X', 'a', 'f', 'F', 'g', 'Infinity', 'Inf', 'NaN', '#', '(', ')', ',', "'", '_', '1e400', '9'.repeat(25),
  '0x' + 'f'.repeat(20), '0x1' + '0'.repeat(14) + '1', '0x' + '1'.repeat(40), '0x20000000000001', '0x20000000000003', '0x' + '8'.repeat(33), '00', '漢', '😀', '\\'];
function arg(): string {
  let s = '';
  for (let k = 1 + rnd(6); k > 0; k--) s += rnd(5) ? pick(PIECES) : pick(WS);
  const r = rnd(6);
  if (r === 0) return "'" + s + "'";
  if (r === 1) return "'(" + s + ',' + s + ")'";
  return s;
}

describe('0.9692 SFC の第 2 段の続き (読みは Rust だけ) と 0.9691 の JS の読み', () => {
  test('乱数の図面 (SFC と P21 のフィーチャの形)', async () => {
    for (let i = 0; i < N; i++) {
      const t = drawing();
      sxfCutTuning.step = rnd(4) ? 1 << 16 : 1 + rnd(60);   // 記録の区切りをまたぐ所 (値の写しが回ごと)
      try { await same(t, `#${i}`); } catch (e) { console.log(JSON.stringify(t)); throw e; }
    }
    expect(checkedArgs).toBeGreaterThan(N * 30);   // 試験が空回りしていないこと
  }, 600000);
  test('数の書き方 1 つずつ', async () => {
    for (const n of NUMS) for (const q of [n, "'" + n + "'", " '" + n + "' ", "'\u3000" + n + "'"]) {
      const ps = [q, q, q, q, q, q, q, q];
      const t = 'DATA;\n/*SXF\n#10 = line_feature(' + ps.join(',') + ')\nSXF*/\n/*SXF\n#20 = polyline_feature(' + [q, q, q, q, "'2'", "'(" + n + ',' + n + ")'", '(' + n + ', 1)'].join(',') +
        ')\nSXF*/\n/*SXF\n#30 = text_string_feature(' + [q, q, q, "'a'", q, q, q, q, q, q, q, q, q].join(',') + ')\nSXF*/\n';
      await same(t, JSON.stringify(q));
    }
  });
  test('引数 1 つの値 (乱数の文字)', () => {
    const before = checkedArgs;
    for (let i = 0; i < N * 10; i++) {
      const ps = Array.from({ length: 1 + rnd(6) }, arg);
      const t = 'DATA;\n/*SXF\n#10 = line_feature(' + ps.join(',') + ')\nSXF*/\n';
      try { sameArgs(t, `#${i}`); } catch (e) { console.log(JSON.stringify(t)); throw e; }
    }
    expect(checkedArgs - before).toBeGreaterThan(N * 10);
  }, 600000);
  const dirs = (process.env.KERNELS_SXF || '').split(';').filter(Boolean);
  test.skipIf(!dirs.length)('実物 (KERNELS_SXF)', async () => {
    const files: string[] = [];
    for (const d of dirs) {
      if (statSync(d).isDirectory()) for (const f of readdirSync(d)) { if (/\.(sfc|p21)$/i.test(f)) files.push(join(d, f)); }
      else files.push(d);
    }
    for (const f of files) {
      const b = readFileSync(f);
      const ab = b.buffer.slice(b.byteOffset, b.byteOffset + b.length);
      if (/\.sfc$/i.test(f)) {
        expect(await wrap(() => SfcReader.parse(ab, 'x.sfc')), f).toBe(await wrap(() => R.SfcReader.parse(ab, 'x.sfc')));
        sameArgs(SfcReader.decodeText(ab), f);
      } else {
        const t = P21Reader.decodeText(ab);
        if (t.includes('AP202_mode')) continue;   // AP202 は別の道 (0.6952)
        const [x, y] = p21Pair(t);
        expect(await wrap(x), f).toBe(await wrap(y));
      }
      console.log('一致', f, b.length);
    }
  }, 600000);
});
