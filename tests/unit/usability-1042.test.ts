// @vitest-environment happy-dom
// 【追加 0.1042】全体情報の深い項目とまとまり (使う人の目で通しで使った確認_1011 の #3)、管理ファイルに書かれたフォルダ名の道筋 (#14)
import { expect, test } from 'vitest';
import { folderItemsHtml } from '../../src/app/delivery/file-kinds';
import { extractFolderItems } from './ref/folder-scan-ts/items';   // 【変更 0.11345】フォルダの項目・XML の種類は rust/kernels に移した。0.11021 までの控えで試す (突き合わせは wasm-kernels-scan)
import { scopedFolderKey } from './ref/folder-scan-ts/pass1';   // 【変更 0.11021】1 回目のなめは rust/kernels の scan_meta.rs に移した。ここは 0.11344 までの控えで試す (突き合わせは wasm-kernels-scan)

test('フォルダ名は書いた管理ファイルのフォルダから数える', () => {
  expect(scopedFolderKey('工事/INDEX_C.XML', 'meet')).toBe('meet');
  expect(scopedFolderKey('工事/CD_R1/INDEX_C.XML', 'meet')).toBe('cd_r1/meet');
  expect(scopedFolderKey('工事/OTHRS/OTHRS.XML', 'org001')).toBe('othrs/org001');
  expect(scopedFolderKey('工事/OTHRS/OTHRS.XML', 'othrs')).toBe('othrs');
  expect(scopedFolderKey('工事/PHOTO/PHOTO.XML', 'photo/pic')).toBe('photo/pic');
});

test('全体情報は深い項目も取り、まとまりに番号と小見出しを付ける', () => {
  const doc = new DOMParser().parseFromString('<constdata><工事件名等><工事名称>A</工事名称><工種-工法型式><工種>道路土工</工種></工種-工法型式><工種-工法型式><工種>舗装工</工種></工種-工法型式></工事件名等>' +
    '<場所情報><水系-路線情報><測点情報><起点側測点-n>0</起点側測点-n></測点情報></水系-路線情報></場所情報></constdata>', 'text/xml');
  const deep = extractFolderItems(doc, true);
  expect(deep.map(i => [i.group || '', i.tag, i.value])).toEqual([
    ['', '工事名称', 'A'], ['工種-工法型式 (1)', '工種', '道路土工'], ['工種-工法型式 (2)', '工種', '舗装工'], ['水系-路線情報 › 測点情報', '起点側測点-n', '0']]);
  expect(extractFolderItems(doc).some(i => i.tag === '起点側測点-n')).toBe(false);   // フォルダの管理ファイルは今までどおり 2 段まで
  expect(folderItemsHtml('x', deep).match(/attr-subhead/g)!.length).toBe(3);
});
