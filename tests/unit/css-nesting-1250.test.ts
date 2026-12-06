// 【追加 0.1250】CSS の入れ子 (検討 modern-js-1206 の C2)。外側は #id 1 つ、深さは 1 段まで、という形を守る
// (この形なら、入れ子にしてもセレクタの強さが平らに書いたときと同じ。外側をセレクタの並び (a, b) にすると、
//  中の指定は :is(a, b) 扱いになり、強い方の強さになって勝ち負けが変わる)。tests/unit/css-flat.ts は、この形を前提にほどく
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, test } from 'vitest';
import { nestingOf } from './css-flat';

const dir = path.resolve(__dirname, '../../src/styles');
const files = fs.readdirSync(dir).filter(f => f.endsWith('.css'));

describe('C2 CSS の入れ子', () => {
  test.each(files)('%s: 外側は #id 1 つ・深さ 1 段', (f) => {
    const { parents, depth } = nestingOf(fs.readFileSync(path.join(dir, f), 'utf8'));
    for (const p of parents) expect(p, f).toMatch(/^#[A-Za-z][\w-]*$/);
    expect(depth, f).toBeLessThanOrEqual(2);   // 規則の中に 1 段 (@layer・@media は数えない)
  });
  test('入れ子にしたまとまりがある', () => {
    let n = 0;
    for (const f of files) n += nestingOf(fs.readFileSync(path.join(dir, f), 'utf8')).parents.length;
    expect(n).toBeGreaterThanOrEqual(60);
  });
});
