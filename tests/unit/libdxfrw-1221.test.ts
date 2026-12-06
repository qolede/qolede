// 【追加 0.1221】libdxfrw (GPL-2.0 以降) との突き合わせで見つけた所の試験 (0.1221〜0.1225)
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, test } from 'vitest';
import { CadHatch, CadMtext, CadPolyline, CadText, CadWipeout, DwgReader, DxfReader } from '../../src/cad-engine/index';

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

// MTEXT の背景の印 (90) を変えて読む
const mtextBg = (flags: number, extra: string[] = []) => ['0', 'MTEXT', '8', '0', '10', '10', '20', '20', '40', '2', '41', '20', '71', '1', '1', 'AB',
  '90', String(flags), '63', '1', '45', '1.5', ...extra];
describe('0.1222 MTEXT の背景 (DXF の直しと DWG)', () => {
  test('90 の 1 は 63 の色で塗る (0.971 から変わらない)', async () => {
    const e = (await parse(mtextBg(1))).entities();
    const h = e.find(x => x instanceof CadHatch) as CadHatch;
    expect(h).toBeTruthy();
    expect(h.properties().color.aciIndex).toBe(1);
    expect(e.some(x => x instanceof CadWipeout)).toBe(false);
  });
  test('90 の 3 (図面の背景の色) は背景の色で隠す (0.1221 までは 63 の色で塗った)', async () => {
    const e = (await parse(mtextBg(3))).entities();
    expect(e.some(x => x instanceof CadWipeout)).toBe(true);
    expect(e.some(x => x instanceof CadHatch)).toBe(false);
  });
  test('90 の 16 (R2018 の文字の枠) は枠を引く。枠の大きさは文字の範囲 (倍率 1)', async () => {
    const e = (await parse(mtextBg(16))).entities();
    const f = e.find(x => x instanceof CadPolyline) as CadPolyline;
    expect(f).toBeTruthy();
    const xs = f.verticesArr.map((v: any) => v.point.x), ys = f.verticesArr.map((v: any) => v.point.y);
    expect([Math.min(...xs), Math.max(...xs), Math.max(...ys)]).toEqual([10, 30, 20]);
    expect(e.some(x => x instanceof CadHatch || x instanceof CadWipeout)).toBe(false);
  });
  test('90 が 0 なら背景なし', async () => {
    const e = (await parse(mtextBg(0))).entities();
    expect(e.length).toBe(1);
  });
  // ACadSharp (MIT) の見本 (リポジトリに入れない。QD_ACADSHARP_SAMPLES、既定は 1 つ上の samples\acadsharp)。DXF と DWG で背景の数と色が同じ
  const DIR = process.env.QD_ACADSHARP_SAMPLES || path.resolve(__dirname, '../../../samples/acadsharp');
  const hatchesIn = (doc: any) => {
    const out: CadHatch[] = [];
    for (const b of Object.values(doc.blocks()) as any[]) for (const e of b.entitiesArr) if (e instanceof CadHatch && e.pattern === 'SOLID') out.push(e);
    return out.map(h => h.properties().color.toHex()).sort();
  };
  for (const v of ['AC1018', 'AC1024', 'AC1032']) {
    const fw = path.join(DIR, `sample_${v}.dwg`), fx = path.join(DIR, 'sample_AC1032_ascii.dxf');
    test.skipIf(!fs.existsSync(fw) || !fs.existsSync(fx))(`sample_${v}.dwg の MTEXT の背景が DXF と同じに出る`, async () => {
      const rd = (f: string) => { const b = fs.readFileSync(f); return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength); };
      const dw = await DwgReader.parse(rd(fw), path.basename(fw));
      const dx = await DxfReader.parse(rd(fx), 'sample_AC1032_ascii.dxf');
      const a = hatchesIn(dw), b = hatchesIn(dx);
      expect(a.length).toBeGreaterThanOrEqual(2);
      expect(a).toEqual(b);
    });
  }
});
