import fs from 'node:fs';
import path from 'node:path';
// 【追加 0.1171】MPOLYGON (AutoCAD Map などの多角形) を塗りと輪郭線で描く。DXF は 70 が版で塗りの印が 71、塗りの色は 76 の後の 63・421。
// DWG は ODA の書く並び (dwg-hatch.ts の readDwgMPolygon)。DWG の見本は QD_MPOLYGON_SAMPLES のフォルダーにあれば読む (リポジトリには入れない)
import { describe, expect, test } from 'vitest';
import { DwgReader, DxfReader } from '../../src/cad-engine/index';
import { CadHatch, CadPolyline } from '../../src/cad-engine/common/model';

const dxfOf = (body: string[]) => ['0', 'SECTION', '2', 'ENTITIES', ...body, '0', 'ENDSEC', '0', 'EOF', ''].join('\n');
/** 10 × 10 の四角を 1 つの境界に持つ MPOLYGON (群コードの並びは ezdxf の書く形) */
function mpolygon(opts: { solid: boolean; fill?: string[]; ext?: number; pattern?: string[] }) {
  return ['0', 'MPOLYGON', '5', '2F', '100', 'AcDbEntity', '8', '0', '62', '2', '100', 'AcDbMPolygon',
    '70', '1', '10', '0', '20', '0', '30', '0', '210', '0', '220', '0', '230', String(opts.ext ?? 1),
    '2', opts.solid ? 'SOLID' : 'ANSI31', '71', opts.solid ? '1' : '0',
    '91', '1', '92', '3', '73', '1', '72', '0', '93', '4',
    '10', '0', '20', '0', '10', '10', '20', '0', '10', '10', '20', '10', '10', '0', '20', '10',
    '76', '1', ...(opts.pattern || []), ...(opts.fill || []), '11', '0', '21', '0', '99', '0'];   // 【変更 0.3437】11・21 はずらし (DXF Reference の HATCH「For MPolygon, offset vector」)。0.3436 までの試験は 1・0 だった
}
async function readDxf(body: string[]) {
  const doc: any = await DxfReader.parse(new TextEncoder().encode(dxfOf(body)).buffer, 'm.dxf');
  return doc.entities() as any[];
}

describe('0.1171 DXF の MPOLYGON', () => {
  test('塗り (71 = 1) は塗りの色 (63) で塗り、輪郭線は図形の色 (62) で閉じて描く', async () => {
    const ents = await readDxf(mpolygon({ solid: true, fill: ['63', '3'] }));
    expect(ents.length).toBe(2);
    const [h, pl] = ents;
    expect(h).toBeInstanceOf(CadHatch);
    expect(h.hatchType()).toBe(CadHatch.HatchType.SOLID);
    expect(h.properties().color.aciIndex).toBe(3);
    expect(h.boundaries()[0].map((q: any) => [q.x, q.y])).toEqual([[0, 0], [10, 0], [10, 10], [0, 10]]);
    expect(pl).toBeInstanceOf(CadPolyline);
    expect(pl.closed()).toBe(true);
    expect(pl.properties().color.aciIndex).toBe(2);
  });
  test('70 (版 = 1) を塗りの印と取り違えない。71 = 0 なら模様で、模様の線を持つ', async () => {
    const pattern = ['52', '0', '41', '1', '77', '0', '78', '1', '53', '45', '43', '0', '44', '0', '45', '-2.2', '46', '2.2', '79', '0'];
    const ents = await readDxf(mpolygon({ solid: false, pattern }));
    const h = ents[0];
    expect(h.hatchType()).toBe(CadHatch.HatchType.PREDEFINED);
    expect(h.patLines.length).toBe(1);
    expect(h.angle()).toBeCloseTo(45);
  });
  test('塗りの色の RGB (421)。無ければ図形の色で塗る', async () => {
    const rgb = (await readDxf(mpolygon({ solid: true, fill: ['421', String(0x336699)] })))[0].properties().color;
    expect([rgb.r, rgb.g, rgb.b]).toEqual([0x33, 0x66, 0x99]);
    expect((await readDxf(mpolygon({ solid: true })))[0].properties().color.aciIndex).toBe(2);
  });
  test('押し出しが (0,0,-1) なら塗りも輪郭線も左右を裏返す', async () => {
    const ents = await readDxf(mpolygon({ solid: true, ext: -1 }));
    expect(ents[0].boundaries()[0].map((q: any) => q.x + 0)).toEqual([0, -10, -10, 0]);
    expect(ents[1].verticesArr.map((v: any) => v.point.x + 0)).toEqual([0, -10, -10, 0]);
  });
  test('HATCH は今までどおり 70 が塗りの印', async () => {
    const hatch = ['0', 'HATCH', '8', '0', '100', 'AcDbHatch', '10', '0', '20', '0', '30', '0', '2', 'ANSI31', '70', '1', '71', '0',
      '91', '1', '92', '2', '72', '0', '73', '1', '93', '3', '10', '0', '20', '0', '10', '5', '20', '0', '10', '5', '20', '5', '75', '0', '76', '1'];
    const ents = await readDxf(hatch);
    expect(ents.length).toBe(1);
    expect(ents[0].hatchType()).toBe(CadHatch.HatchType.SOLID);
  });
});

