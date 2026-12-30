// 【追加 0.1341】DWG の WIPEOUT の枠の表示を、図面の WIPEOUTVARIABLES (70) に揃える (0.976 の DWG-3 の見直し。19 回目のレビュー)。
// 見本は acad-ts (MIT) で作った DWG と DXF (作り方は共有フォルダーの review-1341/samples-wipeout/make-wo.mjs)。リポジトリには入れない。
//   QD_WIPEOUT_SAMPLES=見本のフォルダ npx vitest run tests/unit/wipeout-1341.test.ts
// wo0_* は WIPEOUTFRAME を 0 (枠を出さない)、wo1_* は 1 にしたもの。どれも図形の表示の旗は AutoCAD と同じく 7
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, test } from 'vitest';
import { DwgReader, DxfReader } from '../../src/cad-engine/index';
import { CadWipeout } from '../../src/cad-engine/common/model';

const dir = process.env.QD_WIPEOUT_SAMPLES || '';
const frames = async (f: string) => {
  const b = fs.readFileSync(f), ab = b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer;
  const d: any = /\.dwg$/i.test(f) ? await DwgReader.parse(ab, path.basename(f)) : await DxfReader.parse(ab, path.basename(f));
  return d.entities().filter((e: unknown) => e instanceof CadWipeout).map((e: CadWipeout) => e.frame);
};
describe.skipIf(!dir)('見本 (QD_WIPEOUT_SAMPLES): DWG の WIPEOUT の枠は DXF と同じ', () => {
  const dwgs = dir ? fs.readdirSync(dir).filter(n => /^wo[01]_.*\.dwg$/i.test(n)).sort() : [];
  test('見本がある', () => { expect(dwgs.length).toBeGreaterThan(0); });
  test.each(dwgs)('%s', async (n) => {
    const want = n.startsWith('wo1_');
    const a = await frames(path.join(dir, n)), b = await frames(path.join(dir, n.replace(/\.dwg$/i, '.dxf')));
    expect(a).toEqual([want]);
    expect(b).toEqual([want]);
  });
});
