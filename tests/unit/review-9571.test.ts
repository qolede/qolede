// 【追加 0.9571】速さ 17 巡目の 9 回目の試験。同じ名前のキーの無い JSON は、JSON.parse の後に字面どおりに戻らない数だけを置き換える
//   (jsonFixNums)。結果は今までの reviver の道 (parseJsonExact の noDup = false) と同じ
import { describe, expect, test } from 'vitest';
import { JsonNum, jsonFixNums, jsonScan, parseJsonExact } from '../../src/app/formats/data/data-read';
const jsonDupKeys = (s: string) => jsonScan(s).dup;   // 【変更 0.11946】数えるのは部品 (json_check.rs)
import { JsonNum as OldNum, parseJsonExact as slow } from './ref/small-11946/data-read';

let seed = 9;
const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
const ri = (n: number) => Math.floor(rnd() * n);
const NUMS = ['1.0', '100.0', '-0', '0', '1e-05', '1.5E+20', '12345678901234567890', '0.1', '3.14159265358979323846', '-2.50', '1e400', '-1e-400', '7', '0.30000000000000004', '9007199254740993', '1.25'];
const KEYS = ['a', 'b', '名前', 'x\\"y', '\\u0041', '__proto__', 'constructor', '0', 'k\\\\'];
function val(d: number): string {
  const r = rnd();
  if (d > 4 || r < 0.45) return rnd() < 0.7 ? NUMS[ri(NUMS.length)] : ['"s"', 'true', 'null', '"1.0"', 'false'][ri(5)];
  if (r < 0.72) { const n = ri(5); return '[' + Array.from({ length: n }, () => val(d + 1)).join(rnd() < 0.5 ? ',' : ' , ') + ']'; }
  const ks = [...KEYS].sort(() => rnd() - 0.5).slice(0, ri(5));
  return '{' + ks.map(k => '"' + k + '"' + (rnd() < 0.5 ? ':' : ' : ') + val(d + 1)).join(',\n') + '}';
}
const norm = (v: unknown): unknown => v instanceof JsonNum || v instanceof OldNum ? { raw: v.raw } : Array.isArray(v) ? v.map(norm)
  : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, norm(x)])) : (Object.is(v, -0) ? '-0' : v);

describe('JSON の数の字面 (0.9571)', () => {
  test('でたらめな 2,000 の文書で reviver の道と同じ', () => {
    let fixed = 0;
    for (let t = 0; t < 2000; t++) {
      const text = (rnd() < 0.5 ? ' ' : '') + (rnd() < 0.5 ? '{"top":' + val(0) + '}' : '[' + val(0) + ',' + val(1) + ']');
      if (jsonDupKeys(text)) continue;
      const a = slow(text, false), b = parseJsonExact(text);
      expect(norm(b)).toEqual(norm(a));
      if (JSON.stringify(norm(a)).includes('"raw"')) fixed++;
      // __proto__ も自分のキーのまま
      if (a && typeof a === 'object') expect(Object.getPrototypeOf(b)).toBe(Object.getPrototypeOf(a));
    }
    expect(fixed).toBeGreaterThan(500);
  });
  test('一番上が数・同じ名前のキーで値が違うときは使わない (呼んだ側が reviver で読む)', () => {
    expect(jsonFixNums(jsonScan('1.0000000000000000'), JSON.parse('1.0'))).toBe(false);
    const text = '{"a":1.0000000000000000,"a":2}';
    expect(jsonFixNums(jsonScan(text), JSON.parse(text))).toBe(false);
    expect(norm(parseJsonExact('{"a":[1.0,{"b":-0}],"c":"1.0","d":12345678901234567890}'))).toEqual({ a: [{ raw: '1.0' }, { b: { raw: '-0' } }], c: '1.0', d: { raw: '12345678901234567890' } });
  });
});
