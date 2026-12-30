// 【追加 0.6951】SXF の文字の切り分け (rust/kernels の sxf_text、p21-text の sxfCut) が、0.6950 までの TypeScript (tests/unit/ref/sxf-cut-ts.ts)
// と同じインスタンス・フィーチャ (番号・型の名前・引数の文字、複合インスタンスの印) を作るかを比べる。回数は KERNELS_FUZZ (既定 1500)、種は KERNELS_SEED。
// 乱数の文字には、空白のいろいろ (全角・NBSP・BOM・U+2028 など)・4 バイト文字・注釈・'' と \' の囲み・閉じない括弧や引用符・16 進や長い番号・
// ENDSEC・SXF の終わりの印の 3 つの綴りを混ぜる。記録の区切りをまたぐ所は 1 回の語の数を小さくして見る。
// 実物は KERNELS_SXF (; で区切ったファイルかフォルダー。.p21・.sfc) で比べる。
import { describe, expect, test } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { P21Reader } from '../../src/cad-engine/sxf/p21';
// 【変更 0.10972】AP202 の読みは Rust に移した。前の書き方の関数は凍結した控えで確かめる
import { P21Ap202Parser } from './ref/sxf-10972/sxf-p21';
import { SfcReader } from '../../src/cad-engine/sxf/sfc';
import { ParseWarn } from '../../src/cad-engine/common/model';
import { sxfCutTuning } from '../../src/cad-engine/sxf/p21-text';
import * as Ref from './ref/sxf-cut-ts';
import * as R11 from './ref/sxf-10971/sxf-sfc';

const N = Number(process.env.KERNELS_FUZZ || 1500);
let seed = Number(process.env.KERNELS_SEED || 6701);
const rnd = (n: number) => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return (seed >>> 8) % n; };
const pick = <T>(a: T[]) => a[rnd(a.length)];

const SP = [' ', ' ', '  ', '\n', '\r\n', '\t', '\u3000', '\u00a0', '\ufeff', '\u2028', '\u2003', '\u1680', '\u205f', '\u202f', '\u000b', ' \n '];
const NAMES = ['CARTESIAN_POINT', 'LINE', 'POLYLINE', 'STYLED_ITEM', 'MAPPED_ITEM', 'TEXT_STYLE', 'DRAUGHTING_CALLOUT', 'line_feature', 'composite_curve_feature',
  'layer_feature', 'a', '_x1', 'TEXT_LITERAL', 'COLOUR_RGB', 'name with space', '日本', 'TWO_DIRECTION_REPEAT_FACTOR', 'ONE_DIRECTION_REPEAT_FACTOR', 'constructor'];
const ATOMS = ['1.5', '-2.0E-3', '$', '*', '.T.', '.UNSPECIFIED.', "'abc'", "''", "'it''s'", "'a,b'", "'a;b'", "'(x'", "'日本語'", "'😀'", "'\\X2\\65E5\\X0\\'",
  "\\'sxf\\'", "\\'33°41'24\"\\'", "\\'a\\' b\\'", "\\'\\'", '#12', '#0', '#99999999999999999', '/* c */', '/*x', ' /* , */ ', "'/* not */'", '\u3000', '😀', 'é', ')', '(', ',', ';', "'", '\\', '\\\'', '*/', '/',
  '#0x1F', '# 12', '(#1,#2)', '( #3 , x, #0x4)', '0', '-0', '#-3', '1e400', '.5', '-', 'e5', '5e', '1.e3', '+.5E-2', '#12345678901234567', '(😀', '(1😀'];
