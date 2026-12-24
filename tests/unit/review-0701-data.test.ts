// @vitest-environment happy-dom
// 【追加 0.785】0.680・0.701 のレビューのデータの木 (JSON の短い指数・自動の字下げ・重複キー、YAML の大きい整数、XML の混在内容の道筋、大きな配列の子)。
// レビューの台本は 0.762 からの組み立てでは中を取り出せないので、同じ入力をここで試す
import { describe, expect, test } from 'vitest';
import { DataRead, JsonNum, jsonScan, parseJsonExact } from '../../src/app/formats/data/data-read';
const jsonDupKeys = (s: string) => jsonScan(s).dup;   // 【変更 0.11946】数えるのは部品 (json_check.rs)

describe('JSON', () => {
  test('3 桁の指数は字面のまま (1e400 を Infinity、1e-400 を 0 にしない)', () => {
    const v = parseJsonExact('{"huge":1e400,"tiny":1e-400,"ok":1.5e2}') as Record<string, unknown>;
    expect(v.huge).toBeInstanceOf(JsonNum);
    expect((v.huge as JsonNum).raw).toBe('1e400');
    expect((v.tiny as JsonNum).raw).toBe('1e-400');
    expect(Number((v.ok as JsonNum).raw ?? v.ok)).toBe(150);   // 字面を取る道では、字面が JavaScript の書き方と違う数は字面のまま (0.649 から)
    expect(parseJsonExact('{"a":1e99}')).toEqual({ a: 1e99 });   // 2 桁の指数は今までどおり速い JSON.parse
  });
  test('自動の字下げは大きくなりすぎたら止める (null)。小さいものは今までどおり', () => {
    expect(DataRead.pretty('['.repeat(5000) + ']'.repeat(5000), 'json')).toBeNull();
    expect(DataRead.pretty('[[1,2],[3]]', 'json')).toBe('[\n  [\n    1,\n    2\n  ],\n  [\n    3\n  ]\n]');
  });
  test('同じ名前のキーを数え、最初のものの道筋を返す', () => {
    expect(jsonDupKeys('{"status":"REVIEW","status":"APPROVED","unique":"kept"}')).toEqual({ n: 1, first: 'status' });
    expect(jsonDupKeys('{"a":{"x":1,"x":2},"b":[{"y":1,"y":2}]}')).toEqual({ n: 2, first: 'a.x' });
    expect(jsonDupKeys('{"a":"x,\\"a\\"","b":{"a":1}}')).toBeNull();
    expect(DataRead.parse('{"status":"REVIEW","status":"APPROVED"}', 'json').dup).toEqual({ n: 1, first: 'status' });
  });
});

describe('YAML', () => {
  test('安全な整数の外の整数は字面のまま。ふつうの整数は数', () => {
    const p = DataRead.parse('large: 9007199254740993\nsmall: 42\nneg: -9007199254740993\n', 'yaml');
    const kv = Object.fromEntries(p.top.map(e => [e.k, e.v]));
    expect((kv.large as JsonNum).raw).toBe('9007199254740993');
    expect((kv.neg as JsonNum).raw).toBe('-9007199254740993');
    expect(kv.small).toBe(42);
  });
});

describe('XML と大きな配列', () => {
  test('文字・注釈に種類と番号の道筋', () => {
    const p = DataRead.parse('<root>first<b/>second<!-- remark --></root>', 'xml');
    expect(DataRead.kids(p.top[0]).map(k => k.p)).toEqual(['root/text()[1]', 'root/b', 'root/text()[2]', 'root/comment()[1]']);
  });
  test('1,000 件を超える配列は、読んだ番号の子だけを作る', () => {
    const arr = Array.from({ length: 5000 }, (_, i) => i);
    const p = DataRead.parse(JSON.stringify({ items: arr }), 'json');
    const items = p.top.find(e => e.k === 'items');
    expect(items).toBeTruthy();
    if (!items) return;
    const ks = DataRead.kids(items);
    expect(ks.length).toBe(5000);
    const slice = ks.slice(1000, 1003);
    expect(slice.map(e => [e.k, e.v, e.p])).toEqual([['1000', 1000, 'items[1000]'], ['1001', 1001, 'items[1001]'], ['1002', 1002, 'items[1002]']]);
    expect(ks.indexOf(slice[1])).toBe(1001);   // indexOf は 0〜1001 番だけを作る
    expect(ks[4999].p).toBe('items[4999]');
  });
});
