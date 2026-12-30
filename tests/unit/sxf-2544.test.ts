// 0.2544 SXF の白抜きの矢印・四角・丸 (blanked) は中を背景の色で塗って下の線を隠す (CadWipeout)。背景色の属性 ($$ATRU$$…$$背景色$$) を図面確認に知らせる
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, test } from 'vitest';
import { CadPolyline, CadWipeout, P21Reader, SfcReader, SxfCheck, EntityProperties } from '../../src/cad-engine/index';
import { SxfAnnot } from './ref/sxf-10971/sxf-annot';   // 【変更 0.10973】矢印の形は部品 (sxf_feat.rs)。前の TS の確かめ

const P = EntityProperties.of('0', '#000000', 'CONTINUOUS', 0.25);
describe('白抜きの記号', () => {
  test('1 blanked arrow・2 blanked box・3 blanked dot は枠つきの背景塗り', () => {
    for (const code of [1, 2, 3]) {
      const es = SxfAnnot.arrow(code, 10, 10, 1, 0, 1, P);
      expect(es.length).toBe(1);
      expect(es[0]).toBeInstanceOf(CadWipeout);
      expect((es[0] as CadWipeout).frame).toBe(true);
      expect(es[0].properties().fixAt).toBeTruthy();
    }
    const tri = SxfAnnot.arrow(1, 10, 10, 1, 0, 1, P)[0] as CadWipeout;
    expect(tri.boundary.map(p => [Math.round(p.x * 100) / 100, Math.round(p.y * 100) / 100])).toEqual([[10, 10], [2.5, 11.25], [2.5, 8.75]]);
  });
  test('4 dimension origin と 11 unfilled arrow は枠だけ (下を隠さない)', () => {
    expect(SxfAnnot.arrow(4, 10, 10, 1, 0, 1, P)[0]).toBeInstanceOf(CadPolyline);
    expect(SxfAnnot.arrow(11, 10, 10, 1, 0, 1, P)[0]).toBeInstanceOf(CadPolyline);
  });
});
describe('背景色の属性', () => {
  test('SFC の名前 (日本語のまま) と P21 の名前 (\\X2\\…\\X0\\)', () => {
    expect(SxfCheck.backgroundNote("sfig_org_feature(\\'$$ATRU$$1$$背景色$$色$$0_0_0\\','3')")!.text).toContain('黒 (0, 0, 0)');
    expect(SxfCheck.backgroundNote("DRAUGHTING_SUBFIGURE_REPRESENTATION('$$SXF_G_$$ATRU$$2$$\\X2\\80CC666F8272\\X0\\$$\\X2\\8272\\X0\\$$255_255_255',(#1),#2)")!.text).toContain('白 (255, 255, 255)');
    expect(SxfCheck.backgroundNote("$$ATRU$$1$$名前$$色$$0_0_0")).toBeNull();
  });
  const DIR = process.env.QD_SXF_SAMPLES || '';
  const rd = (p: string) => { const u = fs.readFileSync(p); return u.buffer.slice(u.byteOffset, u.byteOffset + u.byteLength) as ArrayBuffer; };
  test.skipIf(!(DIR && fs.existsSync(path.join(DIR, 'D1GA003ZP21'))))('見本の SFC と P21 で図面確認の欄に出る', async () => {
    const s = await SfcReader.parse(rd(path.join(DIR, 'D1GA003ZSFC', 'D1GA003Z.SFC')), 'a.SFC');
    const p = await P21Reader.parse(rd(path.join(DIR, 'D1GA003ZP21', 'D1GA003Z.P21')), 'a.P21');
    for (const d of [s, p]) expect(d._sxfCheck.some((n: any) => n.item === '背景色' && /黒/.test(n.text))).toBe(true);
  }, 60000);
});
