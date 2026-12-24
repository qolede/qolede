// @vitest-environment happy-dom
// 【追加 0.5101】速さのレビュー 10 巡目 1 回目 (95 回目): JSON の字下げ (R1) と重なった名前の数え (R2) を、0.5081 までの書き方と同じ結果か比べる
import { describe, expect, test } from 'vitest';
import { DataRead, jsonScan } from '../../src/app/formats/data/data-read';
const jsonDupKeys = (s: string) => jsonScan(s).dup;   // 【変更 0.11946】数えるのは部品 (json_check.rs)

// 0.5081 までの書き方 (比べる基準。字下げの上限は 4 倍 + 1 MB)
function oldReindent(src: string): string | null {
  const out: string[] = [];
  let depth = 0, i = 0, size = 0;
  const budget = src.length * 4 + 1024 * 1024;
  const nl = () => { size += 1 + depth * 2; return '\n' + '  '.repeat(depth); };
  const ws = (c: number) => c === 0x20 || c === 9 || c === 10 || c === 13;
  const nextNonWs = (k: number) => { while (k < src.length && ws(src.charCodeAt(k))) k++; return k; };
  while (i < src.length) {
    const c = src[i];
    if (ws(src.charCodeAt(i))) { i++; continue; }
    if (c === '"') { let j = i + 1; while (j < src.length && src[j] !== '"') j += src[j] === '\\' ? 2 : 1; out.push(src.slice(i, j + 1)); i = j + 1; }
    else if (c === '{' || c === '[') { const k = nextNonWs(i + 1); if (src[k] === (c === '{' ? '}' : ']')) { out.push(c + src[k]); i = k + 1; continue; } depth++; out.push(c + nl()); i++; if (size > budget) return null; }
    else if (c === '}' || c === ']') { depth--; out.push(nl() + c); i++; }
    else if (c === ',') { out.push(',' + nl()); i++; if (size > budget) return null; }
    else if (c === ':') { out.push(': '); i++; }
    else { let j = i; while (j < src.length && !ws(src.charCodeAt(j)) && !',:]}'.includes(src[j])) j++; out.push(src.slice(i, j)); i = j; }
  }
  return out.join('');
}
function oldDup(src: string): { n: number; first: string } | null {
  const stack: { keys: Set<string> | null; path: string; key: string | null; idx: number }[] = [];
  let n = 0, first = '', i = 0, expectKey = false;
  const L = src.length;
  while (i < L) {
    const c = src.charCodeAt(i);
    if (c === 34) {
      let j = i + 1;
      while (j < L && src.charCodeAt(j) !== 34) j += src.charCodeAt(j) === 92 ? 2 : 1;
      const top = stack[stack.length - 1];
      if (top?.keys && expectKey) {
        let k: string;
        try { k = JSON.parse(src.slice(i, j + 1)); } catch { k = src.slice(i + 1, j); }
        if (top.keys.has(k)) { n++; if (!first) first = (top.path ? top.path + '.' : '') + k; } else top.keys.add(k);
        top.key = k; expectKey = false;
      }
      i = j + 1; continue;
    }
    if (c === 123 || c === 91) {
      const top = stack[stack.length - 1];
      const path = top ? (top.keys ? (top.path ? top.path + '.' : '') + (top.key ?? '') : top.path + '[' + top.idx + ']') : '';
      stack.push({ keys: c === 123 ? new Set() : null, path, key: null, idx: 0 });
      expectKey = c === 123;
    } else if (c === 125 || c === 93) { stack.pop(); expectKey = false; }
    else if (c === 44) { const top = stack[stack.length - 1]; if (top) { if (top.keys) expectKey = true; else top.idx++; } }
    i++;
  }
  return n ? { n, first } : null;
}

// 乱数で JSON を作る (名前の重なり・エスケープ・空の入れ物・空白を混ぜる)
function rng(seed: number) { let x = seed >>> 0 || 1; return () => { x ^= x << 13; x ^= x >>> 17; x ^= x << 5; return (x >>> 0) / 4294967296; }; }
function gen(r: () => number, d: number): string {
  const sp = () => [' ', '', '\n  ', '\t', ''][Math.floor(r() * 5)];
  const str = () => '"' + ['a', 'b', 'x\\"y', '\\\\', 'é,:{}[]', 'k\\u0041', 'b\\\\'][Math.floor(r() * 7)] + '"';
  const t = r();
  if (d > 4 || t < 0.3) return [str(), '12', '-0.5e-3', 'true', 'null', '1e400', '[]', '{ }'][Math.floor(r() * 8)];
  const m = Math.floor(r() * 5);
  if (t < 0.6) return '[' + sp() + Array.from({ length: m }, () => gen(r, d + 1)).join(sp() + ',' + sp()) + sp() + ']';
  return '{' + sp() + Array.from({ length: m }, () => str() + sp() + ':' + sp() + gen(r, d + 1)).join(',' + sp()) + sp() + '}';
}

describe('R1 字下げ: 0.5081 までと同じ文字', () => {
  test('乱数で作った 3,000 個', () => {
    const r = rng(5101);
    for (let k = 0; k < 3000; k++) {
      const s = gen(r, 0);
      JSON.parse(s);
      expect(DataRead.reindentJson(s)).toBe(oldReindent(s));
    }
  });
  test('決まった形', () => {
    for (const s of ['{}', '[]', '{ }', '[ ]', '"s"', '12', '{"a":[1,2,{"b":"x\\"y"}],"c":{}}', '  [ 1 , 2 ]  ', '{"k\\\\":"v\\\\","q":"\\\\\\""}', '[[[[]]]]', '["a,b:c{d}"]'])
      expect(DataRead.reindentJson(s)).toBe(oldReindent(s));
    expect(DataRead.reindentJson('['.repeat(5000) + ']'.repeat(5000))).toBeNull();   // 上限を超えたら止める (今までどおり)
  });
  test('大きな 1 行の JSON (5 万件) も同じ', () => {
    const s = JSON.stringify(Array.from({ length: 50000 }, (_, i) => ({ id: i, name: '区画' + i, c: [[139.1, 35.2], [139.2, 35.3]], e: {} })));
    expect(DataRead.reindentJson(s)).toBe(oldReindent(s));
  });
});

describe('R2 重なった名前: 0.5081 までと同じ数・道筋', () => {
  test('乱数で作った 3,000 個', () => {
    const r = rng(95);
    let found = 0;
    for (let k = 0; k < 3000; k++) {
      const s = gen(r, 0);
      const a = jsonDupKeys(s);
      if (a) found++;
      expect(a).toEqual(oldDup(s));
    }
    expect(found).toBeGreaterThan(100);   // 重なりのある例も十分に試している
  });
  test('エスケープした名前は読んでから比べる ("\\u0041" と "A" は同じ名前)', () => {
    expect(jsonDupKeys('{"x":[{"A":1,"\\u0041":2}]}')).toEqual({ n: 1, first: 'x[0].A' });
    expect(jsonDupKeys('{"a":[[{"q":1}],[{"q":1,"q":2}]]}')).toEqual({ n: 1, first: 'a[1][0].q' });
  });
});
