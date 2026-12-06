// 【追加 0.1246】表示の欄 (#content-pane) をコンテナにし、中の表示は欄の幅で並びを変える (検討 modern-js-1206 の C5)
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, test } from 'vitest';

const css = fs.readFileSync(path.resolve(__dirname, '../../src/styles/30-viewers.css'), 'utf8');

describe('C5 コンテナクエリ', () => {
  test('#content-pane は qd-pane という名前の inline-size のコンテナ', () => {
    expect(css).toMatch(/#content-pane \{[\s\S]*?container: qd-pane \/ inline-size;[\s\S]*?\}/);
  });
  test('IFC・地図の一覧・点群とグリッドの説明は @container qd-pane (窓の幅の @media でない)', () => {
    expect(css.match(/@container qd-pane \(width <= 720px\)/g)!.length).toBe(2);
    expect(css.match(/@container qd-pane \(width <= 760px\)/g)!.length).toBe(2);
    expect(css).not.toMatch(/@media \(max-width: 7[26]0px\)/);
  });
});
