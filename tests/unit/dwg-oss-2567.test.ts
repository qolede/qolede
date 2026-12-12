// 【追加 0.2567】縦横の尺度が違う挿入の中の文字: 幅係数と向きも置き方で写す
import fs from 'node:fs';
import path from 'node:path';
import { describe, test, expect } from 'vitest';
import { CadBlock, CadInsert, CadMtext, CadText, DocumentPostProcessor, DxfReader, EntityProperties, Point2D } from '../../src/cad-engine/index';

const P = EntityProperties.of('0', '0', '#000000', 'CONTINUOUS', 0.25);
const r6 = (v: number) => Math.round(v * 1e6) / 1e6;
const put = (ent: any, sx: number, sy: number, rot: number) => {
  const blocks: any = { B: new CadBlock('B', new Point2D(0, 0), [ent]) };
  return DocumentPostProcessor.transformInsertEntities(new CadInsert('B', new Point2D(0, 0), sx, sy, rot, P), blocks.B, blocks, 0)[0] as any;
};
const text = (rot: number) => new CadText(new Point2D(0, 0), 1, 'AB', rot, 1, 'STANDARD', 0, 0, null, false, P);

describe('0.2567 縦横の尺度が違う挿入の文字', () => {
  test('X 2・Y 1 の挿入: 横の文字は高さ 1・幅係数 2、縦 (90°) の文字は高さ 2・幅係数 0.5', () => {
    const a = put(text(0), 2, 1, 0);
    expect([r6(a.h), r6(a.wf), r6(a.rot)]).toEqual([1, 2, 0]);
    const b = put(text(90), 2, 1, 0);
    expect([r6(b.h), r6(b.wf), r6(b.rot)]).toEqual([2, 0.5, 90]);
  });
  test('X 2・Y 1 で 30° 回した文字は、写した基線の向きになる', () => {
    const a = put(text(30), 2, 1, 0);
    expect(r6(a.rot)).toBe(r6(Math.atan2(Math.sin(Math.PI / 6), 2 * Math.cos(Math.PI / 6)) * 180 / Math.PI));
  });
  test('縦横が同じ尺度は今までどおり (回転を足し、高さに尺度を掛ける)', () => {
    const a = put(text(10), 3, 3, 20);
    expect([r6(a.h), r6(a.wf), r6(a.rot)]).toEqual([3, 1, 30]);
  });
  test('MTEXT: 縦の文字の高さと枠の幅も基線の方向で写す', () => {
    const m = put(new CadMtext(new Point2D(0, 0), 1, 'AB', 90, 10, 1, 'STANDARD', P), 2, 1, 0);
    expect([r6(m.h), r6(m.refW), r6(m.rot)]).toEqual([2, 10, 90]);
  });
  // GDAL (MIT) の autotest/ogr/data/dxf/attrib-nested.dxf: GDAL の試験の期待値は幅 100%
  const F = path.join(process.env.QD_DXF_OSS_SAMPLES || '', 'gdal-attrib-nested.dxf');
  test.skipIf(!process.env.QD_DXF_OSS_SAMPLES || !fs.existsSync(F))('attrib-nested.dxf: 属性の文字は幅係数 1', async () => {
    const b = fs.readFileSync(F);
    const d: any = await DxfReader.parse(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength), 'x');
    const ins = d.entities().find((e: any) => e instanceof CadInsert);
    const t: any = DocumentPostProcessor.transformInsertEntities(ins, d.blocks()[ins.blockName()], d.blocks(), 0).find((e: any) => e instanceof CadText);
    expect([t.txt, r6(t.wf)]).toEqual(['Gamma Goochee', 1]);
  }, 60000);
});
