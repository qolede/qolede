// @vitest-environment happy-dom
// 【追加 0.2641】PDF の添付ファイルの一覧のうち、画面に触らない部分 (保存する名前・日時・行の文)
import { describe, expect, test } from 'vitest';
import { attachDate, attachName, attachRows } from '../../src/app/formats/pdf/pdf-attach';

describe('保存する名前・行の文', () => {
  test('パスの区切り・使えない文字を外す', () => {
    expect(attachName('..\\..\\x.bat', 0)).toBe('x.bat');
    expect(attachName('a/b/c.xlsx', 0)).toBe('c.xlsx');
    expect(attachName('a:b*?.csv', 0)).toBe('a_b__.csv');
    expect(attachName('  名前.  ', 0)).toBe('名前');
    expect(attachName('', 2)).toBe('添付ファイル_3');
    expect(attachName('..', 0)).toBe('添付ファイル_1');
    expect(attachName('x\u0001y.txt', 0)).toBe('x_y.txt');
  });
  test('日時は読めなければ空', () => {
    expect(attachDate("D:20240102")).toBe('2024-01-02');
    expect(attachDate('2024')).toBe('');
    expect(attachDate('')).toBe('');
  });
  test('行の文', () => {
    expect(attachRows([{ index: 4, name: 'a.csv', size: 2048, mod: 'D:20240102030405' }, { index: 5, name: '', size: -1, mod: '' }]))
      .toEqual([{ index: 4, name: 'a.csv', note: '2.0 KB・2024-01-02 03:04', ok: true }, { index: 5, name: '添付ファイル_6', note: '中身を読めません', ok: false }]);
  });
});
