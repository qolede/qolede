// @vitest-environment happy-dom
// 【追加 0.12241】見出しの行が多いメールと、属性の多い XML の要素。どちらも件数の 2 乗で遅くなっていた所を直したので、
// 並びと中身が前と同じことを見る (速さそのものは試験にしない)。
import { describe, expect, test } from 'vitest';
import { parseMime } from '../../src/common/mime';
import { attrPairs } from '../../src/app/formats/data/data-read';

describe('メールの見出し (mime.rs の parse_header_block)', () => {
  test('名前の違う見出しが多くても、初めて出た順に並び、同じ名前の値は 1 つにまとまる', () => {
    const lines: string[] = [];
    for (let i = 0; i < 5000; i++) lines.push('X-H' + i + ': v' + i);
    lines.push('x-h7: again', 'X-H4999: last', 'Subject: s');
    const p = parseMime(new TextEncoder().encode(lines.join('\r\n') + '\r\n\r\nbody\r\n'));
    const keys = [...p.headers.keys()];
    expect(keys.length).toBe(5001);
    expect(keys.slice(0, 3)).toEqual(['x-h0', 'x-h1', 'x-h2']);
    expect(keys.at(-1)).toBe('subject');
    expect(p.headers.get('x-h7')).toEqual(['v7', 'again']);
    expect(p.headers.get('x-h4999')).toEqual(['v4999', 'last']);
    expect(p.headers.get('x-h123')).toEqual(['v123']);
  });
});

describe('XML の要素の属性 (attrPairs)', () => {
  test('名前と値を、書かれた順に返す (el.attributes と同じ)', () => {
    const src = '<r xmlns:a="urn:a" b="1" a:c="&lt;2&gt;" d=""' + Array.from({ length: 300 }, (_, i) => ' k' + i + '="' + i + '"').join('') + '/>';
    const el = new DOMParser().parseFromString(src, 'application/xml').documentElement;
    const want = [...el.attributes].map(a => [a.name, a.value]);
    expect(attrPairs(el)).toEqual(want);
    expect(want.length).toBe(304);
    expect(attrPairs(el)[2]).toEqual(['a:c', '<2>']);
  });
  test('属性の無い要素は空', () => {
    expect(attrPairs(new DOMParser().parseFromString('<r/>', 'application/xml').documentElement)).toEqual([]);
  });
});
