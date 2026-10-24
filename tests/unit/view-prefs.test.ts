// @vitest-environment happy-dom
// 【追加 0.444】表示の設定 (app/00-view-prefs.ts。0.443 までは 00-prelude の中) の試験
import { expect, test } from 'vitest';
import { ViewTheme } from '../../src/app/00-view-prefs';

test('表示の色を変えると、覚えて、渡された関数を色が変わったときだけ呼ぶ', () => {
  const seen: string[] = [];
  ViewTheme.onThemeChange = (t) => { seen.push(t); };
  ViewTheme.apply('white');
  ViewTheme.apply('white');   // 同じ色のままなら呼ばない
  ViewTheme.apply('black');
  expect(seen).toEqual(['white', 'black']);
  expect(document.body.getAttribute('data-theme')).toBe('black');
  expect(localStorage.getItem(ViewTheme.KEY)).toBe('black');
  ViewTheme.onThemeChange = () => { throw new Error('一覧がまだ無い'); };
  expect(() => ViewTheme.apply('white')).not.toThrow();   // 描き直しの失敗は表示を妨げない
  ViewTheme.onThemeChange = null;
});
