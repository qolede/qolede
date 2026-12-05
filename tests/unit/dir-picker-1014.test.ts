// @vitest-environment happy-dom
// 【追加 0.1014】フォルダを選ぶ画面が管理者の設定などで止められたとき (SecurityError・NotAllowedError) を覚え、その後は input で選ぶ
import { afterEach, describe, expect, test } from 'vitest';
import { DirPicker } from '../../src/app/shell/dir-picker';

afterEach(() => { DirPicker.resetForTest(); delete (window as any).showDirectoryPicker; });

describe('DirPicker', () => {
  test('showDirectoryPicker が無ければ使わない', () => {
    expect(DirPicker.usable()).toBe(false);
  });
  test('在れば使う', () => {
    (window as any).showDirectoryPicker = async () => ({});
    expect(DirPicker.usable()).toBe(true);
  });
  test.each(['SecurityError', 'NotAllowedError'])('%s は止められたものとして覚え、その後は使わない', (name) => {
    (window as any).showDirectoryPicker = async () => ({});
    expect(DirPicker.noteError(Object.assign(new Error('x'), { name }))).toBe(true);
    expect(DirPicker.usable()).toBe(false);
  });
  test.each(['AbortError', 'NotFoundError', 'TypeError'])('%s は止められたものとしない', (name) => {
    (window as any).showDirectoryPicker = async () => ({});
    expect(DirPicker.noteError(Object.assign(new Error('x'), { name }))).toBe(false);
    expect(DirPicker.usable()).toBe(true);
  });
  test('エラーでない値でも落ちない', () => {
    expect(DirPicker.noteError(null)).toBe(false);
    expect(DirPicker.noteError('x')).toBe(false);
  });
});
