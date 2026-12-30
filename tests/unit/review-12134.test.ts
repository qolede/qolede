// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { normText, normWithMap } from '../../src/common/delivery/fulltext';

describe('0.12134 normText: 変わらない字をまとめて写しても結果は同じ', () => {
  it('乱数の文字列で normWithMap の s と同じ', () => {
    const pool = [...'aZ 　\t\n.。、漢あアー①㈱ＡｂİK𠮷😀', 'ｶ', 'ﾞ', 'ﾟ', '\u3099', '\u309A', '\uD800', '\uDC00'];
    let seed = 1;
    const rnd = (n: number) => { seed = (seed * 48271) % 2147483647; return seed % n; };
    for (let k = 0; k < 20000; k++) {
      let t = '';
      for (let j = rnd(12); j > 0; j--) t += pool[rnd(pool.length)];
      expect(normText(t)).toBe(normWithMap(t).s);
    }
  });
});
describe('0.12134 本文で探す: Office の文書の取り出しを先に始める', () => {
  const src = readFileSync('src/app/delivery/fulltext-search.ts', 'utf8');
  it('小さな覚えていない Office の文書だけを、数を限って先に取り出し、順番が来てから覚える', () => {
    expect(src).toMatch(/t\.kind === 'office' && k < from \+ FULLTEXT_PARSE_AHEAD && !parsing\.has\(k\) && !FullText\.cache\.has\(t\.path\) && t\.file\.size <= FULLTEXT_READ_AHEAD_BYTES/);
    const parse = src.slice(src.indexOf('  async parse('), src.indexOf('  async readPdf('));
    expect(parse).not.toContain('cache.set');
  });
});
