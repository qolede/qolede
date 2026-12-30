// 【追加 0.1184】描く順 (SORTENTSTABLE): DXF・DWG の表を読み、モデル空間・用紙空間・ブロックの図形を並べ替える (cad-engine/sortents.ts)。
// 見本の突き合わせは QD_SORT_SAMPLES (「,」区切り。同じ名前の .dwg と .dxf の組 (acad-ts の samples の sample_AC10xx.dwg・_ascii.dxf、
// LibreDWG の test-data の TS1 など)。リポジトリには入れない) を渡したときだけ。DWG と DXF で並べ替えた後の図形のハンドルの順が同じこと
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, test } from 'vitest';
import { DwgReader, DxfReader } from '../../src/cad-engine/index';
import { CadLine, EntityProperties, Point2D } from '../../src/cad-engine/common/model';
import { SortEnts } from '../../src/cad-engine/common/sortents';
/** 【追加 0.10860】OBJECTS などの読み (dxf_objects.rs) を、節 sec の群コードだけの図面で受け取る */
const objectsOf = (codes: { code: number; value: string }[], sec = 'OBJECTS') => (DxfReader.splitCodes([{ code: 0, value: 'SECTION' }, { code: 2, value: sec }, ...codes, { code: 0, value: 'ENDSEC' }, { code: 0, value: 'EOF' }]) as any).objects;

const enc = (lines: (string | number)[]) => new TextEncoder().encode(lines.join('\n') + '\n').buffer;
const solid = (h: string, layer: string, x: number) => [0, 'SOLID', 5, h, 8, layer, 10, x, 20, 0, 11, x + 10, 21, 0, 12, x, 22, 10, 13, x + 10, 23, 10];
/** 画層 A の SOLID (10) と画層 B の SOLID (11)。sort があればモデル空間の表 (図形 10 の並べ替えのハンドルを 20 に) */
export const sortDxf = (sort: boolean, blk = false) => enc([
  0, 'SECTION', 2, 'TABLES', 0, 'TABLE', 2, 'BLOCK_RECORD', 0, 'BLOCK_RECORD', 5, '1F', 2, '*Model_Space', 0, 'BLOCK_RECORD', 5, '30', 2, 'BK', 0, 'ENDTAB', 0, 'ENDSEC',
  0, 'SECTION', 2, 'BLOCKS', 0, 'BLOCK', 8, '0', 2, 'BK', 70, 0, 10, 0, 20, 0, ...solid('31', 'A', 0), ...solid('32', 'B', 5), 0, 'ENDBLK', 0, 'ENDSEC',
  0, 'SECTION', 2, 'ENTITIES', ...solid('10', 'A', 0), ...solid('11', 'B', 5), 0, 'ENDSEC',
  0, 'SECTION', 2, 'OBJECTS', 0, 'DICTIONARY', 5, 'C', 100, 'AcDbDictionary',
  ...(sort ? [0, 'SORTENTSTABLE', 5, '40', 330, '41', 100, 'AcDbSortentsTable', 330, '1F', 331, '10', 5, '20'] : []),
  ...(blk ? [0, 'SORTENTSTABLE', 5, '42', 330, '43', 100, 'AcDbSortentsTable', 330, '30', 331, '31', 5, '90'] : []),
  0, 'ENDSEC', 0, 'EOF']);
const hs = (list: any[]) => list.map(e => String(e.properties().handle).toUpperCase());

describe('DXF', () => {
  test('モデル空間: 表の並べ替えのハンドルの順に並べ、_drawOrder を立てる', async () => {
    const d: any = await DxfReader.parse(sortDxf(true), 's.dxf');
    expect(hs(d.entities())).toEqual(['11', '10']);
    expect(d._drawOrder).toBe(true);
  });
  test('表が無ければ元の順で、_drawOrder は無い', async () => {
    const d: any = await DxfReader.parse(sortDxf(false), 'n.dxf');
    expect(hs(d.entities())).toEqual(['10', '11']);
    expect(d._drawOrder).toBeUndefined();
  });
  test('ブロックの表はそのブロックの中身を並べ替える', async () => {
    const d: any = await DxfReader.parse(sortDxf(false, true), 'b.dxf');
    expect(hs(d.blocks().BK.entities())).toEqual(['32', '31']);
    expect(d._drawOrder).toBe(true);
  });
});

describe('並べ替え', () => {
  const L = (h: string) => new CadLine(new Point2D(0, 0), new Point2D(1, 1), EntityProperties.of(h, '0', '#000000', 'CONTINUOUS', 0.25));
  test('表に無い図形は自分のハンドルで。ハンドルの無い図形は前の図形に付いて動く。同じ値は元の順', () => {
    const list = [L('A'), L(''), L('B'), L('C')];
    const t = { owner: '1F', sort: new Map([['A', 0xDn], ['C', 0xAn]]) };
    expect(SortEnts.apply(list, t)).toBe(true);
    expect(list.map(e => e.properties().handle)).toEqual(['C', 'B', 'A', '']);
    expect(SortEnts.apply(list, t)).toBe(false);
  });
  test('【変更 0.10860】読み (dxf_objects.rs): 330 (空間)・331 と 5 の組。100 の前の 330 (持ち主の辞書) は空間にしない', () => {
    const codes = [[0, 'SORTENTSTABLE'], [5, '40'], [330, '41'], [100, 'AcDbSortentsTable'], [330, '1f'], [331, '10'], [5, '2a'], [331, 'zz'], [5, '1'], [0, 'ENDSEC']].map(([code, value]) => ({ code: Number(code), value: String(value) }));
    const [t] = DxfReader.sortTablesOf(objectsOf(codes));
    expect(t.owner).toBe('1F');
    expect([...t.sort]).toEqual([['10', 0x2An]]);
  });
});

const dirs = (process.env.QD_SORT_SAMPLES || '').split(',').filter(Boolean);
describe.skipIf(!dirs.length)('見本 (QD_SORT_SAMPLES): DWG と DXF で並べ替えた後の順が同じ', () => {
  const pairs: [string, string][] = [];
  for (const d of dirs) for (const n of fs.readdirSync(d)) {
    if (!/\.dwg$/i.test(n)) continue;
    const base = n.replace(/\.dwg$/i, '');
    const x = [base + '.dxf', base + '_ascii.dxf'].map(m => path.join(d, m)).find(m => fs.existsSync(m) && /SORTENTSTABLE/.test(fs.readFileSync(m, 'latin1')));
    if (x) pairs.push([path.join(d, n), x]);
  }
  const rd = async (f: string) => { const b = fs.readFileSync(f), ab = b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer; return (/\.dwg$/i.test(f) ? await DwgReader.parse(ab, path.basename(f)) : await DxfReader.parse(ab, path.basename(f))) as any; };
  test.each(pairs)('%s', async (dwg, dxf) => {
    const a = await rd(dwg), b = await rd(dxf);
    // 読み方の違いで図形の数は揃わない (DXF だけ展開するものなど) ので、両方にあるハンドルの最初に出た順を比べる
    const uniq = (d: any) => [...new Set(hs(d.entities()).filter(h => /^[0-9A-F]+$/.test(h)))];
    const ua = uniq(a), ub = uniq(b), both = new Set(ua.filter(h => ub.includes(h)));
    expect(a._drawOrder).toBe(b._drawOrder);
    if (process.env.QD_SORT_LOG) console.log(path.basename(dwg), a._drawOrder, both.size);
    if (both.size < 2) return;   // 図形がほとんど無い見本 (順を比べられない)
    expect(ua.filter(h => both.has(h))).toEqual(ub.filter(h => both.has(h)));
  });
});
