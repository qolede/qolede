// 【追加 0.2842】R2018 の複数行の属性で、埋め込みの MTEXT の後ろを読み飛ばしてタグ・印まで読み、隠す印 (1) に従う。
// 並びは LibreDWG 8a704bc (ODA に合わせた AcDbMTextObjectEmbedded)。見本 (リポジトリに入れない) は QD_MLATT_SAMPLES のフォルダーに
//   sample_AC1032.dwg (acad-ts の samples、MIT。複数行の属性 MULTI_LINE_ATT を持つ) と、それを acad-ts の DwgWriter で
//   隠す印を立てて書き直した hidden_AC1032.dwg (作り方は同じフォルダーの h.mjs)。
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, test } from 'vitest';
import { CadMtext, DwgReader } from '../../src/cad-engine/index';
import { ParseWarn } from '../../src/cad-engine/common/model';

const dir = process.env.QD_MLATT_SAMPLES;
const has = !!dir && fs.existsSync(path.join(dir, 'hidden_AC1032.dwg'));
async function mtexts(f: string) {
  ParseWarn.reset();
  const doc: any = await DwgReader.parse(fs.readFileSync(path.join(dir!, f)).buffer.slice(0) as ArrayBuffer, f);
  const all: any[] = [...doc.entities()];
  for (const b of Object.values(doc.blocks()) as any[]) all.push(...(b.entities ? b.entities() : []));
  const warns = JSON.stringify((ParseWarn as any).summary ? (ParseWarn as any).summary() : '');
  return { texts: all.filter(e => e instanceof CadMtext).map(e => e.text()), warns };
}
describe('R2018 の複数行の属性 (0.2842)', () => {
  test.skipIf(!has)('隠す印の付いた複数行の属性は出さない (隠していなければ今までどおり出す)', async () => {
    const a = await mtexts('sample_AC1032.dwg'), b = await mtexts('hidden_AC1032.dwg');
    expect(a.warns).not.toContain('attribMtextTail');
    expect(b.warns).not.toContain('attribMtextTail');
    const multi = (t: string[]) => t.filter(s => s.includes('my multi line text for the attrrib')).length;
    expect(multi(a.texts)).toBe(1);
    expect(multi(b.texts)).toBe(0);
  });
});
