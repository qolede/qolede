// 【追加 0.4164】ハッチングのグラデーション (dxf-oss-1212 の B3)
import { expect, test } from 'vitest';
import { CadHatch, DxfReader } from '../../src/cad-engine/index';
import { CadColor, hatchGradient } from '../../src/cad-engine/common/model';

const enc = (s: string) => new TextEncoder().encode(s).buffer as ArrayBuffer;
// netDxf の sample.dxf と同じ並び (460・461・452・462・453 の後に色、470 が名前)
const hatch = (ext: string, grad: string) => `0\nHATCH\n8\n0\n100\nAcDbHatch\n10\n0\n20\n0\n30\n0\n${ext}2\nSOLID\n70\n1\n71\n0\n91\n1\n92\n2\n72\n0\n73\n1\n93\n4\n10\n0\n20\n0\n10\n10\n20\n0\n10\n10\n20\n5\n10\n0\n20\n5\n97\n0\n75\n0\n76\n1\n98\n0\n${grad}`;
const G = '450\n1\n451\n0\n460\n0.5235987755982988\n461\n1.0\n452\n0\n462\n1.0\n453\n2\n463\n0.0\n63\n5\n421\n255\n463\n1.0\n63\n2\n421\n16776960\n470\nINVSPHERICAL\n';
async function parse(h: string) {
  const doc: any = await DxfReader.parse(enc(`0\nSECTION\n2\nENTITIES\n${h}0\nENDSEC\n0\nEOF\n`), 'a.dxf');
  return doc.entities().find((e: any) => e instanceof CadHatch) as CadHatch;
}
test('2 色・名前・向き・ずれを読む', async () => {
  const h = await parse(hatch('', G));
  expect(h.grad).toEqual({ name: 'INVSPHERICAL', ang: expect.closeTo(30, 9), shift: 1, c1: '#0000ff', c2: '#ffff00' });
  expect(h.opaque).toBe(true);
});
test('押し出しが負なら向きを返す', async () => {
  const h = await parse(hatch('210\n0\n220\n0\n230\n-1\n', G));
  expect(h.grad!.ang).toBeCloseTo(150, 9);
});
test('1 色は色合いで 2 色目を作る (0.5 = そのまま、1 = 白、0 = 黒)', () => {
  const red = new CadColor(CadColor.RGB, 200, 0, 0);
  expect(hatchGradient('linear', 0, 0, true, 1, [red])!.c2).toBe('#ffffff');
  expect(hatchGradient('linear', 0, 0, true, 0, [red])!.c2).toBe('#000000');
  expect(hatchGradient('linear', 0, 0, true, 0.75, [red])!.c2).toBe('#e48080');
  expect(hatchGradient('', 0, 0, false, 0.5, [])).toBeNull();
});
