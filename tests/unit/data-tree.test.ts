// @vitest-environment happy-dom
// 【追加 0.390】JSON・YAML・XML の木 (src/app/24-data-tree.ts) の読み取りと検索の単体試験。見た目は回帰試験 (tests/regress) で見る。
import { describe, expect, test } from 'vitest';
import { DataTree } from '../../src/app/24-data-tree';

const names = (top: { k: string | null; v: unknown }[]) => top.map(e => e.k ?? (e.v as Node).nodeName);

describe('読み取り', () => {
  test('拡張子から形式を決める', () => {
    expect(['json', 'geojson', 'jsonld', 'ndjson', 'yml', 'xml', 'kml', 'txt'].map(e => DataTree.formatOf(e)))
      .toEqual(['json', 'json', 'json', 'ndjson', 'yaml', 'xml', 'xml', null]);
  });
  test('JSON の入れ物は中身を上の段に並べ、道筋を付ける', () => {
    const p = DataTree.parse('{"a":1,"b":{"c":[true,null]},"x y":"z"}', 'json');
    expect(names(p.top)).toEqual(['a', 'b', 'x y']);
    const c = DataTree.kids(DataTree.kids(p.top[1])[0]);
    expect(c.map(e => e.p)).toEqual(['b.c[0]', 'b.c[1]']);
    expect(p.top[2].p).toBe('["x y"]');
  });
  test('壊れた JSON は行と桁を添えて投げる', () => {
    expect(() => DataTree.parse('{"a": [1, 2,]\n}', 'json')).toThrow('1 行 13 桁: 「]」 を読めません');
    expect(() => DataTree.parse('{"a": 1,\n "b": tru}', 'json')).toThrow('2 行 7 桁');
  });
  test('YAML の複数の文書は「文書 n」として並べる。壊れたものは行と桁を添える', () => {
    const p = DataTree.parse('a: 1\n---\nb: [x, y]\n', 'yaml');
    expect(names(p.top)).toEqual(['文書 1', '文書 2']);
    expect(() => DataTree.parse('a: [1, 2\nb: 3\n', 'yaml')).toThrow(/行 \d+ 桁/);
  });
  test('NDJSON は 1 行を 1 件とし、読めない行は印を付けて残す', () => {
    const p = DataTree.parse('{"a":1}\n\n{bad}\n[2]\n', 'ndjson');
    expect(names(p.top)).toEqual(['1 行', '3 行', '4 行']);
    expect(p.top[1].bad).toBeTruthy();
  });
  test('XML: 文字だけの要素は葉、同じ名前の兄弟には番号を付ける。外部の DTD は読まない', () => {
    const p = DataTree.parse('<?xml version="1.0" encoding="Shift_JIS"?>\n<!DOCTYPE r SYSTEM "R.DTD">\n<r v="1"><a>x</a><b/><a>y</a></r>', 'xml');
    const root = p.top[p.top.length - 1];
    expect((root.v as Element).nodeName).toBe('r');
    const ks = DataTree.kids(root);
    expect(ks.map(e => e.p)).toEqual(['r/a[1]', 'r/b', 'r/a[2]']);
    expect(ks.map(e => DataTree.isBranch(e))).toEqual([false, false, false]);
  });
});

describe('検索', () => {
  test('閉じた枝の中も探し、当たった行までの並びを返す', () => {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const p = DataTree.parse(JSON.stringify({ list: Array.from({ length: 1500 }, (_, i) => ({ id: i, name: 'n' + i })) }), 'json');
    DataTree.show(host, p, 't.json');
    DataTree.search('n1234');
    expect(DataTree.hits.length).toBe(1);
    const e = DataTree.hits[0][DataTree.hits[0].length - 1];
    expect(e.p).toBe('list[1234].name');
    expect(e.el && e.el.isConnected).toBe(true);   // 続きの 1,000 件の中でも行を作って出す
    DataTree.dispose();
    host.remove();
  });
});
