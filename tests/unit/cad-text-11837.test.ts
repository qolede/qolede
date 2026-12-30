// 【追加 0.11114】図面の文字の書き方の印を直す所 (decodeCadTextCodes) を rust/kernels の cad_mtext.rs に移した答え合わせ。
//   凍結した前の TypeScript (tests/unit/ref/cad-text-ts.ts) と乱数の文字で比べる。KERNELS_FUZZ で回数、KERNELS_SEED で乱数の種
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { decodeCadTextCodes } from '../../src/cad-engine/common/model';
import { decodeCadTextCodes as ref } from './ref/cad-text-ts';
import { restoreTextDecoder, useBrowserTextDecoder } from './ref/textdecoder-whatwg';

// \M+ の 2 バイトの字は、比べる相手にもブラウザと同じ字の TextDecoder を渡す (Node の TextDecoder (ICU) は Big5・韓国語・Shift_JIS の一部が違う)
beforeAll(useBrowserTextDecoder);
afterAll(restoreTextDecoder);

const N = Number(process.env.KERNELS_FUZZ || 20000);
let seed = Number(process.env.KERNELS_SEED || 11837) >>> 0;
const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed >>> 8; };   // 【変更 0.11181】下の桁は周期が短いので上の桁を使う
const pick = <T,>(a: readonly T[]): T => a[rnd() % a.length];
const TOK = ['\\S', '\\s', '^', '/', '#', ';', ' ', '\u3000', '\ufeff', '\n', '\\U+', '\\u+', '\\M+', '\\', '%%', '%', 'd', 'D', 'c', 'C', 'p', 'o', 'U', 'k', 'x',
  '0', '1', '2', '3', '5', '6', '9', 'A', 'f', 'G', '00', '41', '255', '256', '031', '82A0', '8ABF', '8E9A', 'FFFE', 'A1A1', 'B0A1', 'ABCD', '0041', 'D800', 'DC00',
  'あ', '漢', '\ud800', '\udc00', '\uFFFD', '{', '}', '\\P'];

describe('図面の文字の書き方の印 (cad_mtext.rs) と前の TypeScript', () => {
  test(`乱数の文字 ${N} 個`, () => {
    for (let t = 0; t < N; t++) {
      let s = '';
      for (let n = rnd() % 14; n > 0; n--) s += pick(TOK);
      expect(decodeCadTextCodes(s), JSON.stringify(s)).toBe(ref(s));
    }
  });
  test('\\M+ の 2 バイトの字すべて (5 種 × 65,536)', () => {
    for (let n = 1; n <= 5; n++) for (let c = 0; c < 65536; c++) {
      const s = '\\M+' + n + c.toString(16).toUpperCase().padStart(4, '0') + 'x';
      expect(decodeCadTextCodes(s), s).toBe(ref(s));
    }
  }, 600_000);
  test('決まった例', () => {
    for (const s of ['', '50%%%d', '30%%d %%c50 %%p1 %%065', '\\M+18ABF\\M+18E9A図', '\\M+4ABCD', '\\M+2A4A1', '\\M+3B0A1', '\\M+5B0A1', '\\M+1FFFE', '\\S 1 ^ 2 ;x',
      '\\S^;', '\\S1/;', '\\S;1/2;', '\\U+0041\\U+004', '%%255%%256%%031%%032', '\\S\\U+0041#b;', '\\U+005CS1^2;', 'a'.repeat(100000) + '%%d'])
      expect(decodeCadTextCodes(s), JSON.stringify(s.slice(0, 40))).toBe(ref(s));
  });
});
