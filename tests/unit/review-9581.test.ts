import { describe, expect, it } from 'vitest';
import { jsonScan } from '../../src/app/formats/data/data-read';
const jsonDupKeys = (s: string) => jsonScan(s).dup;   // 【変更 0.13006】数えるのは部品 (json_check.rs)

// 0.9581: jsonDupKeys のキーの覚えを 8 個までは配列にした。Set だけの数え方と同じ結果になるか。
function rnd(seed: number) { let s = seed >>> 0; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32); }
function gen(r: () => number, depth: number): string {
  const t = r();
  if (depth > 3 || t < 0.3) return String(Math.floor(r() * 100));
  if (t < 0.5) { const n = Math.floor(r() * 4); const a: string[] = []; for (let i = 0; i < n; i++) a.push(gen(r, depth + 1)); return '[' + a.join(',') + ']'; }
  const n = Math.floor(r() * 14);
  const parts: string[] = [];
  for (let i = 0; i < n; i++) {
    const k = r() < 0.1 ? 'k\\u0030' : r() < 0.1 ? 'k0' : 'k' + Math.floor(r() * 12);
    parts.push('"' + k + '":' + gen(r, depth + 1));
  }
  return '{' + parts.join(',') + '}';
}
function refCount(text: string): number {
  let n = 0;
  const walk = (src: string) => {
    // 再帰で JSON.parse の reviver を使わず、素朴な字面の読みで数える
    let i = 0;
    const ws = () => { while (/\s/.test(src[i] ?? '')) i++; };
    const str = () => { const s = i; i++; while (src[i] !== '"') { if (src[i] === '\\') i++; i++; } i++; return JSON.parse(src.slice(s, i)) as string; };
    const val = (): void => {
      ws();
      if (src[i] === '{') { i++; const seen = new Set<string>(); ws(); if (src[i] === '}') { i++; return; }
        for (;;) { ws(); const k = str(); if (seen.has(k)) n++; else seen.add(k); ws(); i++; val(); ws(); if (src[i++] === '}') return; } }
      if (src[i] === '[') { i++; ws(); if (src[i] === ']') { i++; return; } for (;;) { val(); ws(); if (src[i++] === ']') return; } }
      if (src[i] === '"') { str(); return; }
      while (i < src.length && !/[,\]}\s]/.test(src[i])) i++;
    };
    val();
  };
  walk(text);
  return n;
}

describe('0.9581 jsonDupKeys の小さな配列', () => {
  it('ランダムな文書で重なりの数が Set で数えたものと同じ', () => {
    const r = rnd(8701);
    for (let t = 0; t < 1500; t++) {
      const doc = gen(r, 0);
      const got = jsonDupKeys(doc);
      const want = refCount(doc);
      expect(got ? got.n : 0, doc).toBe(want);
    }
  });
  it('9 個目以降のキーの重なりも見つける', () => {
    const keys = Array.from({ length: 12 }, (_, i) => `"a${i}":${i}`);
    expect(jsonDupKeys('{' + keys.join(',') + ',"a10":1}')?.n).toBe(1);
    expect(jsonDupKeys('{' + keys.join(',') + '}')).toBeFalsy();
  });
});
