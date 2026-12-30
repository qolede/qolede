// 【追加 0.12131】速さと安定のレビュー: かな・漢字などは Unicode の対応表を引かずに大文字・小文字をそろえる (rust/kernels の spec_tables.rs の caseless)。
// その範囲の字が toUpperCase・toLowerCase で変わらないことを確かめる
import fs from 'node:fs';
import { expect, test } from 'vitest';

test('caseless の範囲の字は大文字・小文字の区別が無い', () => {
  const src = fs.readFileSync(new URL('../../rust/kernels/src/delivery/spec_tables.rs', import.meta.url), 'utf8');
  const body = /fn caseless\(c: u16\) -> bool \{\s*matches!\(c, ([^)]*)\)/.exec(src)![1]!;
  const ranges = body.split('|').map(r => r.split('..=').map(v => Number(v.trim())) as [number, number]);
  const bad: string[] = [];
  let n = 0;
  for (const [a, b] of ranges) for (let c = a; c <= b; c++, n++) {
    const s = String.fromCharCode(c);
    if (s.toUpperCase() !== s || s.toLowerCase() !== s) bad.push(c.toString(16));
  }
  expect(bad).toEqual([]);
  expect(n).toBeGreaterThan(30000);
});
