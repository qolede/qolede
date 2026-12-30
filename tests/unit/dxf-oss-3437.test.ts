// 【追加 0.3437】DXF の OSS との突き合わせ (dxf-oss-1212) の E10: MPOLYGON のずらし (11・21)
import { expect, test } from 'vitest';
import fs from 'node:fs';
import { CadHatch, CadPolyline, DxfReader } from '../../src/cad-engine/index';

const enc = (s: string) => new TextEncoder().encode(s).buffer as ArrayBuffer;
const mp = (off: string) => `0\nMPOLYGON\n8\n0\n100\nAcDbMPolygon\n70\n1\n10\n0\n20\n0\n30\n0\n210\n0\n220\n0\n230\n1\n2\nSOLID\n71\n1\n91\n1\n92\n2\n72\n0\n73\n1\n93\n4\n10\n0\n20\n0\n10\n10\n20\n0\n10\n10\n20\n10\n10\n0\n20\n10\n76\n1\n63\n1\n${off}99\n0\n`;
async function parts(off: string) {
  const doc: any = await DxfReader.parse(enc(`0\nSECTION\n2\nENTITIES\n${mp(off)}0\nENDSEC\n0\nEOF\n`), 'a.dxf');
  return doc.entities();
}
test('76 の後の 11・21 だけ境界と輪郭をずらす', async () => {
  const es = await parts('11\n5\n21\n-2\n');
  const h = es.find((e: any) => e instanceof CadHatch);
  expect(h.boundaries()[0][0]).toMatchObject({ x: 5, y: -2 });
  const pl = es.find((e: any) => e instanceof CadPolyline);
  expect(pl.vertices()[0].point).toMatchObject({ x: 5, y: -2 });
});
test('ずらしが無ければ今までどおり (境界の中の 10・20 は動かさない)', async () => {
  const es = await parts('');
  expect(es.find((e: any) => e instanceof CadHatch).boundaries()[0][0]).toMatchObject({ x: 0, y: 0 });
});
test('DWG の MPOLYGON もずらしを読む', () => {
  // 【変更 0.10723】読みは rust/kernels の dwg_ent.rs (mpolygon)、ずらすのは dwg-hatch.ts の buildDwgMPolygon
  expect(fs.readFileSync('rust/kernels/src/cad/dwg/ent.rs', 'utf8')).toContain('let off = r.rd2()?;');
  expect(fs.readFileSync('src/cad-engine/dwg/hatch.ts', 'utf8')).toContain('const ox = R[12], oy = R[13];');
});
