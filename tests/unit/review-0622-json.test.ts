// @vitest-environment happy-dom
// 【追加 0.649】0.622 の詳細追加レビュー (reports/コードレビュー_Qolédé0622_詳細追加_20261107.md) の D04。
// JSON・NDJSON の木で、大きな整数が丸められ、検索とコピーにも丸めた値が出ていた。入力はレビューの台本と同じ形。
import { afterEach, describe, expect, test, vi } from 'vitest';
import { DataParse, JsonNum, parseJsonExact } from '../../src/app/formats/data/data-parse';
import type { DataNode } from '../../src/app/formats/data/data-parse';
import { DataRows } from '../../src/app/formats/data/data-rows';
import { DataSearch } from '../../src/app/formats/data/data-search';
import { DataShow } from '../../src/app/formats/data/data-show';
import { DataTreeState } from '../../src/app/formats/data/data-state';

const leaf = (top: DataNode[], k: string) => {
  const e = top.find(x => x.k === k);
  if (!e) throw new Error('行 ' + k + ' がありません');
  return e;
};
const shown = (v: unknown) => DataRows.valueSpans(v).map(s => s.textContent).join('');

describe('D04 JSON の数の字面', () => {
  test('安全な整数を超える数・大きな負の数・桁の多い小数・指数を、書かれたとおりに木に出す', () => {
    const text = '{"id":9007199254740993,"neg":-9007199254740995,"f":0.12345678901234567890,"e":1.0e400,"small":42,"half":1.5}';
    const p = DataParse.parse(text, 'json');
    expect(shown(leaf(p.top, 'id').v)).toBe('9007199254740993');
    expect(shown(leaf(p.top, 'neg').v)).toBe('-9007199254740995');
    expect(shown(leaf(p.top, 'f').v)).toBe('0.12345678901234567890');
    expect(shown(leaf(p.top, 'e').v)).toBe('1.0e400');
    // 字面と食い違わない数は今までどおり JavaScript の数
    expect(leaf(p.top, 'small').v).toBe(42);
    expect(leaf(p.top, 'half').v).toBe(1.5);
  });
  test('長い数が無い JSON は今までどおり (JsonNum を作らない)', () => {
    expect(parseJsonExact('{"a":1.0,"b":[1,2]}')).toEqual({ a: 1, b: [1, 2] });
  });
  test('NDJSON も同じ', () => {
    const p = DataParse.parse('{"id":9007199254740993}\n{"id":1}\n', 'ndjson');
    expect(DataParse.kids(p.top[0]).map(e => shown(e.v))).toEqual(['9007199254740993']);
    expect(DataParse.kids(p.top[1]).map(e => e.v)).toEqual([1]);
  });
  test('字面の数は葉 (子を持たない) で、閉じた入れ物の添え書きにも字面で出る', () => {
    const p = DataParse.parse('{"o":{"id":9007199254740993,"name":"a"}}', 'json');
    const id = leaf(DataParse.kids(leaf(p.top, 'o')), 'id');
    expect(id.v).toBeInstanceOf(JsonNum);
    expect(DataParse.isBranch(id)).toBe(false);
    expect(DataParse.kidCount(id)).toBe(0);
    expect(DataParse.summary(leaf(p.top, 'o'))).toContain('id: 9007199254740993');
  });
  test('検索の文字に元の数が入る', () => {
    const p = DataParse.parse('{"id":9007199254740993}', 'json');
    expect(DataSearch.textOf(leaf(p.top, 'id'), p)).toBe('id 9007199254740993');
  });
  describe('コピー', () => {
    afterEach(() => { vi.restoreAllMocks(); DataTreeState.sel = null; });
    const copied = async (e: DataNode) => {
      let got = '';
      Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async (t: string) => { got = t; } } });
      DataTreeState.sel = e;
      await DataShow.copy('value');
      return got;
    };
    test('値も、数を含む入れ物も、元の数でコピーする', async () => {
      const p = DataParse.parse('{"id":9007199254740993,"o":{"x":[12345678901234567890,2]}}', 'json');
      expect(await copied(leaf(p.top, 'id'))).toBe('9007199254740993');
      const o = await copied(leaf(p.top, 'o'));
      expect(o).toContain('12345678901234567890');
      expect(o.replace(/\s+/g, '')).toBe('{"x":[12345678901234567890,2]}');
    });
  });
});