function sp() { return rnd(3) ? '' : pick(SP); }
function param(d = 0): string {
  const r = rnd(10);
  if (r < 6 || d > 2) return sp() + pick(ATOMS) + sp() + (rnd(5) ? '' : pick(ATOMS));
  if (r < 8) return sp() + '(' + Array.from({ length: rnd(4) }, () => param(d + 1)).join(',' + sp()) + ')' + sp();
  return pick(NAMES) + '(' + Array.from({ length: rnd(3) }, () => param(d + 1)).join(',') + ')';
}
function idText() { return pick(['12', '1', '0', '-3', '+4', '0x1F', ' 7 ', '\u30005', '123456789012345678', '00000000000000001', 'x', '', '9007199254740993', '-0', '1e3']); }
const EXTRA = ['GEOMETRIC_REPRESENTATION_ITEM()', 'ONE_DIRECTION_REPEAT_FACTOR(#3)', 'TWO_DIRECTION_REPEAT_FACTOR( #4)', 'ONE_DIRECTION_REPEAT_FACTOR(x)',
  'LENGTH_MEASURE(2.5)', 'BOX_SLANT_ANGLE(0.1)', 'BOX_SLANT_ANGLE ( -.5e-2x)', 'BOX_SLANT_ANGLE(e)', 'TEXT_STYLE_WITH_SPACING(LENGTH_MEASURE(1.5))', 'TEXT_STYLE_WITH_SPACING ( LENGTH_MEASURE ( +5E3 ) )',
  'TEXT_STYLE_WITH_SPACING(X)', "TEXT_STYLE('a',#7)", "TEXT_STYLE ( 'a' , ( #8 , #9 ) )", "TEXT_STYLE('a',#0x10)", "TEXT_STYLE('a',$)", 'TEXT_STYLE(#1)', 'XTEXT_STYLE(1,#2)',
  'TERMINATOR_SYMBOL(#12)', 'TERMINATOR_SYMBOL ( # 13)', 'TERMINATOR_SYMBOL(#123456789012345678)', 'ATERMINATOR_SYMBOL(#5)', 'DRAUGHTING_CALLOUT((#1,#2,#3))', 'DRAUGHTING_CALLOUT((#1,#0x2))',
  'DRAUGHTING_CALLOUT(( #4 , $ , 5x ))', 'DRAUGHTING_CALLOUT(#99999999999999999)', 'MAPPED_ITEM(#1,#2)', 'MAPPED_ITEM(\'x\',#2)', 'MAPPED_ITEM((#5,#6),0)', 'MAPPED_ITEM(#1)', 'MAPPED_ITEM',
  "STYLED_ITEM('',(#3),#4)", "STYLED_ITEM('a''b',/*c*/#4)", 'STYLED_ITEM', 'REPRESENTATION_ITEM(\'\')', '(', ')', "'", '/* x */', 'TEXT_STYLE\u3000(\'q\',#3)'];
function inst(): string {
  const params = Array.from({ length: rnd(5) }, () => param()).join(',' + sp());
  const k = rnd(20);
  if (k === 0) return '#' + idText() + sp() + '=' + sp() + '(' + Array.from({ length: 1 + rnd(3) }, () => pick(NAMES) + sp() + '(' + params + ')').join(sp()) + ')' + sp() + ';';
  if (k <= 3) return '#' + idText() + '=(' + pick(['STYLED_ITEM', 'MAPPED_ITEM', 'TEXT_STYLE', 'DRAUGHTING_CALLOUT', 'TEXT_STYLE_WITH_SPACING', 'TERMINATOR_SYMBOL']) + '(' + params + ')' +
    Array.from({ length: rnd(4) }, () => sp() + pick(EXTRA)).join('') + ');';
  return '#' + idText() + sp() + '=' + sp() + pick(NAMES) + sp() + '(' + params + ')' + sp() + (rnd(15) ? ';' : '');
}
function feature(): string {
  const params = Array.from({ length: rnd(6) }, () => param()).join(',' + sp());
  const body = (rnd(10) ? '' : pick(ATOMS)) + '#' + idText() + sp() + '=' + sp() + pick(NAMES) + sp() + '(' + params + ')' + (rnd(8) ? '' : pick(ATOMS));
  return '/*SXF' + pick(['', '3', '3.1', ' x']) + (rnd(12) ? '\n' : '') + sp() + body + sp() + pick(['\nSXF*/', '\nSXF3*/', '\nSXF3.1*/', 'SXF*/', '*/', '\nSXF3.1 */', '']);
}
function junk(): string { return pick(['ENDSEC;', 'ENDSEC', '/* note */', '/*', '*/', ';', "'", '#', '=', 'DATA;', '\n', 'x', '😀', '\u3000', 'SXF*/']); }
function text(kind: number) {
  const n = rnd(30);
  const parts: string[] = [];
  for (let i = 0; i < n; i++) {
    const r = rnd(12);
    parts.push(r < 1 ? junk() : (kind === 2 || (kind === 1 && r < 5)) ? feature() : inst());
    parts.push(pick(['\n', '\r\n', '', ' ', '\n\n']));
  }
  if (rnd(3) === 0) parts.push('ENDSEC;');
  return parts.join('');
}

