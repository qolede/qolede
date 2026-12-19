// 【追加 0.9991】YAML の読みを rust/kernels (yaml.rs、saphyr-parser) に移したものが、0.9990 までの js-yaml 5.6.0 の loadAll と
// Core Schema (安全な整数の外の 10 進の整数は字面のまま) と同じ値・同じ形 (別名の共有・循環) を返すかを比べる。
// js-yaml は比べるためだけに devDependencies に残した (配る HTML には入らない)。
// 回数は KERNELS_FUZZ (既定 3000)、種は KERNELS_SEED。YAML の試験集 (github.com/yaml/yaml-test-suite の data 枝) は
// KERNELS_YAML_SUITE=フォルダー で全部比べる (リポジトリには入れない)。
// 前と違ってよいのは、壊れた YAML のうち js-yaml が断り saphyr-parser が読むもの (流れの中の字下げの不足など。YAML 試験集の
// 誤りの例はどちらも断る) と、読めないときの知らせの文 (構文の誤りは saphyr-parser の文) だけ。
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, test } from 'vitest';
import { CORE_SCHEMA, intCoreTag, loadAll } from 'js-yaml';
import { YamlError, yamlLoadAll } from '../../src/app/formats/data/yaml-kernels';
import { DataRead, JsonNum } from '../../src/app/formats/data/data-read';

const N = Number(process.env.KERNELS_FUZZ || 3000);
let seed = Number(process.env.KERNELS_SEED || 9991) >>> 0;
const rnd = (n: number) => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return n <= 0 ? 0 : Math.floor((seed / 4294967296) * n); };

// 0.9990 までの data-read.ts の YAML_SCHEMA (そのまま)
const OLD_SCHEMA = CORE_SCHEMA.withTags({
  ...intCoreTag,
  resolve: (src: string, explicit: boolean, tag: string) => {
    const v = intCoreTag.resolve(src, explicit, tag);
    return typeof v === 'number' && !Number.isSafeInteger(v) && /^[-+]?\d+$/.test(src.trim()) ? new JsonNum(src.trim().replace(/^\+/, '')) as unknown as number : v;
  }
});
type R = { docs: unknown[] } | { err: string; line: number; col: number };
const oldRead = (t: string): R => { try { return { docs: loadAll(t, { schema: OLD_SCHEMA }) }; } catch (e: any) { return { err: e.reason || e.message, line: e.mark?.line, col: e.mark?.column }; } };
const newRead = (t: string): R => { try { return { docs: yamlLoadAll(t, (s) => new JsonNum(s)) }; } catch (e) { if (e instanceof YamlError) return { err: e.message, line: e.line, col: e.column }; throw e; } };

/** 形まで同じか (数は Object.is、JsonNum は字面、入れ物は鍵の順と、同じ物を指す所・循環が対応するか) */
function same(a: unknown, b: unknown): boolean {
  const ma = new Map<object, object>(), mb = new Map<object, object>();
  const eq = (x: any, y: any): boolean => {
    if (x instanceof JsonNum || y instanceof JsonNum) return x instanceof JsonNum && y instanceof JsonNum && x.raw === y.raw;
    if (typeof x !== 'object' || x === null || typeof y !== 'object' || y === null) return Object.is(x, y);
    if (ma.has(x) || mb.has(y)) return ma.get(x) === y && mb.get(y) === x;
    ma.set(x, y); mb.set(y, x);
    if (Array.isArray(x) !== Array.isArray(y) || Object.getPrototypeOf(x) !== Object.getPrototypeOf(y)) return false;
    const kx = Object.keys(x), ky = Object.keys(y);
    return kx.length === ky.length && kx.every((q, j) => q === ky[j]) && kx.every(q => eq(x[q], y[q]));
  };
  return eq(a, b);
}
/** 値の誤り (js-yaml と同じ文にしたもの) */
const VALUE_ERRORS = /^(duplicated mapping key|object-based map does not support complex keys|nesting exceeded maxDepth \(100\)|cannot resolve a node with|unknown (scalar|sequence|mapping) tag)/;
// js-yaml の誤り: 字下げした「 ---」「 ...」も文書の区切りと読む (YAML 1.2 では行頭だけが区切りで、字下げしたものは字)。saphyr-parser は字と読む
const JSYAML_BUG = /^[ \t]+(---|\.\.\.)(\s|$)/m;
function check(t: string, label: string, strictErrors = true) {
  const a = oldRead(t), b = newRead(t);
  if (JSYAML_BUG.test(t)) return 'jsyamlBug';
  if ('docs' in a && 'docs' in b) { if (!same(a.docs, b.docs)) throw new Error(label + ': 値が違う ' + JSON.stringify(t).slice(0, 300)); return 'ok'; }
  if ('err' in a && 'err' in b) {
    // 値の誤りは同じ文で出す (位置は空の鍵などで違いうる。普通の鍵の位置は下の DataRead の試験で見る) (今の側も値の誤りのとき。構文の誤りと見るものは saphyr-parser の文)
    if (strictErrors && VALUE_ERRORS.test(a.err) && VALUE_ERRORS.test(b.err) && a.err !== b.err) throw new Error(label + ': 値の誤りが違う ' + a.err + ' ' + a.line + ' / ' + b.err + ' ' + b.line + ' ' + JSON.stringify(t).slice(0, 200));
    return 'err';
  }
  return 'err' in a ? 'oldErr' : 'newErr';
}

