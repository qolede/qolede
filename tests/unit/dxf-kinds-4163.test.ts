// 【追加 0.4163】描かなかった図形の知らせ・形 (SHAPE)・断面 (SECTION)・位置の印 (GEOPOSITIONMARKER) (dxf-oss-1212 の A・C)
import { expect, test } from 'vitest';
import { CadCircle, CadLine, CadMtext, CadPolyline, CadText, DxfReader, ParseWarn } from '../../src/cad-engine/index';

const enc = (s: string) => new TextEncoder().encode(s).buffer as ArrayBuffer;
const LINE = (y: number) => `0\nLINE\n8\n0\n10\n0\n20\n${y}\n11\n1\n21\n${y}\n`;
async function parse(ents: string) {
  ParseWarn.reset();
  const doc: any = await DxfReader.parse(enc(`0\nSECTION\n2\nENTITIES\n${ents}0\nENDSEC\n0\nEOF\n`), 'a.dxf');
  return { es: doc.entities() as any[], w: ParseWarn.snapshot() };
}
const SECTION = '0\nSECTION\n5\n2A\n8\n0\n100\nAcDbSection\n90\n1\n91\n0\n1\nS1\n10\n0\n20\n0\n30\n1\n40\n10\n41\n0\n70\n50\n62\n1\n92\n2\n11\n0\n21\n5\n31\n0\n11\n10\n21\n5\n31\n0\n93\n2\n12\n0\n22\n9\n32\n0\n12\n10\n22\n9\n32\n0\n';
test('断面の図形は節の始まりではない (後ろの図形も読む)・線で描く', async () => {
  const { es, w } = await parse(LINE(0) + SECTION + LINE(1));
  expect(w.truncated).toBe(false);
  expect(es.filter(e => e instanceof CadLine && e.start().y === 1).length).toBe(1);
  expect(es.filter(e => e instanceof CadPolyline).length).toBe(2);   // 断面の線と奥の線
  expect(es.filter(e => e instanceof CadLine).length).toBe(4);   // 図形の線 2 本 + 両端をつなぐ 2 本
});
test('形 (SHAPE) は四角の印 (0.4144) に名前を添え、数を知らせる', async () => {
  const { es, w } = await parse('0\nSHAPE\n8\n0\n100\nAcDbShape\n10\n1\n20\n2\n30\n0\n40\n2.5\n2\nBOX\n50\n30\n');
  const t = es.find(e => e instanceof CadText);
  expect(t.text()).toBe('BOX');
  expect(t.height()).toBe(1.25);
  expect(es.filter(e => e instanceof CadPolyline).length).toBe(1);
  expect(w.shapes).toBe(1);
  expect(w.kinds).toEqual({});
});
test('位置の印は半径の円と埋め込みの MTEXT', async () => {
  const { es } = await parse('0\nGEOPOSITIONMARKER\n8\n0\n100\nAcDbGeoPositionMarker\n90\n0\n10\n5\n20\n5\n30\n0\n40\n1.5\n1\nmemo\n40\n0.5\n290\n1\n280\n0\n290\n1\n101\nEmbedded Object\n70\n1\n10\n1\n20\n0\n30\n0\n11\n6\n21\n6\n31\n0\n40\n0\n41\n0\n46\n0\n71\n1\n72\n5\n1\n北の基準点\n73\n1\n44\n1\n');
  expect(es.find(e => e instanceof CadCircle)?.radius()).toBe(1.5);
  expect(es.some(e => e instanceof CadMtext || e instanceof CadText)).toBe(true);
});
test('描き方を知らない図形の種類と数を知らせる (照明は描かないのが正しいので数えない)', async () => {
  const { w } = await parse('0\nPOINTCLOUDEX\n8\n0\n0\nPOINTCLOUDEX\n8\n0\n0\nLIGHT\n8\n0\n100\nAcDbLight\n1\nL1\n0\nOLEFRAME\n8\n0\n');
  expect(w.kinds).toEqual({ POINTCLOUDEX: 2, OLEFRAME: 1 });
});
