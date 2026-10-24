// 【追加 0.440】import の向きを確かめる道具 (tools/deps-check.mjs) の試験と、今のソースがその決まりを守っていること
import { describe, expect, test } from 'vitest';
// @ts-expect-error  道具は .mjs (型の宣言が無い)
import { cycleEdges, graph, importsOf, ruleViolations } from '../../tools/deps-check.mjs';
import fs from 'node:fs';
import path from 'node:path';

describe('import の拾い方', () => {
  const f = path.resolve('src/app/x.ts');
  test('動くときの import だけを拾う (型だけのもの・npm の部品は数えない)', () => {
    const src = [
      "import { a } from './00-prelude';",
      "import type { B } from './02-file-rec';",
      "import { type C, type D } from './02-app-state';",
      "import { type E, f } from './03-thumbnails';",
      "import {",
      "  g,",
      "  h,",
      "} from '../office-core/index';",
      "import DOMPurify from 'dompurify';",
      "import './side-effect';",
      "export * from './18-nav-status';",
      "export type { T } from './19-toolbar';",
      "export const s = 'x' + \"from './no'\";",
      "  import { indented } from './not-top';",
    ].join('\n');
    expect(importsOf(src, f)).toEqual(['app/00-prelude.ts', 'app/03-thumbnails.ts', 'office-core/index.ts', 'app/side-effect', 'app/18-nav-status.ts']);
  });
  test('回り込みは、互いに行き来できるまとまりの中の import', () => {
    const g = new Map([['a', ['b']], ['b', ['a', 'c']], ['c', ['d']], ['d', []]]);
    expect(cycleEdges(g)).toEqual(['a -> b', 'b -> a']);
  });
});

test('今のソースは、決まりの例外・回り込みを基準 (tools/deps-baseline.json) より増やしていない', () => {
  const base = JSON.parse(fs.readFileSync('tools/deps-baseline.json', 'utf8'));
  const g = graph();
  expect(ruleViolations(g).filter((x: string) => !base.rules.includes(x))).toEqual([]);
  expect(cycleEdges(g).filter((x: string) => !base.cycles.includes(x))).toEqual([]);
});
