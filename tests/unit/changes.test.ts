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
    expect(names.filter(f => Number(f.slice(0, 4)) <= 563).length).toBe(MOVED);
    expect(names[0]).toBe('0281.md');
  });
  test('ファイルの名前と中身の版が合い、HTML の注釈を閉じる記号が無い', () => {
    for (const f of names) {
      const t = fs.readFileSync(path.join(dir, f), 'utf8');
      const v = Number(f.slice(0, 4));
      expect(t.startsWith(' Qolédé 0.' + v + ' ('), f).toBe(true);
      expect(t.includes('-->'), f).toBe(false);
    }
  });
});

describe('HTML の冒頭', () => {
  const src = fs.readFileSync('src/html/00-head-changelog.html', 'utf8');
  const js = fs.readFileSync('src/scripts/landing.js', 'utf8');
  const ver = (/const APP_VERSION = '0\.(\d+)';/.exec(js) as RegExpExecArray)[1];
  const html = assemble().toString('utf8');
  test('ソースには置き場の印だけがあり、履歴の本文が無い', () => {
    expect(src).toContain('@@QD_CHANGELOG@@');
    expect(src).not.toContain(' での変更点');
    expect(src).toContain('docs/changes');
    expect(src).toContain('改訂履歴_Qolédé.txt');
  });
  test('組み立てると今の版の欄だけが入り、印は残らない', () => {
    const head = html.slice(0, html.indexOf('-->'));
    expect(head).toContain(' Qolédé 0.' + ver + ' (');
    expect(head.match(/^ Qolédé 0\.\d+ \(/gm)).toHaveLength(1);
    expect(html).not.toContain('@@QD_CHANGELOG@@');
    expect(html.startsWith('<!DOCTYPE html>\n<!--\n')).toBe(true);
  });
  test('title は今の版', () => { expect(src).toContain('<title>Qolédé 0.' + ver + '</title>'); });
});
