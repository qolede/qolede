// @vitest-environment happy-dom
// 【追加 0.449】管理ファイルの項目をデータ (RecordItem) として取り出し、HTML・一覧表の項目・参考図をそこから作る試験
import fs from 'node:fs';
import path from 'node:path';
import { expect, test } from 'vitest';
import { folderItemsHtml, recordFieldsOf, recordItemsHtml } from '../../src/app/delivery/file-kinds';
import { extractAttributesHtml, extractRecordFields, extractRecordItems, findRecordNode } from './ref/folder-scan-ts/records';
import { extractFolderItems } from './ref/folder-scan-ts/items';   // 【変更 0.11072】フォルダの項目・XML の種類は rust/kernels に移した。0.11071 までの控えで試す (突き合わせは wasm-kernels-scan)

const xml = fs.readFileSync(path.resolve(__dirname, '../fixtures/PHOTO.XML'), 'utf8');
const doc = new DOMParser().parseFromString(xml, 'application/xml');
const rec = findRecordNode(doc.getElementsByTagName('写真ファイル名')[0].firstChild as Node, 'PHOTO') as Element;

test('項目を出てくる順に、参考図の印を付けて取り出す (空の値は飛ばす)', () => {
  expect(extractRecordItems(rec, 'P0000001.JPG')).toEqual([
    { tag: 'シリアル番号', value: '1', isRef: false }, { tag: '写真ファイル名', value: 'P0000001.JPG', isRef: false },
    { tag: '写真-大分類', value: '工事', isRef: false }, { tag: '写真区分', value: '施工状況写真', isRef: false },
    { tag: '工種', value: '土工', isRef: false }, { tag: '参考図ファイル名', value: 'D0000001.JPG', isRef: true }]);
  expect(extractRecordItems(null, 'x')).toEqual([]);
});
test('属性の欄の HTML は 0.448 までと同じ形 (参考図は開くボタン)', () => {
  const html = recordItemsHtml('P0000001.JPG', extractRecordItems(rec, 'P0000001.JPG'));
  expect(html).toBe(extractAttributesHtml(rec, 'P0000001.JPG'));
  expect(html.startsWith('<div class="attr-row attr-header">属性情報: P0000001.JPG</div><div class="attr-row"><span class="attr-tag">シリアル番号</span> 1</div>')).toBe(true);
  expect(html.endsWith('<div class="attr-row"><span class="attr-tag">参考図ファイル名</span> <button class="ref-jump-btn" data-filename="D0000001.JPG">🗺️ D0000001.JPG を開く</button></div>')).toBe(true);
});
test('一覧表の [タグ名, 値] は、同じ名前の 2 つ目からを「名前(2)」にする', () => {
  expect(recordFieldsOf([{ tag: 'a', value: '1', isRef: false }, { tag: 'a', value: '2', isRef: true }, { tag: 'b', value: '3', isRef: false }]))
    .toEqual([['a', '1'], ['a(2)', '2'], ['b', '3']]);
  expect(recordFieldsOf([])).toBe(null);
  expect(extractRecordFields(rec)).toEqual(recordFieldsOf(extractRecordItems(rec, '')));
});
test('フォルダの項目は、記録の外で深さ 2 までの葉', () => {
  const d = new DOMParser().parseFromString('<d><基礎情報><発注者>国</発注者><空></空></基礎情報><REC><x>1</x></REC><a><b><c><e>深い</e></c></b></a></d>', 'application/xml');
  const items = extractFolderItems(d);
  expect(items).toEqual([{ tag: '発注者', value: '国', isRef: false }]);
  expect(folderItemsHtml('PHOTO', items)).toBe('<div class="attr-row attr-header">フォルダ情報: PHOTO</div><div class="attr-row"><span class="attr-tag">発注者</span> 国</div>');
});
