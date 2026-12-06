// 【追加 0.1251】選択肢 (select) の一覧を CSS で整える appearance: base-select (検討 modern-js-1206 の H6)
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, test } from 'vitest';

const css = fs.readFileSync(path.resolve(__dirname, '../../src/styles/00-base-toolbar.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
const m = css.match(/@supports \(appearance: base-select\) \{([\s\S]*?)\n {6}\}\n/);

describe('H6 base-select', () => {
  test('@supports の中だけで使う (対応しないブラウザは今までどおり)', () => {
    expect(m).not.toBeNull();
    const outside = css.replace(m![0], '');
    expect(outside).not.toMatch(/base-select/);
    expect(outside).not.toMatch(/::picker\(select\)/);
  });
  test('既定は詳細度 0 の :where(select) なので、各所の select の装飾が勝つ', () => {
    const body = m![1];
    expect(body).toMatch(/:where\(select\), :where\(select\)::picker\(select\) \{[^}]*appearance: base-select;/);
    expect(body).not.toMatch(/(^|[\s,}])select[\s{:,]/);
  });
  test('黒テーマは変数で色を渡す・指で使うときは選択肢を高く', () => {
    const body = m![1];
    expect(body).toMatch(/body\[data-theme="black"\][^{]*\{[^}]*--qd-pick-bg:/);
    expect(body).toMatch(/@media \(pointer: ?coarse\)[\s\S]*min-block-size: ?44px/);
  });
});
