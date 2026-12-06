// 【追加 0.1244】⚙ 設定・「…」その他・印刷の欄はブラウザのポップオーバー (検討 modern-js-1206 の H1)。押して確かめるのは tests/regress/popover-1244.mjs
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, test } from 'vitest';

const read = (f: string) => fs.readFileSync(path.resolve(__dirname, '../..', f), 'utf8');

describe('H1 ツールバーの欄をポップオーバーに', () => {
  test('3 つの欄が initPop で popover="auto" になり、ボタンを popoverTargetElement にする', () => {
    const pre = read('src/app/base/prelude.ts');
    expect(pre).toMatch(/pop\.popover = 'auto';/);
    expect(pre).toMatch(/popoverTargetElement = pop;/);
    expect(pre).toMatch(/btn\.addEventListener\('click', e => e\.preventDefault\(\)\);/);
    const touch = read('src/app/shell/touch-ui.ts');
    expect(touch).toMatch(/initPop\(pop, btn, close\);/);
    expect(touch).toMatch(/initPop\(pop, more, close\);/);
    expect(read('src/app/shell/print.ts')).toMatch(/initPop\(pop, btn, \(\) => PrintUi\.close\(\)\);/);
  });
  test('外を押したときの自前の document の pointerdown は無い (ブラウザに任せる)', () => {
    expect(read('src/app/shell/touch-ui.ts')).not.toMatch(/closest\('#settings-pop'\)|closest\('#more-pop'\)/);
    expect(read('src/app/shell/print.ts')).not.toMatch(/!pop\.contains\(\(e\.target as HTMLElement\)\) && e\.target !== btn/);
  });
  test('ブラウザの既定の見た目 (真ん中に置く・枠・余白) を戻す', () => {
    expect(read('src/styles/00-base-toolbar.css')).toMatch(/:where\(#settings-pop, #more-pop, #print-pop\)\[popover\] \{\s*inset: auto; margin: 0;/);
  });
});
