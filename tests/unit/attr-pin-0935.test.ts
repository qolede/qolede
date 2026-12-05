// 【追加 0.935】⚙ の「属性を右側に固定 (広い画面のみ)」をやめた (作者の依頼)。「操作盤を内容の外の下端に置く」は残す
import { describe, expect, test } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

const src = (p: string) => fs.readFileSync(path.resolve(__dirname, '../../src', p), 'utf8');

describe('属性を右側に固定をやめた', () => {
  test('⚙ に「属性を右側に固定」の行がなく、「操作盤を内容の外の下端に置く」は残る', () => {
    const ts = src('app/shell/touch-ui.ts');
    expect(ts).not.toContain('id="layout-pin-attr"');
    expect(ts).not.toContain('属性を右側に固定 (広い画面のみ)</label>');
    expect(ts).toContain('id="layout-bottom-dock">操作盤を内容の外の下端に置く');
    expect(ts).toContain("localStorage.removeItem('edeliv-layout-pin-attr')");
  });
  test('ヘルプと CSS に右側固定の記述が残らない', () => {
    expect(src('html/04-app-screen.html')).not.toContain('属性を右側に固定');
    for (const f of ['styles/60-touch-ui.css', 'styles/70-polish.css']) expect(src(f)).not.toMatch(/#workspace > #attr-host [^*]*\{/);
  });
});
