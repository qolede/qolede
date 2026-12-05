// @vitest-environment happy-dom
// 【追加 0.981】分類の下の写真を見出し付きで並べる (UIUX改良案 4) の試験
import { afterEach, expect, test } from 'vitest';
import { AppState } from '../../src/app/base/app-state';
import { TreeMode } from '../../src/app/delivery/class-tree';
import { photoGroupsOf, PHOTO_GROUP_MAX } from '../../src/app/delivery/record-table';

const keep = { files: AppState.files, map: AppState.fileIdMap, kids: TreeMode.childIds };
afterEach(() => { (AppState as any).files = keep.files; AppState.fileIdMap = keep.map; TreeMode.childIds = keep.kids; });

function setup(files: any[], kids: [string, string[]][]) {
  (AppState as any).files = files;
  AppState.fileIdMap = new Map(files.map((f, i) => [f.id, i]));
  TreeMode.childIds = new Map(kids);
}

test('写真が下の階層にだけある分類は、写真のすぐ上の分類ごとに見出し付きでまとめる', () => {
  setup([
    { id: 'c', name: '着手前', type: 'folder' }, { id: 'c/k', name: '道路改良工', type: 'folder' },
    { id: 'c/k/a', name: '着工前', type: 'folder' }, { id: 'c/k/b', name: '完成', type: 'folder' },
    { id: 'p1', name: 'P1.JPG', type: 'image' }, { id: 'p2', name: 'P2.JPG', type: 'image' }, { id: 'p3', name: 'P3.JPG', type: 'image' }
  ], [['c', ['c/k']], ['c/k', ['c/k/a', 'c/k/b']], ['c/k/a', ['p1', 'p2']], ['c/k/b', ['p3']]]);
  const g = photoGroupsOf('c', [AppState.files[1]]);
  expect(g).not.toBeNull();
  expect(g!.map(x => [x.label, x.items.map(r => r.f.name)])).toEqual([
    ['道路改良工 › 着工前', ['P1.JPG', 'P2.JPG']], ['道路改良工 › 完成', ['P3.JPG']]
  ]);
});

test('直下に写真がある・写真が半分に満たない・多すぎるときはまとめない', () => {
  setup([{ id: 'f', name: 'F', type: 'folder' }, { id: 'p', name: 'P.JPG', type: 'image' }], [['f', ['p']]]);
  expect(photoGroupsOf('f', [AppState.files[1]])).toBeNull();
  setup([{ id: 'r', name: 'R', type: 'folder' }, { id: 'd', name: 'D', type: 'folder' }, { id: 'p', name: 'P.JPG', type: 'image' },
    { id: 'x1', name: 'a.pdf', type: 'pdf' }, { id: 'x2', name: 'b.pdf', type: 'pdf' }], [['r', ['d']], ['d', ['p', 'x1', 'x2']]]);
  expect(photoGroupsOf('r', [AppState.files[1]])).toBeNull();
  const many = Array.from({ length: PHOTO_GROUP_MAX + 1 }, (_, i) => ({ id: 'q' + i, name: i + '.JPG', type: 'image' }));
  setup([{ id: 'r', name: 'R', type: 'folder' }, { id: 'd', name: 'D', type: 'folder' }, ...many], [['r', ['d']], ['d', many.map(m => m.id)]]);
  expect(photoGroupsOf('r', [AppState.files[1]])).toBeNull();
});
