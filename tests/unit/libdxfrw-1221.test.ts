// 【追加 0.1221】libdxfrw (GPL-2.0 以降) との突き合わせで見つけた所の試験 (0.1221〜0.1225)
import { describe, expect, test } from 'vitest';
import { CadMtext, CadText, DxfReader } from '../../src/cad-engine/index';

const ascii = (s: string) => new TextEncoder().encode(s).buffer as ArrayBuffer;
const sec = (name: string, body: string[]) => ['0', 'SECTION', '2', name, ...body, '0', 'ENDSEC'];
const file = (ents: string[], blocks: string[] = []) =>
  ascii([...(blocks.length ? sec('BLOCKS', blocks) : []), ...sec('ENTITIES', ents), '0', 'EOF', ''].join('\n'));
const parse = (ents: string[], blocks: string[] = []) => DxfReader.parse(file(ents, blocks), 'a.dxf');

// R2018 の複数行の属性 (ezdxf 1.4 の書き出しと同じ並び。1 は 1 行目だけ、101 の後に MTEXT)
const mlAttrib = (kind: 'ATTRIB' | 'ATTDEF', flags = 0) => [
  '0', kind, '5', '35', '100', 'AcDbEntity', '8', 'L1', '62', '3', '100', 'AcDbText', '10', '5', '20', '6', '30', '0', '40', '2.5', '1', 'L1', '7', 'STANDARD',
  '100', kind === 'ATTRIB' ? 'AcDbAttribute' : 'AcDbAttributeDefinition', ...(kind === 'ATTDEF' ? ['3', 'PROMPT'] : []), '2', 'TAG', '70', String(flags), '74', '3', '71', '2', '72', '0',
  '11', '0', '21', '0', '31', '0', '101', 'Embedded Object', '10', '5', '20', '6', '30', '0', '40', '2.5', '41', '0', '46', '0', '71', '1', '72', '5',
  '1', 'L1\\PL2\\PL3'];

describe('0.1221 DXF の複数行の属性 (R2018)', () => {
  test('ATTRIB は埋め込みの MTEXT で 3 行に出る (0.1220 までは 1 行目だけ)', async () => {
    const e = (await parse(mlAttrib('ATTRIB'))).entities();
    const m = e.find(x => x instanceof CadMtext) as CadMtext;
    expect(m).toBeTruthy();
    expect(m.plainText().split('\n')).toEqual(['L1', 'L2', 'L3']);
    expect([m.pos.x, m.pos.y, m.h]).toEqual([5, 6, 2.5]);
    expect(m.properties().layerName).toBe('L1');
    expect(e.some(x => x instanceof CadText)).toBe(false);
  });
  test('隠す属性 (70 の 1) は今までどおり出さない', async () => {
    const e = (await parse(mlAttrib('ATTRIB', 1))).entities();
    expect(e.length).toBe(0);
  });
  test('1 行の属性 (101 が無い) は今までどおり TEXT で出る', async () => {
    const e = (await parse(['0', 'ATTRIB', '8', '0', '10', '1', '20', '2', '40', '2', '1', 'ONE', '100', 'AcDbAttribute', '2', 'T', '70', '0'])).entities();
    const t = e.find(x => x instanceof CadText) as CadText;
    expect(t.txt).toBe('ONE');
  });
  test('ブロックの中の定数の複数行の ATTDEF は既定値を 3 行で出す', async () => {
    const blk = ['0', 'BLOCK', '8', '0', '2', 'B', '70', '0', '10', '0', '20', '0', ...mlAttrib('ATTDEF', 2), '0', 'ENDBLK'];
    const doc: any = await parse(['0', 'INSERT', '8', '0', '2', 'B', '10', '0', '20', '0'], blk);
    const b = doc.blocks();
    const be: any[] = b['B'].entitiesArr;
    const m = be.find(x => x instanceof CadMtext) as CadMtext;
    expect(m.plainText().split('\n')).toEqual(['L1', 'L2', 'L3']);
  });
  test('ブロックの外の ATTDEF は今までどおり名札 (2) を出す', async () => {
    const e = (await parse(mlAttrib('ATTDEF'))).entities();
    const t = e.find(x => x instanceof CadText) as CadText;
    expect(t.txt).toBe('TAG');
  });
});

