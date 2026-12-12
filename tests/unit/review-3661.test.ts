// @vitest-environment happy-dom
// 【追加 0.3661】60 回目のコード全体レビュー (誤り・安定 2/10: 切り替え・後片付け・保存した設定) で直した所の試験
import { afterEach, describe, expect, test } from 'vitest';
import { TextView } from '../../src/app/formats/text/text-view';

const saved = { active: TextView.active, file: TextView.file, binMesh: TextView.binMesh, lines: TextView.lines };
afterEach(() => Object.assign(TextView, saved));

describe('2 進の 3D メッシュの状態の欄 (TextView.statusText)', () => {
  const f = new File([new Uint8Array(84)], 'a.stl');
  test('2 進の 3D メッシュは文字コード・行を出さない', () => {
    Object.assign(TextView, { active: true, file: f, binMesh: true, lines: 1 });
    expect(TextView.statusText({ file: f } as any)).toBe('');
  });
  test('文字のファイルは今までどおり文字コード・行を出す', () => {
    Object.assign(TextView, { active: true, file: f, binMesh: false, lines: 12 });
    let s = '';
    try { s = TextView.statusText({ file: f } as any); } catch { s = 'ERR'; }
    expect(s).toContain('行');
  });
});
