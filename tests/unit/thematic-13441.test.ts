// 【追加 0.13441】Shapefile の塗り分けの区分 (common/thematic)
import { expect, test } from 'vitest';
import { makeTheme, THEME_KINDS } from '../../src/common/delivery/thematic';

test('文字の項目は値ごと。空は値なし', () => {
  const t = makeTheme(['田', '畑', '田', '', '宅地'], false);
  expect(t.classes.map(c => [c.label, c.count])).toEqual([['宅地', 1], ['田', 2], ['畑', 1], ['値なし', 1]].sort((a, b) => a[0] === '値なし' ? 1 : b[0] === '値なし' ? -1 : String(a[0]).localeCompare(String(b[0]), 'ja')));
  expect(t.classes[t.of[0]].label).toBe('田');
  expect(t.classes[t.of[3]].label).toBe('値なし');
});

test('種類が多い文字の項目は、多い順の色と「その他」', () => {
  const v: string[] = [];
  for (let i = 0; i < 20; i++) for (let k = 0; k <= i; k++) v.push('k' + i);
  const t = makeTheme(v, false);
  expect(t.classes.length).toBe(THEME_KINDS + 1);
  expect(t.classes[THEME_KINDS].label).toBe('その他 (8 種類)');
  expect(t.classes.reduce((a, c) => a + c.count, 0)).toBe(v.length);
});

test('数の項目は、違う値が多ければ 5 段に分ける', () => {
  const v = Array.from({ length: 100 }, (_, i) => String(i + 1)).concat(['']);
  const t = makeTheme(v, true);
  expect(t.classes.map(c => c.count)).toEqual([20, 20, 20, 20, 20, 1]);
  expect(t.classes[0].label).toBe('1 以上 21 未満');
  expect(t.classes[4].label).toBe('81 以上 (最大 100)');
});

test('数の項目でも違う値が少なければ値ごと (数の順)。ほとんど同じ値なら幅で分ける', () => {
  expect(makeTheme(['10', '2', '10'], true).classes.map(c => c.label)).toEqual(['2', '10']);
  const v = Array.from({ length: 200 }, (_, i) => i < 180 ? '0' : String(i));
  const t = makeTheme(v, true);
  expect(t.classes.map(c => c.count)).toEqual([180, 0, 0, 0, 20]);
});
