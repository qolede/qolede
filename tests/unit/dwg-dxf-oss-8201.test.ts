// 【追加 0.8201】DWG・DXF の OSS と AutoCAD の見本 (omd-test-drawings、CC0) との突き合わせ: 行・列が 0 の並べた挿入と、用紙のビューポート
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, test } from 'vitest';
import { CadInsert, CadViewport, DwgReader, DxfReader, Point2D } from '../../src/cad-engine/index';
import { DwgHelpers } from '../../src/cad-engine/dwg-helpers';

const ascii = (s: string) => new TextEncoder().encode(s).buffer as ArrayBuffer;
const sec = (name: string, body: string[]) => ['0', 'SECTION', '2', name, ...body, '0', 'ENDSEC'];
// omd-test-drawings (CC0、AutoCAD LT 2027 で作った DWG と DXF の対) の置き場。リポジトリに入れない (QD_OMD_SAMPLES)
const OMD = process.env.QD_OMD_SAMPLES || '';
const omd = (f: string) => path.join(OMD, f);
const has = (...fs0: string[]) => !!OMD && fs0.every(f => fs.existsSync(omd(f)));
const load = async (f: string) => (/\.dwg$/.test(f) ? DwgReader : DxfReader).parse(fs.readFileSync(omd(f)).buffer.slice(0) as ArrayBuffer, f);

describe('0.8201 行・列の数が 0 の並べた挿入は 1 とみなす', () => {
  const ins = (n: string, m: string) => ascii([...sec('ENTITIES', ['0', 'INSERT', '8', '0', '2', 'B', '10', '0', '20', '0', '70', n, '71', m, '44', '10', '45', '5']), '0', 'EOF', ''].join('\n'));
  test('DXF の列 3・行 0 は 3 つ並ぶ (0.8200 までは 1 つ)', async () => {
    const e = (await DxfReader.parse(ins('3', '0'), 'a.dxf')).entities().filter(x => x instanceof CadInsert) as CadInsert[];
    expect(e.map(x => x.pos.x)).toEqual([0, 10, 20]);
  });
  test('列 0・行 2 も 2 つ並ぶ', async () => {
    const e = (await DxfReader.parse(ins('0', '2'), 'a.dxf')).entities().filter(x => x instanceof CadInsert) as CadInsert[];
    expect(e.map(x => x.pos.y)).toEqual([0, 5]);
  });
  test.skipIf(!has('nestref-2018.dwg', 'nestref-2018.dxf'))('nestref-2018: DWG のブロックの中の挿入の数が DXF と同じ (0.8200 までは 2 つ足りない)', async () => {
    const cnt = async (f: string) => { const d = await load(f); let n = 0; for (const b of Object.values(d.blocks()) as any[]) n += b.entities().filter((x: unknown) => x instanceof CadInsert).length; return n; };
    expect(await cnt('nestref-2018.dwg')).toBe(await cnt('nestref-2018.dxf'));
  });
});

describe('0.8201 用紙のビューポート', () => {
  // まだ開いていないレイアウトは 69 も 68 も 0 で書かれる。最初 (用紙全体) は捨て、2 つ目からは描く
  const vp = (x: string, w: string, id: string, st: string) => ['0', 'VIEWPORT', '8', '0', '67', '1', '10', x, '20', '50', '40', w, '41', '60', '68', st, '69', id, '12', '0', '22', '0', '45', '60', '90', '32864'];
  const doc = (vps: string[][]) => ascii([
    ...sec('BLOCKS', ['0', 'BLOCK', '2', '*Paper_Space0', '8', '0', ...vps.flat(), '0', 'LINE', '8', '0', '67', '1', '10', '0', '20', '0', '11', '100', '21', '100', '0', 'ENDBLK']),
    ...sec('ENTITIES', ['0', 'LINE', '8', '0', '10', '0', '20', '0', '11', '1', '21', '1']), '0', 'EOF', ''].join('\n'));
  test('DXF: 69 と 68 が 0 の 2 つ目のビューポートは描く (0.8200 までは捨てた)', async () => {
    const d = await DxfReader.parse(doc([vp('50', '300', '0', '0'), vp('60', '80', '0', '0')]), 'a.dxf');
    const all = d.paperLayouts().flatMap(l => l.viewportsArr);
    expect(all.length).toBe(1);
    expect(all[0].paperW).toBe(80);
  });
  test('DXF: 番号のある消したビューポート (68 = 0) は今までどおり描かない', async () => {
    const d = await DxfReader.parse(doc([vp('50', '300', '1', '1'), vp('60', '80', '2', '0')]), 'a.dxf');
    expect(d.paperLayouts().flatMap(l => l.viewportsArr).length).toBe(0);
  });
  test('DWG: 2 つ目からのビューポートは 1:1 で用紙の中心の近くを見ていても用紙全体とみなさない', () => {
    const v = new CadViewport(0, new Point2D(110, 80), 200, 140, new Point2D(100, 50), 140);
    expect(DwgHelpers.isOverallPageViewport(v)).toBe(true);   // 最初の 1 つに使う大まかな見分け
    expect(DwgHelpers.isOverallPageViewport(v, 0.001)).toBe(false);
  });
  for (const b of ['l2-vp-order-2018', 'tc-sheets-2018', 'annovis-2018', 'annovis-2013']) {
    test.skipIf(!has(b + '.dwg', b + '.dxf'))(`${b}: DWG と DXF のビューポートの数が同じ`, async () => {
      const n = async (f: string) => (await load(f)).paperLayouts().reduce((s, l) => s + l.viewportsArr.length, 0);
      const x = await n(b + '.dxf');
      expect(x).toBeGreaterThan(0);
      expect(await n(b + '.dwg')).toBe(x);
    });
  }
});
