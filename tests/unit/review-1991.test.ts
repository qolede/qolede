// 【追加 0.1991】39 回目のコード全体レビュー: ハイコントラストでの選んだ・押した状態 (R1)・「その他」の ✓ (R2)・
//   使われない CSS (RF1)・「n MB」の写し (RF2)
import { describe, expect, test } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { mbText } from '../../src/common/size-text';

const css = (n: string) => fs.readFileSync(path.join(__dirname, '../../src/styles', n), 'utf8');
const forced = (s: string) => {
  const i = s.indexOf('@media (forced-colors: active) {\n        :is(.tree-row.selected');
  return i < 0 ? '' : s.slice(i, s.indexOf('\n      }\n', i));
};

describe('R1 ハイコントラスト (forced-colors) で選んだ・押した状態を OS の選択の色で塗る', () => {
  const b = forced(css('70-polish.css'));
  test('ツリーの選んだ行・入のボタン・押したボタン・データの木の選んだ行を Highlight に', () => {
    for (const sel of ['.tree-row.selected', '.tb-btn.active', 'button[aria-pressed="true"]', '.dt-sel > .dt-h', '.po-item.po-here', '.rs-tile.is-current'])
      expect(b).toContain(sel);
    expect(b).toMatch(/forced-color-adjust: none; background-color: Highlight !important; color: HighlightText !important;/);
    expect(b).toContain(') * { color: inherit !important; }');   // 【変更 0.2011】入れ子をやめて平らに (40 回目のレビュー R1)
  });
  test('キーで木にいるときの印 (ふだんは影) を輪にする・背景色の見本は輪で', () => {
    expect(b).toMatch(/#file-tree:focus-within \.tree-row\.selected \{ outline: 2px solid CanvasText/);
    expect(b).toMatch(/\.tb-swatch\.active \{ outline: 3px solid Highlight/);
  });
});

describe('R2 「その他」の入・切の項目 (menuitemcheckbox) に ✓ を出す', () => {
  test('aria-checked でも ✓ が付く (0.952 から aria-checked なのに aria-pressed だけを見ていた)', () => {
    expect(css('70-polish.css')).toContain('#more-pop button:is([aria-pressed="true"], [aria-checked="true"])::after { content: " ✓";');
    expect(css('60-touch-ui.css')).toContain('button:is([aria-pressed="true"], [aria-checked="true"])::after { font-weight: bold; }');
  });
});

describe('RF1 使われない CSS を外した', () => {
  test('どこからも付けない名前の指定が残っていない', () => {
    const all = ['10-start-screen.css', '30-viewers.css', '60-touch-ui.css'].map(css).join('\n');
    for (const n of ['.qd-todo', '.pv-bar', '.ofd-hdr', '.ofd-ftr', '.oc-bar', '.dock-last', 'li.md-task']) expect(all).not.toContain(n);
  });
});

describe('RF2 「n MB」(common/size-text の mbText)', () => {
  test('今までの式と数が同じで、3 桁ごとに区切り、数と単位の間を空ける', () => {
    const old = (b: number) => Math.round(b / 1048576);
    for (const b of [0, 1, 524287, 524288, 1048576, 50 * 1048576 + 1, 1024 * 1048576, 1500 * 1048576, 2 ** 40])
      expect(mbText(b)).toBe(old(b).toLocaleString('ja-JP') + ' MB');
    expect(mbText(1024 * 1048576)).toBe('1,024 MB');
    expect(mbText(12 * 1048576)).toBe('12 MB');
  });
  test('src に同じ式が残っていない', () => {
    const seen: string[] = [];
    const walk = (d: string) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) { if (e.name !== 'vendor') walk(p); }
      else if (/\.ts$/.test(e.name) && e.name !== 'size-text.ts' && /Math\.round\([^;]*\/\s*(?:1048576|1024 \/ 1024|MB)\)(?:\.toLocaleString\(\))?\s*\}?\s*\+?\s*'?\s?MB/.test(fs.readFileSync(p, 'utf8'))) seen.push(p);
    } };
    walk(path.join(__dirname, '../../src'));
    expect(seen).toEqual([]);
  });
});