const SEEDS = [
  'a: 1\nb: [x, y, {z: 3}]\nc: "q"\n',
  '- &a {k: v}\n- *a\n- [*a, *a]\n',
  'x: &r [1, *r]\n',
  '---\nfoo: bar\n...\n---\n- 1\n- 2.5\n- .inf\n- -.Inf\n- .nan\n- 0x1F\n- 0o17\n- 9007199254740993\n- -0\n- 1e999\n',
  'key: |\n  line1\n  line2\n\nf: >-\n  folded\n  text\n',
  '? complex\n: value\n"quoted": \'single\'\nnull: ~\ntrue: false\n1.0: one\n',
  'a: !!str 12\nb: !!int "0b101"\nc: !!float "1"\nd: !!null ""\ne: !!bool "True"\nf: !!map {}\ng: ! 12\n',
  '%TAG ! tag:yaml.org,2002:\n---\n!int 3\n',
  '__proto__: {polluted: 1}\nconstructor: 2\n',
  '日本語の鍵: 値\n配列:\n  - 一\n  - 二\n',
  '{a: [1, 2, {b: c}], "d": e}\n',
  '- - - - deep\n',
  '- [a, b]: c\n',
  'a: 1\na: 2\n',
  '+12: plus\n007: seven\n0o: no\n.5: half\n1_000: under\n',
];
const ATOMS = [' ', '\n', ':', '- ', '? ', '&a ', '*a', '!!str ', '!!int ', '!!map ', '!!seq ', '"', "'", '#', '{', '}', '[', ']', ',', '|', '>', '\t', '0x1F', '1e5', '.inf', '-0', '9007199254740993', 'null', 'True', '~', '<<', '__proto__', '---\n', '...\n', '0o17', '+12', '.5', '1.', '0b101', '!!float ', '!!null ', '!!bool ', '!', '!foo ', '漢字', '\\u00e9'];

describe('0.9991 YAML の読み (yaml.rs) と js-yaml', () => {
  test('決めた例', () => {
    for (const t of SEEDS) check(t, '例');
    // 入れ子の上限 (js-yaml は節の深さ 100 で止める。鍵の字と空の値は数えない)
    for (const d of [98, 99, 100]) check('['.repeat(d) + ']'.repeat(d), 'flow' + d);
    for (const d of [97, 98, 99, 100]) { let t = ''; for (let i = 0; i < d; i++) t += ' '.repeat(i) + 'k:\n'; check(t, 'mapempty' + d); check(t + ' '.repeat(d) + 'v', 'mapv' + d); }
    expect(newRead('a: 1\na: 2')).toMatchObject({ err: 'duplicated mapping key' });
    expect(newRead('99999999999999999999: a')).toMatchObject({ err: 'object-based map does not support complex keys' });
    const big = newRead('- 9007199254740993\n- +9007199254740993\n- 0x20000000000001') as { docs: unknown[][] };
    expect((big.docs[0][0] as JsonNum).raw).toBe('9007199254740993');
    expect((big.docs[0][1] as JsonNum).raw).toBe('9007199254740993');
    expect(big.docs[0][2]).toBe(9007199254740992);
    const cyc = newRead('x: &r [1, *r]') as { docs: any[] };
    expect(cyc.docs[0].x[1]).toBe(cyc.docs[0].x);
    const proto = newRead('__proto__: {p: 1}') as { docs: any[] };
    expect(Object.getPrototypeOf(proto.docs[0])).toBe(Object.prototype);
    expect(Object.keys(proto.docs[0])).toEqual(['__proto__']);
  });
  test('乱した入力 (' + N + ' 回)', () => {
    const tally: Record<string, number> = {};
    for (let n = 0; n < N; n++) {
      let x = SEEDS[rnd(SEEDS.length)];
      for (let j = 1 + rnd(4); j > 0; j--) {
        const p = rnd(x.length + 1), r = rnd(10);
        if (r < 4) x = x.slice(0, p) + ATOMS[rnd(ATOMS.length)] + x.slice(p);
        else if (r < 7) x = x.slice(0, p) + x.slice(p + 1 + rnd(3));
        else x = x.slice(0, p) + x[rnd(x.length)] + x.slice(p + 1);
      }
      const k = check(x, '乱 ' + n);
      tally[k] = (tally[k] || 0) + 1;
    }
    // 前が断り今は読むものは少しだけ (壊れた YAML への寛さの違い)。今が断り前が読むものは無い
    expect(tally.newErr || 0).toBeLessThanOrEqual(Math.ceil(N / 1000));
    expect(tally.oldErr || 0).toBeLessThanOrEqual(Math.ceil(N / 200));
    expect(tally.ok).toBeGreaterThan(N / 4);
  });
  test.skipIf(!process.env.KERNELS_YAML_SUITE)('YAML の試験集 (KERNELS_YAML_SUITE)', () => {
    const dir = process.env.KERNELS_YAML_SUITE!;
    const tally: Record<string, number> = {};
    for (const id of fs.readdirSync(dir)) {
      const one = path.join(dir, id, 'in.yaml');
      const files = fs.existsSync(one) ? [one] : fs.readdirSync(path.join(dir, id)).map(x => path.join(dir, id, x, 'in.yaml')).filter(f => fs.existsSync(f));
      for (const f of files) { const k = check(fs.readFileSync(f, 'utf8'), f); tally[k] = (tally[k] || 0) + 1; }
    }
    expect(tally.oldErr || 0).toBe(0);
    expect(tally.newErr || 0).toBe(0);
  });
  test('木の表示の入口 (DataRead.parse) の知らせ', () => {
    expect(() => DataRead.parse('a: [1, 2', 'yaml')).toThrow(/^\d+ 行 \d+ 桁: /);
    expect(() => DataRead.parse('a: 1\na: 2', 'yaml')).toThrow('2 行 1 桁: duplicated mapping key');
    const p = DataRead.parse('a: 1\n---\nb: 2', 'yaml');
    expect(p.top.map(e => e.k)).toEqual(['文書 1', '文書 2']);
  });
});
