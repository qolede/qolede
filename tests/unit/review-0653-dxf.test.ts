// 【追加 0.698】0.653 のレビューの X51・X52・X53。DXF の文字・画層の色・表示しない図形。
// 入力はレビューの台本 (reports/review-0653-dxf-mtext-whitespace-check.cjs・dxf-layer-true-color-check.cjs・dxf-visibility-check.cjs) と同じ形。
import { describe, expect, test } from 'vitest';
import { DxfReader } from '../../src/cad-engine/dxf';
import { CadLine, CadMtext } from '../../src/cad-engine/common/model';

/** [群コード, 値] の並びから ASCII DXF を作る */
const dxf = (pairs: [number, string][]) => {
  const t = pairs.map(([c, v]) => String(c).padStart(3) + '\n' + v).join('\n') + '\n';
  const b = new TextEncoder().encode(t);
  return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer;
};
const sec = (name: string, body: [number, string][]): [number, string][] => [[0, 'SECTION'], [2, name], ...body, [0, 'ENDSEC']];
const ents = (body: [number, string][]) => dxf([...sec('ENTITIES', body), [0, 'EOF']]);
const all = (doc: any): any[] => [...doc.entities(), ...doc.paperLayouts().flatMap((l: any) => l.entities())];

describe('X51 MTEXT の区切りの位置の空白', () => {
  test('3 の末尾・1 の先頭の空白を残してつなぐ', async () => {
    const doc = await DxfReader.parse(ents([[0, 'MTEXT'], [8, '0'], [10, '0'], [20, '0'], [40, '2.5'], [3, 'A'.repeat(249) + ' '], [1, 'B']]), 'a.dxf');
    const m = all(doc).find(e => e instanceof CadMtext) as any;
    expect(m.text()).toBe('A'.repeat(249) + ' B');
    const doc2 = await DxfReader.parse(ents([[0, 'MTEXT'], [8, '0'], [10, '0'], [20, '0'], [40, '2.5'], [3, 'one'], [1, ' two']]), 'a.dxf');
    expect((all(doc2).find(e => e instanceof CadMtext) as any).text()).toBe('one two');
  });
});

describe('X52 画層の実 RGB (420)', () => {
  test('420 があれば 62 の色番号より優先する。無ければ今までどおり', async () => {
    const layer = (name: string, extra: [number, string][]): [number, string][] => [[0, 'LAYER'], [2, name], [70, '0'], [62, '1'], ...extra];
    const doc = await DxfReader.parse(dxf([...sec('TABLES', [[0, 'TABLE'], [2, 'LAYER'], ...layer('tc', [[420, '13132850']]), ...layer('aci', []), [0, 'ENDTAB']]),
      ...sec('ENTITIES', [[0, 'LINE'], [8, 'tc'], [10, '0'], [20, '0'], [11, '1'], [21, '0']]), [0, 'EOF']]), 'a.dxf');
    expect(doc.layer('tc').color.toHex()).toBe('#c86432');
    expect(doc.layer('aci').color.toHex()).toBe('#ff0000');
  });
});

describe('X53 60 が 1 の図形は描かない', () => {
  test('表示しない線を除き、表示する線は残す', async () => {
    const doc = await DxfReader.parse(ents([[0, 'LINE'], [8, '0'], [60, '0'], [10, '0'], [20, '0'], [11, '10'], [21, '0'],
      [0, 'LINE'], [8, '0'], [60, '1'], [10, '0'], [20, '1'], [11, '10'], [21, '1'],
      [0, 'LINE'], [8, '0'], [10, '0'], [20, '2'], [11, '10'], [21, '2']]), 'a.dxf');
    const lines = all(doc).filter(e => e instanceof CadLine) as any[];
    expect(lines.map(l => l.start().y).sort()).toEqual([0, 2]);
  });
});
