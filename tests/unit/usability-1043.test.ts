// @vitest-environment happy-dom
// 【追加 0.1043】コードの値に意味を添える (使う人の目で通しで使った確認_1011 の #4)
import { expect, test } from 'vitest';
import { codeMeaning, folderItemsHtml } from '../../src/app/delivery/file-kinds';

test('要領の表にあるコードに意味を添える', () => {
  expect(codeMeaning('測地系', '02')).toBe('世界測地系 JGD2011');
  expect(codeMeaning('現道-旧道区分', '1')).toBe('現道');
  expect(codeMeaning('左右岸上下線コード', '20')).toBe('下り線');
  expect(codeMeaning('代表写真', '1')).toBe('代表写真');
  expect(codeMeaning('測地系', '09')).toBe('');
  expect(codeMeaning('工事名称', '1')).toBe('');
});
test('境界座標を度分秒にする', () => {
  expect(codeMeaning('西側境界座標経度', '1390100')).toBe('139°01′00″');
  expect(codeMeaning('北側境界座標緯度', '0375500')).toBe('37°55′00″');
  expect(codeMeaning('北側境界座標緯度', '0379900')).toBe('');
  expect(folderItemsHtml('x', [{ tag: '測地系', value: '01', isRef: false }])).toContain('<span class="attr-code">(世界測地系 JGD2000)</span>');
});