// 【変更 0.9692】フィーチャの形・SFC の切り分けは引数の数も読む物 (SxfFeat) を返すので、番号・名前・引数の文字だけにして比べる
const plainFeats = (v: unknown) => (Array.isArray(v) && v.every(x => x && typeof x === 'object' && 'params' in x) ? v.map(x => ({ id: x.id, name: x.name, params: x.params })) : v);
const res = (f: () => unknown) => { try { return plainFeats(f()); } catch (e) { return ['throw', String(e)]; } };
function cutAp202(ds: string, ref: boolean) {
  const m = new Map(), c = new Map();
  const r = res(() => (ref ? Ref.P21Ap202Parser : P21Ap202Parser).parseAp202Instances(ds, m, c));
  return { r, m: [...m.entries()], c: [...c.entries()] };
}
// 【変更 0.10971】parseInstances・extractFeatures (切り分けの mode 5・4) は src から無くなった (mode 6・7 が部品の中で図面まで作る)。0.10815 の写し (ref/sxf-10971) で比べる
function cutP21(t: string, ref: boolean) { return res(() => (ref ? Ref.P21Reader.parseInstances(t) : R11.refP21Instances(t))); }
function cutSfc(t: string, ref: boolean) {
  ParseWarn.reset();
  const f = res(() => (ref ? Ref.SfcReader : R11.SfcReader).extractFeatures(t));
  return { f, skips: ParseWarn.count };
}
function check(t: string, tag: string) {
  expect(cutAp202(t, false), tag + ' ap202').toEqual(cutAp202(t, true));
  expect(cutP21('DATA;' + t, false), tag + ' p21').toEqual(cutP21('DATA;' + t, true));
  expect(cutSfc('DATA;' + t, false), tag + ' sfc').toEqual(cutSfc('DATA;' + t, true));
}

describe('0.6951 SXF の切り分け (Rust) と 0.6950 の TypeScript', () => {
  test('乱数の文字 (AP202・フィーチャの形・SFC の 3 つの読み)', () => {
    let complex = 0, plain = 0, feats = 0;
    for (let i = 0; i < N; i++) {
      const t = text(i % 3);
      sxfCutTuning.step = rnd(4) ? 1 << 16 : 1 + rnd(40);
      try { check(t, `#${i}`); } catch (e) { console.log(JSON.stringify(t)); throw e; } finally { sxfCutTuning.step = 1 << 16; }
      const a = cutAp202(t, true), f = cutSfc('DATA;' + t, true).f;
      complex += a.c.length; plain += a.m.length; if (Array.isArray(f)) feats += f.length;
    }
    // 乱数の文字が、複合インスタンス・素のインスタンス・フィーチャを十分に含むこと (試験が空回りしていないこと)
    expect(complex).toBeGreaterThan(N / 5);
    expect(plain).toBeGreaterThan(N);
    expect(feats).toBeGreaterThan(N);
  });
  test('-0 と NaN の番号・空', () => {
    for (const t of ['', '#-0=A(1);', '#=A(1);', '#x=B(2);', '#0x10=C(3);', '#1=(A(1)B(2))', '#1=(A(1)B(2)', "#1=A('x;y');#2=B(1)", '/*SXF\n#5 = a(1)\nSXF*/', '#1=A(1);ENDSEC;#2=B(2);'])
      check(t, JSON.stringify(t));
    const m = new Map();
    P21Ap202Parser.parseAp202Instances('#-0=A(1);', m, new Map());
    expect(Object.is([...m.values()][0].id, -0)).toBe(true);
  });
  const dirs = (process.env.KERNELS_SXF || '').split(';').filter(Boolean);
  test.skipIf(!dirs.length)('実物 (KERNELS_SXF)', () => {
    const files: string[] = [];
    for (const d of dirs) {
      if (statSync(d).isDirectory()) for (const f of readdirSync(d)) { if (/\.(p21|sfc)$/i.test(f)) files.push(join(d, f)); }
      else files.push(d);
    }
    for (const f of files) {
      const b = readFileSync(f);
      const ab = b.buffer.slice(b.byteOffset, b.byteOffset + b.length);
      const isSfc = /\.sfc$/i.test(f);
      const t = isSfc ? SfcReader.decodeText(ab) : P21Reader.decodeText(ab);
      const ds = t.indexOf('DATA;');
      if (isSfc) expect(cutSfc(t, false), f).toEqual(cutSfc(t, true));
      else if (t.includes('AP202_mode')) expect(cutAp202(t.substring(ds + 5), false), f).toEqual(cutAp202(t.substring(ds + 5), true));
      else expect(cutP21(t, false), f).toEqual(cutP21(t, true));
      console.log('一致', f, b.length);
    }
  }, 600000);
});
