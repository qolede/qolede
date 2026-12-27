// 【追加 0.12521】画面の知らせは製品の名前 (Qolédé) で名乗る。「電子成果品ビューワ(ー)は」と書いた文が戻らないように見る
import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { foreignFormatMessage } from '../../src/common/foreign-formats';

const src = path.resolve(import.meta.dirname, '../../src');

describe('0.12521 画面の知らせの呼び名', () => {
  it('表示しない形式の案内は Qolédé と名乗る', () => {
    expect(foreignFormatMessage('a.one')).toBe('「a.one」は Microsoft OneNote のノート です。Qolédé では表示できません。Microsoft OneNote で開いてください。');
  });

  it('ソースの文に「電子成果品ビューワは・では」が無い', () => {
    const files = fs.readdirSync(src, { recursive: true, encoding: 'utf8' }).filter(f => /\.(ts|html)$/.test(f));
    expect(files.length).toBeGreaterThan(100);
    const bad = files.filter(f => /電子成果品ビュー(ワ|ア)ー?(は|で|の|が|を)/.test(fs.readFileSync(path.join(src, f), 'utf8')));
    expect(bad).toEqual([]);
  });
});
