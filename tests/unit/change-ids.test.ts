// 【追加 0.847】レビューの ID と変更点の照合 (tools/change-ids.mjs) の試験。
import fs from 'node:fs';
import { describe, expect, test } from 'vitest';
import { changeIds, missing, readDir, reviewIds } from '../../tools/change-ids.mjs';

const review = (name: string, rows: string[]) => ({ name, text: '| ID | 優先度 | 問題 |\n| --- | --- | --- |\n' + rows.join('\n') + '\n' });

describe('照合', () => {
  const reviews = reviewIds([
    review('コードレビュー_Qolédé0642_詳細_20261107.md', ['| X01 | P2 | a |', '| X02 | P2 | b |', '| X03 | P3 | c (見送り) |']),
    review('コードレビュー_Qolédé0653_追加_20261108.md', ['| X28 | P2 | d |']),
    review('コードレビュー_0495_Claude.md', ['| L1 | P1 | e |']),
    review('コードレビュー_Qolédé0680_既報再確認_20261108.md', ['| X51 | P2 | f |']),
  ]);
  test('報告の表の ID を版ごとに拾う。見送りの行と 0.600 より前は除く', () => {
    expect([...reviews.keys()]).toEqual([642, 653]);
    expect([...reviews.get(642)!.keys()]).toEqual(['X01', 'X02']);
  });
  test('変更点の行の「0.NNN の…レビューの ID」を拾う。行に版が無ければ見出しの版', () => {
    const changes = changeIds([
      { name: '0650.md', text: ' ■ 0.650 での変更点 (0.642 の詳細レビューの X01)\n   ・X01 直した\n' },
      { name: '0651.md', text: ' ■ 0.651 での変更点 (ほか)\n   ・0.642 の詳細レビューの X02 も直した\n   ・ZIP64 と LAS14 は ID ではない\n' },
    ]);
    expect([...changes.get(642)!.keys()].sort()).toEqual(['X01', 'X02']);
    expect([...changes.get(642)!.get('X01')!]).toEqual([650]);
  });
  test('取りかかったレビューで、変更点に出ていない ID だけを出す', () => {
    const changes = changeIds([{ name: '0650.md', text: ' ■ 0.650 での変更点 (0.642 のレビューの X01)\n' }]);
    expect(missing(reviews, changes).map((m: { ver: number; id: string }) => '0.' + m.ver + ' ' + m.id)).toEqual(['0.642 X02']);
  });
  test('どの ID も出ていないレビューは、まだ取りかかっていないので出さない', () => {
    expect(missing(reviews, changeIds([]))).toEqual([]);
  });
});

test('リポジトリの変更点を読める (例外にならない)', () => {
  const changes = changeIds(readDir('docs/changes', (n: string) => /^\d{4,5}\.md$/.test(n)));
  expect(changes.get(630)?.has('W04')).toBe(true);
  expect(fs.existsSync('tools/change-ids.mjs')).toBe(true);
});
