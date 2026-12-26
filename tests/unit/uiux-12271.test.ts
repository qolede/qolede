// 【追加 0.12271】UI/UX の見直しの試験 (一覧の下の余白・縮小画像の枠・薄い字・小さい字・押す所の高さ・表の見出しの Tab・切れた名前)
import fs from 'node:fs';
import path from 'node:path';
import { expect, test } from 'vitest';

const read = (p: string) => fs.readFileSync(path.resolve(__dirname, '../../src', p), 'utf8');
const css = read('styles/70-polish.css');
const block = css.slice(css.indexOf('【追加 0.12271】'));

test('一覧の下の余白は、重なっている操作盤の高さ (--cover-h) から作る', () => {
  expect(block).toMatch(/#view-folder \{ padding-bottom: max\(40px, calc\(var\(--cover-h, 0px\) \+ 20px\)\); \}/);
});

test('縮小画像の枠に線を引く (ファイルなしの破線はそのまま)', () => {
  expect(block).toContain('.gallery-item:not(.is-missing) .gallery-thumb { outline: 1px solid var(--view-border);');
});

test('薄くした字は 4.5:1 以上 (白地の #222 を 0.68 に薄めた色で確かめる)', () => {
  const m = /\.tree-row\.is-empty-group \.tree-label \{ opacity: ([\d.]+); \}/.exec(block)!;
  const a = Number(m[1]), v = 255 - (255 - 0x22) * a;
  const lum = (x: number) => { const c = x / 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
  expect((1 + 0.05) / (lum(v) + 0.05)).toBeGreaterThanOrEqual(4.5);
  expect(a).toBeLessThan(1);   // 0 件の分類が薄いことは変えない
});

test('11px に満たない字・24px に満たない押す所を残さない', () => {
  expect(block).toMatch(/\.set-keep, \.rs-tile \.rs-count, \.gallery-missing-badge, \.rt-missing \{ font-size: 11px; \}/);
  expect(block).toMatch(/\.tree-offspec \{ font-size: 11px;/);
  for (const s of ['#ip-close, #ct-close { min-width: 28px; min-height: 24px; }', '.set-sec-fold { min-height: 24px; }', '#crumbs .crumb, #crumbs .crumb-cur { padding-block: 3px; }'])
    expect(block).toContain(s);
});

test('管理項目の表の見出しは Tab で 1 か所だけ止まる', async () => {
  const src = read('app/delivery/record-table.ts');
  expect(src).not.toContain('class="rt-sort" tabindex="0"');
  expect(src).toContain(`tabindex="\${(RecordSort.col ? RecordSort.col === c : c === 'ファイル名') ? 0 : -1}"`);
  const wire = read('app/shell/preview-strategies.ts');
  expect(wire).toMatch(/e\.key === 'ArrowRight' \? at \+ 1 : e\.key === 'ArrowLeft' \? at - 1/);
});

test('左の欄の切れた名前は、載せたときに title を付ける', () => {
  expect(read('app/shell/tree-view.ts')).toMatch(/lab\.scrollWidth > lab\.clientWidth \+ 1\) lab\.title = lab\.textContent/);
});
