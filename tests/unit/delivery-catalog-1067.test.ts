// 【追加 0.1067】成果品の目録 (A8): フォルダごとのファイル数・大きさ・多い形式
import { expect, test } from 'vitest';
import { catalogRows, extText } from '../../src/common/delivery-catalog';

test('一番上のフォルダと 1 つ下のフォルダにまとめる。直下のファイルは先頭', () => {
  const r = catalogRows([
    { path: 'R/INDEX_C.XML', size: 100 }, { path: 'R/INDE_C09.DTD', size: 50 },
    { path: 'R/PHOTO/PHOTO.XML', size: 10 }, { path: 'R/PHOTO/PIC/P1.JPG', size: 1000 }, { path: 'R/PHOTO/PIC/P2.jpg', size: 2000 },
    { path: 'R/PHOTO/DRA/D1.JPG', size: 300 }, { path: 'R/MEET/ORG001/A/B/X.PDF', size: 5 }, { path: 'R/MEET/README', size: 1 }]);
  expect(r.map(x => [x.dir, x.depth, x.files, x.bytes])).toEqual([
    ['', 0, 2, 150], ['MEET', 0, 2, 6], ['MEET/ORG001', 1, 1, 5], ['PHOTO', 0, 4, 3310], ['PHOTO/DRA', 1, 1, 300], ['PHOTO/PIC', 1, 2, 3000]]);
  expect(r.find(x => x.dir === 'PHOTO')!.exts).toEqual([['JPG', 3], ['XML', 1]]);
  expect(r.find(x => x.dir === 'MEET')!.exts).toEqual([['(なし)', 1], ['PDF', 1]]);
});

test('多い形式の文', () => {
  expect(extText([['JPG', 1200], ['XML', 1]])).toBe('JPG 1,200・XML 1');
  expect(extText([['A', 5], ['B', 4], ['C', 3], ['D', 2], ['E', 1], ['F', 1]])).toBe('A 5・B 4・C 3・D 2・ほか 2');
  expect(catalogRows([])).toEqual([]);
});
