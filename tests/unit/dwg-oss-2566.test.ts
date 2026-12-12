// 【追加 0.2566】ブロックの中の寸法を、ブロックを挿入した位置に描く (寸法の図形の入った *D を置き方どおりに展開する)
import fs from 'node:fs';
import path from 'node:path';
import { describe, test, expect } from 'vitest';
import { CadBlock, CadDimension, CadInsert, CadLine, DocumentPostProcessor, DxfReader, EntityProperties, Point2D } from '../../src/cad-engine/index';

const P = EntityProperties.of('0', '0', '#000000', 'CONTINUOUS', 0.25);
const L = (x1: number, y1: number, x2: number, y2: number) => new CadLine(new Point2D(x1, y1), new Point2D(x2, y2), P);
const dim = () => new CadDimension('*D1', new Point2D(10, 4), new Point2D(5, 4), new Point2D(0, 0), new Point2D(10, 0), 0, '10', 10, 0, P, 2.5, NaN);

describe('0.2566 ブロックの中の寸法', () => {
  test('回して挿入したブロックの中の寸法は、*D の中身を同じ置き方で展開する', () => {
    const blocks: any = { '*D1': new CadBlock('*D1', new Point2D(0, 0), [L(0, 4, 10, 4)]), B: new CadBlock('B', new Point2D(0, 0), [dim()]) };
    const out = DocumentPostProcessor.transformInsertEntities(new CadInsert('B', new Point2D(100, 0), 1, 1, 90, P), blocks.B, blocks, 0);
    expect(out.length).toBe(1);
    const l = out[0] as CadLine;
    expect(l).toBeInstanceOf(CadLine);
    expect([l.start().x, l.start().y, l.end().x, l.end().y].map(v => Math.round(v * 1e6) / 1e6)).toEqual([96, 0, 96, 10]);
  });
  test('*D の無い寸法・*D の中の寸法は今までどおり寸法のまま', () => {
    const blocks: any = { B: new CadBlock('B', new Point2D(0, 0), [dim()]) };
    const out = DocumentPostProcessor.transformInsertEntities(new CadInsert('B', new Point2D(100, 0), 1, 1, 0, P), blocks.B, blocks, 0);
    expect(out[0]).toBeInstanceOf(CadDimension);
    const blocks2: any = { '*D2': new CadBlock('*D2', new Point2D(0, 0), [dim()]), '*D1': new CadBlock('*D1', new Point2D(0, 0), [L(0, 0, 1, 1)]) };
    const out2 = DocumentPostProcessor.transformInsertEntities(new CadInsert('*D2', new Point2D(0, 0), 1, 1, 0, P), blocks2['*D2'], blocks2, 0);
    expect(out2[0]).toBeInstanceOf(CadDimension);
  });
  // ezdxf (MIT) の examples_dxf/dimension_in_block.dxf: ブロック BLK_WITH_DIM を (20,0) と (20,20)・30° に挿入
  const F = path.join(process.env.QD_DXF_OSS_SAMPLES || '', 'ezdxf/examples_dxf/dimension_in_block.dxf');
  test.skipIf(!process.env.QD_DXF_OSS_SAMPLES || !fs.existsSync(F))('dimension_in_block.dxf: 寸法が 2 か所の挿入の位置に出て、原点には出ない', async () => {
    const b = fs.readFileSync(F);
    const d: any = await DxfReader.parse(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength), 'x');
    expect(d.entities().length).toBe(4);   // 0.2565 までは使っていないとみなした *D3 の中身 9 個を原点にも出した
    const texts = d.entities().filter((e: any) => e instanceof CadInsert)
      .flatMap((i: any) => DocumentPostProcessor.transformInsertEntities(i, d.blocks()[i.blockName()], d.blocks(), 0))
      .filter((e: any) => e.constructor.name === 'CadMtext').map((e: any) => { const r = e.bounds(); return [Math.round(r.minX), Math.round(r.minY)]; });
    expect(texts).toEqual([[25, 3], [21, 25]]);
  }, 60000);
});
