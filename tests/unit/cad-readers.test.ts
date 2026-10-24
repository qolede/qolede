// CAD の読み取りの単体試験 (Vitest)。手元の見本の図面を読み、図形の種類ごとの数・レイヤの数・ブロックの数・範囲を記録して、
// 次からの変化を見張る (記録は __snapshots__)。読み取りを直して数が変わったら、意図どおりか確かめてから
// npx vitest run -u で記録を更新する。
// 見本は「電子成果品ビューワー\電子成果品CADsample」(この repo の外)。無ければ (OneDrive のクラウドだけにあるなど) 飛ばす。
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, test } from 'vitest';
import { DxfReader, DwgReader, JwwReader, P21Reader, SfcReader, SxfZipReader } from '../../src/cad-engine/index';

const DIR = process.env.QD_CAD_SAMPLES || path.resolve(__dirname, '../../../電子成果品CADsample');
const FILES = [
  '@2Dxf.dxf', '@2Dxf.sfc', '@2Dxf.p21', '@2Dxf.jww', '@2Dxfv2.30-2.51.jww', '@2Dxfv6.00-6.21a.jww',
  '〇〇〇〇〇〇〇〇〇.dxf', '〇〇〇〇〇〇〇〇〇.sfc', '〇〇〇〇〇〇〇〇〇.p21', '〇〇〇〇〇〇〇〇〇.sfz', '〇〇〇〇〇〇〇〇〇.p2z', '〇〇〇〇〇〇〇〇〇.jww',
  'Test5.dxf', 'Test5.sfc', 'Test5.p21', 'mensekihyo.sfc', 'mensekihyo.jww',
  '2Darcs.dxf', '2Dhatch.dxf', '2Dellipses.dxf', 'splines.dxf', 'texts.dxf', 'blocks2.dxf', 'circle_R12.dxf',
  '3D slide.dwg', 'air_suspension.dwg', 'circle_2013.dwg', 'line_R14.dwg', 'point3d_2004.dwg',
  'polyline2d_line_2000.dwg', 'polyline2d_line_2007.dwg', 'polyline2d_line_2010.dwg', 'polyline2d_line_2013.dwg',
];
const READERS: Record<string, any> = { dxf: DxfReader, dwg: DwgReader, jww: JwwReader, p21: P21Reader, sfc: SfcReader, sfz: SxfZipReader, p2z: SxfZipReader };

const r3 = (v: number) => (Number.isFinite(v) ? Math.round(v * 1000) / 1000 : String(v));
function summary(doc: any) {
  const kinds: Record<string, number> = {};
  for (const e of doc.entities()) kinds[e.constructor.name] = (kinds[e.constructor.name] || 0) + 1;
  let bounds: any = null;
  for (const e of doc.entities()) {
    let b: any = null;
    try { b = e.bounds && e.bounds(); } catch { b = null; }
    if (!b || !Number.isFinite(b.minX)) continue;
    bounds = bounds ? { minX: Math.min(bounds.minX, b.minX), minY: Math.min(bounds.minY, b.minY), maxX: Math.max(bounds.maxX, b.maxX), maxY: Math.max(bounds.maxY, b.maxY) } : { ...b };
  }
  return {
    entities: doc.entities().length,
    kinds: Object.fromEntries(Object.entries(kinds).sort()),
    layers: Object.keys(doc.layers() || {}).length,
    blocks: Object.keys(doc.blocks() || {}).length,
    paperLayouts: (doc.paperLayouts() || []).length,
    bounds: bounds && { minX: r3(bounds.minX), minY: r3(bounds.minY), maxX: r3(bounds.maxX), maxY: r3(bounds.maxY) },
  };
}

describe('CAD の読み取り', () => {
  for (const f of FILES) {
    const full = path.join(DIR, f);
    const ext = f.split('.').pop()!.toLowerCase();
    test.skipIf(!fs.existsSync(full))(f, async () => {
      const u8 = fs.readFileSync(full);
      const buf = u8.buffer.slice(u8.byteOffset, u8.byteOffset + u8.byteLength);
      // 読めない版 (DWG の R14・2000 など) は、出すエラーの文も記録する
      let result: any;
      try { result = summary(await READERS[ext].parse(buf, f)); } catch (e: any) { result = { error: String(e && e.message).slice(0, 60) }; }
      expect(result).toMatchSnapshot();
    }, 60000);
  }
});
// 【追加 0.448】外の見本のうち、いくつ見つかって試したかを試験の名前に出す (無いものは上で飛ばしている)。
// 環境変数 QD_REQUIRE_SAMPLES=1 のときは、無い見本があれば失敗にする。
{
  const missing = FILES.filter(f => !fs.existsSync(path.join(DIR, f)));
  test(`外の見本 (CAD): ${FILES.length} 件中 ${FILES.length - missing.length} 件を試した` + (missing.length ? ` (無い: ${missing.slice(0, 3).join('・')}${missing.length > 3 ? ' など' : ''})` : ''), () => {
    if (process.env.QD_REQUIRE_SAMPLES) expect(missing).toEqual([]);
  });
}