// LibreCAD の試験の見本 (ezdxf で書き ODA File Converter で AC1015〜AC1032 にしたもの)。期待値は LibreCAD の mpolygon_dwg_tests と同じ
const dir = process.env.QD_MPOLYGON_SAMPLES || '';
describe.skipIf(!dir || !fs.existsSync(dir))('0.1171 DWG の MPOLYGON (見本)', () => {
  const read = async (f: string) => {
    const b = fs.readFileSync(path.join(dir, f));
    const doc: any = await DwgReader.parse(b.buffer.slice(b.byteOffset, b.byteOffset + b.length));
    return doc.entities() as any[];
  };
  test('mpolygon_solid.dwg: 塗りは緑 (3)、輪郭線は黄 (2) の 10 × 10 の四角', async () => {
    const ents = await read('mpolygon_solid.dwg');
    expect(ents.length).toBe(2);
    expect(ents[0].hatchType()).toBe(CadHatch.HatchType.SOLID);
    expect(ents[0].properties().color.aciIndex).toBe(3);
    expect(ents[0].boundaries()[0].map((q: any) => [q.x, q.y])).toEqual([[0, 0], [10, 0], [10, 10], [0, 10]]);
    expect(ents[1].properties().color.aciIndex).toBe(2);
  });
  test('版ごとの見本がみな読める (境界の数・閉じていない境界・ふくらみ)', async () => {
    const want: Record<string, number> = {
      'oda_solid_ac1015.dwg': 1, 'oda_solid_ac1024.dwg': 1, 'oda_pattern_ac1015.dwg': 1, 'oda_pattern_ac1018.dwg': 1,
      'oda_pattern30_ac1032.dwg': 2, 'oda_bulge_two_ac1015.dwg': 2, 'oda_three_loops_brick30_ac1032.dwg': 3,
      'oda_open_path_ac1032.dwg': 1, 'oda_ar_hbone_117_ac1032.dwg': 1,
    };
    for (const [f, n] of Object.entries(want)) {
      if (!fs.existsSync(path.join(dir, f))) continue;
      const ents = await read(f);
      expect(ents[0], f).toBeInstanceOf(CadHatch);
      expect(ents[0].boundaries().length, f).toBe(n);
      expect(ents.length, f).toBe(n + 1);
      if (f.includes('open_path')) expect(ents[1].closed()).toBe(false);
      if (f.includes('bulge')) expect(ents[1].verticesArr.length).toBeGreaterThan(4);
    }
  });
});
