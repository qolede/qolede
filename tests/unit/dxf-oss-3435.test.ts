// 【追加 0.3435】DXF の OSS との突き合わせ (dxf-oss-1212) の I7: 塗りつぶしのハッチングを図面どおり不透明に、境界は引かない
import { describe, expect, test } from 'vitest';
import fs from 'node:fs';
import { CadHatch, CadMtext, DxfReader } from '../../src/cad-engine/index';

const enc = (s: string) => new TextEncoder().encode(s).buffer as ArrayBuffer;
const hatch = (solid: 0 | 1) => `0\nHATCH\n8\n0\n2\n${solid ? 'SOLID' : 'ANSI31'}\n70\n${solid}\n71\n0\n91\n1\n92\n2\n72\n0\n73\n1\n93\n4\n10\n0\n20\n0\n10\n10\n20\n0\n10\n10\n20\n10\n10\n0\n20\n10\n97\n0\n75\n0\n76\n1\n` + (solid ? '' : '52\n0\n41\n1\n77\n0\n78\n1\n53\n45\n43\n0\n44\n0\n45\n-1\n46\n1\n79\n0\n') + '98\n0\n';
async function ents(body: string) {
  const doc: any = await DxfReader.parse(enc(`0\nSECTION\n2\nENTITIES\n${body}0\nENDSEC\n0\nEOF\n`), 'a.dxf');
  return doc.entities();
}
describe('I7 塗りつぶしのハッチング', () => {
  test('SOLID は不透明 (opaque)、模様は今までどおり', async () => {
    const [s] = (await ents(hatch(1))).filter((e: any) => e instanceof CadHatch);
    const [p] = (await ents(hatch(0))).filter((e: any) => e instanceof CadHatch);
    expect(s.opaque).toBe(true);
    expect(p.opaque).toBeFalsy();
  });
  test('MTEXT の背景の塗りも不透明', async () => {
    const es = await ents('0\nMTEXT\n8\n0\n10\n0\n20\n0\n40\n1\n41\n10\n71\n1\n1\nabc\n90\n1\n63\n1\n45\n1.5\n');
    const h = es.find((e: any) => e instanceof CadHatch);
    expect(h?.opaque).toBe(true);
    expect(es.some((e: any) => e instanceof CadMtext)).toBe(true);
  });
  test('DWG の塗りつぶしも不透明', () => {
    expect(fs.readFileSync('src/cad-engine/dwg-hatch.ts', 'utf8')).toContain('if (isSolid) hatch.opaque = true;');
  });
});
test('文字の枠の境界 (92 の 8) は塗らない番号として持つ', async () => {
  const loop = (f: number, a: number, b: number) => `92\n${f}\n72\n0\n73\n1\n93\n4\n10\n${a}\n20\n${a}\n10\n${b}\n20\n${a}\n10\n${b}\n20\n${b}\n10\n${a}\n20\n${b}\n97\n0\n`;
  const src = `0\nHATCH\n8\n0\n2\nSOLID\n70\n1\n71\n0\n91\n3\n${loop(7, 0, 10)}${loop(22, 2, 8)}${loop(10, 4, 6)}75\n0\n76\n1\n98\n0\n`;
  const [h] = (await ents(src)).filter((e: any) => e instanceof CadHatch);
  expect(h.textBoxes).toEqual([2]);
});
