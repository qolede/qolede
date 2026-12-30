// 【追加 0.3472】台帳に載せる写真を 1 枚ずつ選ぶ (common/photo-album)
import { describe, expect, test } from 'vitest';
import { albumGroups, albumPickKey, parseAlbumPicks } from '../../src/common/delivery/photo-album';

describe('選んだ写真', () => {
  test('鍵は成果品ごと (空白の違い・NFD は同じ)', () => {
    expect(albumPickKey('MYDATA', '○○  工事 ')).toBe('qolede-album-pick:MYDATA|○○ 工事');
    expect(albumPickKey('ガ'.normalize('NFD'), '')).toBe(albumPickKey('ガ', ''));
  });
  test('壊れた記録・文字でない値は捨てる', () => {
    expect([...parseAlbumPicks('["a","",1,null,"b"]')]).toEqual(['a', 'b']);
    expect(parseAlbumPicks('{').size).toBe(0);
    expect(parseAlbumPicks('{"a":1}').size).toBe(0);
    expect(parseAlbumPicks(null).size).toBe(0);
  });
  test('分類ごとにまとめる (並びは元のまま、離れた同じ分類は別のまとまり)', () => {
    const items = [{ heads: ['工事', '着手前'], n: 1 }, { heads: ['工事', '着手前'], n: 2 }, { heads: ['工事', '施工中'], n: 3 }, { heads: [], n: 4 }, { heads: ['工事', '着手前'], n: 5 }];
    const g = albumGroups(items);
    expect(g.map(x => [x.key, x.items.map(t => t.n)])).toEqual([['工事 / 着手前', [1, 2]], ['工事 / 施工中', [3]], ['', [4]], ['工事 / 着手前', [5]]]);
  });
});
