// 【追加 0.936】レイヤパネルの「閉じる」(作者の依頼。属性の「閉じる」と同じ)
import { flattenCss } from './css-flat';
import { describe, expect, test } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const ts = readFileSync(resolve(__dirname, '../../src/app/shell/layer-page-bars.ts'), 'utf8');
const css = flattenCss(readFileSync(resolve(__dirname, '../../src/styles/70-polish.css'), 'utf8'));   // 【変更 0.1250】入れ子をほどいて見る

describe('レイヤパネルの「閉じる」', () => {
  test('見出しに「閉じる」のボタンがあり、押すと hide する', () => {
    expect(ts).toContain('<button type="button" class="lp-close" data-close="1" title="レイヤを閉じる (L・Esc)">閉じる</button>');
    expect(ts).toMatch(/closest\('\[data-close\]'\)\) \{ e\.preventDefault\(\); e\.stopPropagation\(\); LayerPanel\.hide\(\); return; \}/);
  });
  test('欄の中の Esc でも閉じる', () => {
    expect(ts).toContain("if (e.key === 'Escape' && LayerPanel.open) { e.preventDefault(); e.stopPropagation(); LayerPanel.hide(); }");
  });
  test('見た目は属性の「閉じる」と同じ (操作盤のボタンの色)', () => {
    expect(css).toContain('#overlay-layers .lp-head .lp-close { margin-inline-start: 8px;');
    expect(css).toContain('color: var(--c-text); background: var(--c-btn); border: 1px solid var(--c-line); border-radius: 4px; }');
  });
});
