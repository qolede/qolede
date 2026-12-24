// @vitest-environment happy-dom
// 【追加 0.5821】速さのレビュー 15 巡目の 1 回目 (131 回目)
//   R1 長い数があってもどれも字面どおりに戻る JSON は reviver を通さない (jsonNumsRoundTrip)
import { describe, expect, test } from 'vitest';
import { parseJsonExact, jsonScan, JsonNum } from '../../src/app/formats/data/data-read';

// 0.5661 までの読み方 (長い数が 1 つでもあれば、すべての値に reviver を通す。無ければ JSON.parse)
function slow(text: string) {
  if (!/\d(?:\.?\d){15}|\d[eE][+-]?\d{3}/.test(text)) return JSON.parse(text);
  const reviver = (_k: string, v: unknown, ctx?: { source?: string }) =>
    typeof v === 'number' && ctx && typeof ctx.source === 'string' && String(v) !== ctx.source ? new JsonNum(ctx.source) : v;
  return (JSON.parse as (t: string, r: typeof reviver) => unknown)(text, reviver);
}
const raw = (v: unknown): unknown => v instanceof JsonNum ? { raw: v.raw } : Array.isArray(v) ? v.map(raw) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, raw(x)])) : v;

// 【変更 0.11946】調べるのは部品 (json_check.rs) の jsonScan。下の桁が変わりうる長さの数があるときだけ調べるので、字面どおりに戻る長い数を足す
const jsonNumsRoundTrip = (s: string) => !jsonScan('[139.123456789012,' + s + ',139.81231231231232]').bad;
describe('R1 jsonNumsRoundTrip', () => {
  test('字面どおりに戻る数', () => {
    for (const t of ['0', '1', '-1', '100', '139.123456789012', '35.12345678901234', '139.81231231231232', '1.5', '-0.5', '123456789012345', '9007199254740991', '0.25'])
      expect(jsonNumsRoundTrip('[' + t + ']'), t).toBe(true);
  });
  test('字面と違う数 (下の桁が変わる・指数・-0・小数の終わりの 0・小さすぎる数)', () => {
    for (const t of ['9007199254740993', '139.123456789012345', '1e5', '1E+21', '-0', '1.0', '1.50', '0.0000001', '1e400', '1e-400', '100000000000000000000000'])
      expect(jsonNumsRoundTrip('[' + t + ']'), t).toBe(false);
  });
  test('文字の中の数は見ない (エスケープした " も)', () => {
    expect(jsonNumsRoundTrip('{"a":"1.0","b\\"1.0":"-0","c":2}')).toBe(true);
    expect(jsonNumsRoundTrip('{"a":"1.0\\\\","b":1.0}')).toBe(false);
  });
  test('乱数で作った JSON で 0.5661 までと同じ値になる', () => {
    let seed = 7;
    const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
    const nums = () => {
      const r = rnd();
      if (r < 0.3) return String(139 + rnd());                       // 17 桁 (字面どおり)
      if (r < 0.4) return (35 + rnd()).toFixed(15);                    // 17 桁 (違うことがある)
      if (r < 0.5) return ['1.0', '-0', '1e3', '2.50', '0.000000123'][Math.floor(rnd() * 5)];
      if (r < 0.6) return String(Math.floor(rnd() * 1e6));
      return (rnd() * 100).toFixed(6).replace(/0+$/, '').replace(/\.$/, '');
    };
    for (let n = 0; n < 300; n++) {
      const a: string[] = [];
      const m = 1 + Math.floor(rnd() * 6);
      for (let k = 0; k < m; k++) a.push('{"x":' + nums() + ',"s":"' + nums() + '","y":[' + nums() + ',' + nums() + ']}');
      const text = '[' + a.join(',') + ']';
      expect(raw(parseJsonExact(text)), text).toEqual(raw(slow(text)));
    }
  });
});
