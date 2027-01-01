// 凍結した画層に置いたブロックは、展開した図形に配置の画層を控える (描く側は中身ごと出さない)
import { describe, expect, test } from 'vitest';
import { DxfReader } from '../../src/cad-engine/dxf';
import { CadInsert } from '../../src/cad-engine/common/model';
import { DocumentPostProcessor } from '../../src/cad-engine/common/post-process';

const g = (...a: (string | number)[]) => a.join('\n');
const layer = (n: string, flag: number, color = 7) => g(0, 'LAYER', 2, n, 70, flag, 62, color, 6, 'CONTINUOUS');
const line = g(0, 'LINE', 8, 'PARTS', 10, 0, 20, 0, 11, 10, 21, 0);
const insert = (b: string, ln: string, sx = 1, sy = 1) => g(0, 'INSERT', 8, ln, 2, b, 10, 0, 20, 0, 41, sx, 42, sy);
const block = (n: string, body: string) => g(0, 'BLOCK', 2, n, 10, 0, 20, 0, body, 0, 'ENDBLK');

describe('凍結した画層に置いたブロック', () => {
  test('入れ子でも、縦横の尺度が違っても、中の図形に凍結した画層を控える', async () => {
    const text = g(0, 'SECTION', 2, 'TABLES', 0, 'TABLE', 2, 'LAYER', layer('PARTS', 0), layer('ON', 0), layer('ICE', 1), layer('OFF', 0, -7), 0, 'ENDTAB', 0, 'ENDSEC',
      0, 'SECTION', 2, 'BLOCKS', block('LEAF', line), block('MID', insert('LEAF', 'ICE')), block('MID2', insert('LEAF', 'ICE', 2, 1)), 0, 'ENDSEC',
      0, 'SECTION', 2, 'ENTITIES', insert('MID', 'ON'), insert('MID', 'ON', 2, 1), insert('MID2', 'ON'), insert('LEAF', 'OFF'), 0, 'ENDSEC', 0, 'EOF') + '\n';
    const doc = await DxfReader.parse(new TextEncoder().encode(text).buffer as ArrayBuffer, 'x.dxf');
    expect(doc.layer('ICE').frozen).toBe(true);
    expect(doc.layer('OFF').frozen).toBeUndefined();   // 非表示の画層は中身を隠さない
    const own = new WeakMap(), expand = DocumentPostProcessor.expandBudget();
    DocumentPostProcessor.owners = own;
    DocumentPostProcessor.ownerFilter = n => !!doc.layer(n).frozen;
    try {
      const got = doc.entities().filter((e): e is CadInsert => e instanceof CadInsert).map(e => expand(e, doc.blocks()[e.blockName()], doc.blocks()).map(x => own.get(x)));
      expect(got).toEqual([[['ICE']], [['ICE']], [['ICE']], [undefined]]);
    } finally { DocumentPostProcessor.owners = null; DocumentPostProcessor.ownerFilter = null; }
  });
});
