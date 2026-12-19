// 【追加 0.564】変更履歴のファイル (docs/changes/0NNN.md) の試験。
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, test } from 'vitest';
import { assemble } from '../../tools/assemble.mjs';

const dir = 'docs/changes';
const names = fs.readdirSync(dir).filter(f => f.endsWith('.md')).sort();
const MOVED = 192;   // 0.563 までの版の数 (head から移した分)

describe('変更履歴のファイル', () => {
  test('0.563 までの版は、移した数と同じだけある', () => {
    expect(names.filter(f => Number(f.slice(0, -3)) <= 563).length).toBe(MOVED);   // 【変更 0.10101】5 桁の版 (10101.md) も
    expect(names[0]).toBe('0281.md');
  });
  test('ファイルの名前と中身の版が合い、HTML の注釈を閉じる記号が無い', () => {
    for (const f of names) {
      const t = fs.readFileSync(path.join(dir, f), 'utf8');
      const v = Number(f.slice(0, -3));   // 【変更 0.10101】5 桁の版も
      expect(t.startsWith(' Qolédé 0.' + v + ' ('), f).toBe(true);
      expect(t.includes('-->'), f).toBe(false);
    }
  });
});

describe('HTML の冒頭', () => {
  const src = fs.readFileSync('src/html/00-head-changelog.html', 'utf8');
  const js = fs.readFileSync('src/scripts/landing.ts', 'utf8');
  const ver = (/const APP_VERSION = '0\.(\d+)';/.exec(js) as RegExpExecArray)[1];
  const html = assemble().toString('utf8');
  test('ソースには置き場の印だけがあり、履歴の本文が無い', () => {
    expect(src).toContain('@@QD_HEADER@@');
    expect(src).not.toContain(' での変更点');
  });
  // 【変更 0.945】冒頭の注釈は版・著作権・使用許諾・ソースの置き場の 4 行だけ
  test('組み立てると冒頭の注釈は 4 行だけになり、印は残らない', () => {
    const head = html.slice(0, html.indexOf('-->') + 3);
    expect(head).toBe('<!DOCTYPE html>\n<!--\n Qolédé 0.' + ver + ' (電子成果品/電子納品物ビューワ)\n Copyright (c) 2026 Osamu Sato\n License: GNU General Public License v3.0 (GPL-3.0)\n Source: https://github.com/qolede/qolede\n-->');
    expect(head).not.toContain(' での変更点');
    expect(html).not.toContain('@@QD_HEADER@@');
  });
  test('title は今の版', () => { expect(src).toContain('<title>Qolédé 0.' + ver + '</title>'); });
});
