// 【追加 0.1182】透明度: DXF の図形の 440・画層の拡張データ (AcCmTransparency の 1071)、DWG (R2004 以降) の図形の色の透明度 (0x2000 の BL)。
// 値は上の 8 ビットが種類 (0 = ByLayer、1 = ByBlock、2 = 下の 8 ビットが不透明度)。acad-ts の Transparency と同じ。
// DWG の見本は QD_TR_SAMPLES (acad-ts 3.10 の DwgWriter で作った tr_AC10xx.dwg。リポジトリには入れない) を渡したときだけ試す。
// 見本の中身: 画層 HALF の線 (y = 0) と、画層 0 の透明度 30% の線 (y = 5)
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, test } from 'vitest';
import { DwgReader, DxfReader } from '../../src/cad-engine/index';
import { CadBlock, CadColor, CadInsert, CadLine, EntityProperties, Point2D } from '../../src/cad-engine/common/model';
import { DocumentPostProcessor } from '../../src/cad-engine/common/post-process';
import { CadRenderer } from '../../src/app/formats/cad/cad-renderer';

const enc = (lines: (string | number)[]) => new TextEncoder().encode(lines.join('\n') + '\n').buffer;
describe('値の読み方', () => {
  test('alphaOf: 2 は不透明度、1 は ByBlock (-1)、0・無しは ByLayer (undefined)', () => {
    expect(EntityProperties.alphaOf(0x020000B3)).toBeCloseTo(179 / 255);
    expect(EntityProperties.alphaOf(0x02000000)).toBe(0);
    expect(EntityProperties.alphaOf(0x01000000)).toBe(-1);
    expect(EntityProperties.alphaOf(0)).toBeUndefined();
    expect(EntityProperties.alphaOf(null)).toBeUndefined();
  });
  test('withAlpha: #rrggbb・#rgb に不透明度を付ける。1 はそのまま', () => {
    expect(CadRenderer.withAlpha('#ff8000', 0.5)).toBe('rgba(255,128,0,0.5)');
    expect(CadRenderer.withAlpha('#f80', 0.25)).toBe('rgba(255,136,0,0.25)');
    expect(CadRenderer.withAlpha('#ff8000', 1)).toBe('#ff8000');
    expect(CadRenderer.withAlpha('red', 0.5)).toBe('red');
  });
});
describe('DXF', () => {
  const doc = () => DxfReader.parse(enc([
    0, 'SECTION', 2, 'TABLES', 0, 'TABLE', 2, 'LAYER', 70, 2,
    0, 'LAYER', 2, 'HALF', 70, 0, 62, 1, 6, 'CONTINUOUS', 1001, 'AcCmTransparency', 1071, 0x0200007F,
    0, 'LAYER', 2, 'SOLID', 70, 0, 62, 2, 6, 'CONTINUOUS',
    0, 'ENDTAB', 0, 'ENDSEC',
    0, 'SECTION', 2, 'ENTITIES',
    0, 'LINE', 5, 'A1', 8, 'HALF', 10, 0, 20, 0, 11, 10, 21, 0,
    0, 'LINE', 5, 'A2', 8, 'SOLID', 440, 0x020000B3, 10, 0, 20, 5, 11, 10, 21, 5,
    0, 'ENDSEC', 0, 'EOF']), 't.dxf');
  test('図形の 440 と画層の AcCmTransparency', async () => {
    const d: any = await doc();
    const ls = d.entities().filter((e: any) => e instanceof CadLine);
    expect(ls[0].properties().alpha).toBeUndefined();
    expect(d.layer('HALF').alpha).toBeCloseTo(127 / 255);
    expect(ls[1].properties().alpha).toBeCloseTo(179 / 255);
    expect(d.layer('SOLID').alpha).toBeUndefined();
  });
});
describe('ByBlock はブロックを挿入した図形の値', () => {
  test('ブロックの中の ByBlock の線は挿入の透明度を受け、自分の値を持つ線はそのまま', () => {
    const P = (h: string, a?: number) => { const p = EntityProperties.of(h, '0', CadColor.byIndex(1), '', -1); if (a !== undefined) p.alpha = a; return p; };
    const blk = new CadBlock('B', new Point2D(0, 0), [new CadLine(new Point2D(0, 0), new Point2D(1, 0), P('B1', -1)), new CadLine(new Point2D(0, 1), new Point2D(1, 1), P('B2', 0.5)), new CadLine(new Point2D(0, 2), new Point2D(1, 2), P('B3'))]);
    const ins = new CadInsert('B', new Point2D(0, 0), 1, 1, 0, P('I1', 0.25));
    const out = DocumentPostProcessor.transformInsertEntities(ins, blk, { B: blk } as any, 0).map(e => e.properties().alpha);
    expect(out).toEqual([0.25, 0.5, undefined]);
  });
});

const dir = process.env.QD_TR_SAMPLES || '';
const has = !!dir && fs.existsSync(dir);
describe.skipIf(!has)('acad-ts で作った DWG の見本', () => {
  for (const ver of ['AC1018', 'AC1021', 'AC1024', 'AC1027', 'AC1032']) {
    test(ver + ': 図形の透明度 30% (不透明度 179/255)', async () => {
      const b = fs.readFileSync(path.join(dir, `tr_${ver}.dwg`));
      const d: any = await DwgReader.parse(b.buffer.slice(b.byteOffset, b.byteOffset + b.length), 't.dwg');
      const ls = d.entities().filter((e: any) => e instanceof CadLine).sort((a: any, c: any) => a.start().y - c.start().y);
      expect(ls.length).toBe(2);
      expect(ls[0].properties().alpha).toBeUndefined();
      expect(ls[1].properties().alpha).toBeCloseTo(179 / 255);
    });
  }
});
