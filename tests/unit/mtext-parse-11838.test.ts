// 【追加 0.11121】MTEXT の書式の読み (parseMtext) を rust/kernels の cad_mtext.rs に移した答え合わせ。
//   凍結した前の TypeScript (tests/unit/ref/mtext-ts.ts) と乱数の文字で、段落・字・書式の物とその分け合いが同じか比べる。
//   KERNELS_FUZZ で回数、KERNELS_SEED で乱数の種
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { parseMtext } from '../../src/cad-engine/common/mtext';
import { decodeCadTextCodes } from '../../src/cad-engine/common/model';
import { parseMtext as ref } from './ref/mtext-ts';
import { restoreTextDecoder, useBrowserTextDecoder } from './ref/textdecoder-whatwg';

beforeAll(useBrowserTextDecoder);
afterAll(restoreTextDecoder);
const N = Number(process.env.KERNELS_FUZZ || 20000);
let seed = Number(process.env.KERNELS_SEED || 11838) >>> 0;
const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed >>> 8; };   // 【変更 0.11181】下の桁は周期が短いので上の桁を使う
const pick = <T,>(a: readonly T[]): T => a[rnd() % a.length];
const TOK = ['\\P', '\\X', '\\N', '\\~', '\\L', '\\l', '\\O', '\\o', '\\K', '\\k', '\\H', '\\W', '\\T', '\\Q', '\\C', '\\c', '\\A', '\\f', '\\F', '\\p', '\\S', '\\U+', '\\M+',
  '\\\\', '\\{', '\\}', '\\', '\\Z', '\\h', '{', '}', '\n', '\r', '\t', ';', '|', 'b1', 'i1', 'b0', 'x', '2.5', '-1', '.5', '1e3', '1e', '+3', '1.', '0', '256', '257', '1e999',
  'NaN', 'Arial', 'txt.shx', 'a.TTF', 'b.x', 'c.abcde', 'd.Ab12', 'e.ab', '\\H-2x;', '\\W-0.5x;', '\\T-3x', '\\FROMANS.ab1x;', 'i', 'l', 'r', 'q', 'qc', 'qr', 'q*', 'i*', 't', 'tc', 'tr', 't*', ',', 'b', 'a', 's', '^', '/', '#',
  '%%', '%%u', '%%U', '%%o', '%%k', '%%\u212a', '%%%', '%%d', '%%c', '%%065', ' ', '\u3000', 'あ', '\ud800', '\uFDD0', '0041', '82A0', 'abc'];
const BASES = [undefined, {}, { wf: 0.8 }, { obl: 15, wf: 2 }, { h: undefined }, { ul: true, st: true }, { font: 'x' }];

function ser(v: unknown, seen: Map<object, string>): unknown {
  if (typeof v === 'number') return Object.is(v, -0) ? '-0' : Number.isNaN(v) ? 'NaN' : v === Infinity ? 'Inf' : v === -Infinity ? '-Inf' : v;
  if (v === undefined) return '<undef>';
  if (v === null || typeof v !== 'object') return v;
  const s = seen.get(v);
  if (s !== undefined) return '[seen ' + s + ']';
  seen.set(v, String(seen.size));
  if (Array.isArray(v)) return v.map(x => ser(x, seen));
  const o: Record<string, unknown> = {};
  for (const k of Object.keys(v)) o[k] = ser((v as Record<string, unknown>)[k], seen);   // 鍵の順も比べる
  return [Object.keys(v), o];
}
const run = (f: typeof parseMtext, s: string, d: number, b: number, h: number) => {
  const dec = d === 0 ? undefined : d === 1 ? decodeCadTextCodes : (x: string) => x.toUpperCase() + '\uFDD1';
  let out: unknown;
  try { out = f(s, dec, BASES[b], h); } catch (e) { out = 'E:' + (e as Error).message; }
  return JSON.stringify(ser(out, new Map()));
};

describe('MTEXT の書式の読み (cad_mtext.rs) と前の TypeScript', () => {
  test(`乱数の文字 ${N} 個`, () => {
    for (let t = 0; t < N; t++) {
      let s = '';
      for (let n = rnd() % 16; n > 0; n--) s += pick(TOK);
      const d = rnd() % 3, b = rnd() % BASES.length, h = pick([0, 2.5, -1, NaN, 10]);
      expect(run(parseMtext, s, d, b, h), JSON.stringify(s) + ` ${d} ${b} ${h}`).toBe(run(ref, s, d, b, h));
    }
  });
  test('決まった例', () => {
    for (const s of ['', '{\\H0.7x;\\S+0.1^-0.2;}', 'a\\Nb', '\\pi1,l2,qc,t4,c8,r12;x\\Py', 'x\\pqr;y', '\\fArial|b1|i1;a\\FSIMPLEX;b', '\\c255;a\\C1;b', 'C:\\data', '50%%%d',
      '\\S1\\/2\\;3/4;', '\\H2;a\\H-0.5x;b', '\\FISOCP.dwgx;a\\Fx.Ab12;b',  'a'.repeat(50000) + '\\Pb'])
      for (let d = 0; d < 3; d++) expect(run(parseMtext, s, d, 2, 2.5)).toBe(run(ref, s, d, 2, 2.5));
  });
});
