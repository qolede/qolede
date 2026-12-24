// @vitest-environment happy-dom
// 【追加 0.12054】管理ファイルの大きな記録: 使わない大きさの記録は、部品で項目と分類を作らない (葉の数 × 記録の大きさの時間がかかっていた)
import { describe, expect, test } from 'vitest';
import { metaScan, type MetaXmlFile } from '../../src/app/delivery/meta-scan';

function open(body: string) {
  const s = metaScan(['P1.JPG'], 1e9);
  const f: MetaXmlFile = { name: 'PHOTO.XML', customPath: 'PHOTO/PHOTO.XML' };
  s.xml(f, '<?xml version="1.0"?><photodata>' + body + '</photodata>');
  return { s, f };
}

describe('大きな記録 (scan_record の max)', () => {
  test('max 以下は今までと同じ、超えると項目は空で数は同じ', () => {
    const { s, f } = open('<写真情報><写真ファイル名>P1.JPG</写真ファイル名><写真タイトル>a</写真タイトル></写真情報>');
    try {
      const l = s.leaves(f)[0];
      const all = s.record(f, l.no, 'photo', 'p1.jpg');
      expect(all.items.length).toBe(2);
      expect(s.record(f, l.no, 'photo', 'p1.jpg', all.n)).toEqual(all);
      expect(s.record(f, l.no, 'photo', 'p1.jpg', all.n - 1)).toEqual({ rec: all.rec, n: all.n, items: [], group: null });
    } finally { s.end(); }
  });
  test('1 つの記録にファイル名が 2 万個あっても、すぐ終わる', () => {
    const { s, f } = open('<写真情報>' + '<写真ファイル名>P1.JPG</写真ファイル名>'.repeat(20000) + '</写真情報>');
    try {
      const t0 = performance.now();
      for (const l of s.leaves(f)) expect(s.record(f, l.no, 'photo', 'p1.jpg', 200).items.length).toBe(0);
      expect(performance.now() - t0).toBeLessThan(20000);
    } finally { s.end(); }
  }, 60_000);
});
