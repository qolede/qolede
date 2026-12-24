// @vitest-environment happy-dom
// 【追加 0.993】2 つの納品の比べ合わせ (common/delivery-diff)
import { describe, expect, test } from 'vitest';
import { pairFiles, shortPath, xmlDiff, xmlLeaves } from '../../src/common/delivery-diff';

describe('組にする', () => {
  test('根 (INDEX_C.XML のあるフォルダ) から下の道筋で、大文字・小文字を区別せずに', () => {
    const a = ['訂正前/INDEX_C.XML', '訂正前/PHOTO/PIC/P0000001.JPG', '訂正前/PHOTO/PIC/P0000002.JPG'].map(path => ({ path, item: path }));
    const b = ['納品/訂正後/INDEX_C.XML', '納品/訂正後/photo/pic/p0000001.jpg', '納品/訂正後/PHOTO/PIC/P0000003.JPG', '納品/メモ.TXT'].map(path => ({ path, item: path }));
    const p = pairFiles(a, b);
    expect(p.baseA).toBe('訂正前/');
    expect(p.baseB).toBe('納品/訂正後/');
    expect(p.both.map(([x, y]) => x.path + ' = ' + y.path)).toEqual(['訂正前/INDEX_C.XML = 納品/訂正後/INDEX_C.XML', '訂正前/PHOTO/PIC/P0000001.JPG = 納品/訂正後/photo/pic/p0000001.jpg']);
    expect(p.onlyA.map(x => x.key)).toEqual(['PHOTO/PIC/P0000002.JPG']);
    expect(p.onlyB.map(x => x.key)).toEqual(['PHOTO/PIC/P0000003.JPG']);   // 根の外 (メモ.TXT) は比べない
  });
  test('根が無ければ共通の先頭のフォルダ', () => {
    const base = (paths: string[]) => pairFiles(paths.map(path => ({ path, item: 0 })), []).baseA;   // 【変更 0.11973】diffBase は部品の中へ
    expect(base(['A/x/1.txt', 'A/x/2.txt'])).toBe('A/x/');
    expect(base(['A/1.txt', 'B/2.txt'])).toBe('');
    expect(base([])).toBe('');
  });
});

describe('管理ファイルの項目の違い', () => {
  const photo = (t2: string, extra = '') => '<?xml version="1.0" encoding="Shift_JIS"?>\n<!DOCTYPE photodata SYSTEM "PHOTO05.DTD">\n<photodata><写真情報><写真タイトル>着工前</写真タイトル></写真情報><写真情報><写真タイトル>' + t2 + '</写真タイトル>' + extra + '</写真情報></photodata>';
  test('同じ名前の兄弟は何番目かで組にする', () => {
    const m = xmlLeaves(photo('完成'))!;
    expect([...m.keys()]).toEqual(['photodata/写真情報[1]/写真タイトル', 'photodata/写真情報[2]/写真タイトル']);
  });
  test('変わった・無くなった・増えた', () => {
    const d = xmlDiff(photo('完成', '<撮影年月日>2026-04-01</撮影年月日>'), photo('完成写真'))!;
    expect(d.lines).toEqual([
      { path: 'photodata/写真情報[2]/写真タイトル', a: '完成', b: '完成写真' },
      { path: 'photodata/写真情報[2]/撮影年月日', a: '2026-04-01', b: null }
    ]);
    expect(shortPath(d.lines[0].path)).toBe('写真情報[2]/写真タイトル');
    expect(xmlDiff(photo('a'), '<x')).toBeNull();
  });
  test('上限を超えた分は件数だけ', () => {
    const many = (v: string) => '<r>' + Array.from({ length: 60 }, (_, i) => '<a>' + v + i + '</a>').join('') + '</r>';
    const d = xmlDiff(many('x'), many('y'), 50)!;
    expect(d.lines.length).toBe(50);
    expect(d.more).toBe(10);
  });
});
