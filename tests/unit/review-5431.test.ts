// 【追加 0.5431】108 回目のコード全体レビュー (速さ 2/10、13 巡目) で直した所の試験。採否は docs/changes/5431.md
//   WsFields (common/num-text) が line.trim().split(/\s+/) と Number と同じ値・同じ欄の数になるか
import { describe, expect, test } from 'vitest';
import { WsFields } from '../../src/common/num-text';

const SP = [' ', '\t', '  ', '　', ' ', ' ', '﻿', '\r', '\v', '\f', ' '];
const TOK = ['1', '-2.5', '+3', '.5', '5.', '1e5', '-1E-3', '0x1F', 'Infinity', '-Infinity', 'nan', 'abc', '1_0', '12345678901234567890', '1.2.3', '-0', '0', '1e400', '9007199254740993', '\u00051', '１２'];
let seed = 11;
const rnd = (k: number) => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed % k; };
const same = (a: number, b: number) => Object.is(a, b) || (Number.isNaN(a) && Number.isNaN(b));

describe('0.5431 R1 WsFields', () => {
  test('乱数の行 20,000 通りで split と Number と同じ', () => {
    const f = new WsFields();
    for (let n = 0; n < 20000; n++) {
      let line = '';
      for (let k = rnd(9); k > 0; k--) line += (rnd(3) ? SP[rnd(SP.length)] : '') + (rnd(4) ? TOK[rnd(TOK.length)] : String((rnd(2000000) - 1000000) / 10 ** rnd(8)));
      if (rnd(4) === 0) line += SP[rnd(SP.length)];
      const t = line.trim().split(/\s+/);
      f.set(line);
      expect(f.count).toBe(t.length);
      for (let i = -1; i < t.length + 2; i++) {
        const want = Number(t[i]);
        if (!same(f.num(i), want)) throw new Error(JSON.stringify(line) + ' ' + i + ' ' + f.num(i) + ' ' + want);
      }
    }
  });
  test('空の行は [""] と同じ (0 番目は 0、欄の数は 1)', () => {
    const f = new WsFields().set('  　 ');
    expect(f.count).toBe(1); expect(f.num(0)).toBe(0); expect(f.num(1)).toBeNaN();
  });
  test('長い行 (欄 100)', () => {
    const line = Array.from({ length: 100 }, (_, i) => String(i * 1.5)).join(' ');
    const f = new WsFields().set(line);
    expect(f.count).toBe(100); expect(f.num(99)).toBe(148.5);
  });
});
