// 【追加 0.2565】用紙空間の無い図面で、名前で図枠と分からないブロック (入れ子でだけ使う部品・使っていない定義) を用紙にしない
import fs from 'node:fs';
import path from 'node:path';
import { describe, test, expect } from 'vitest';
import { CadBlock, CadInsert, CadLine, DocumentPostProcessor, DxfReader, EntityProperties, Point2D } from '../../src/cad-engine/index';

const P = EntityProperties.of('0', '0', '#000000', 'CONTINUOUS', 0.25);
const box = () => [new CadLine(new Point2D(0, 0), new Point2D(10, 0), P), new CadLine(new Point2D(10, 0), new Point2D(10, 5), P)];
const ins = (n: string) => new CadInsert(n, new Point2D(0, 0), 1, 1, 0, P);

describe('0.2565 図枠の見つけ方', () => {
  test('名前の分からない使っていないブロックは用紙にしない', () => {
    const blocks = { PART: new CadBlock('PART', new Point2D(0, 0), box()), UNUSED: new CadBlock('UNUSED', new Point2D(0, 0), [...box(), ...box()]) };
    expect(DocumentPostProcessor.detectPaperLayout(blocks, new Set(), new Set())).toBeNull();
  });
  test('入れ子でだけ使う A3 は図枠にしない、使っていない ZUWAKU・図枠 は図枠にする', () => {
    const nested = { OUTER: new CadBlock('OUTER', new Point2D(0, 0), [ins('A3')]), A3: new CadBlock('A3', new Point2D(0, 0), box()) };
    expect(DocumentPostProcessor.detectPaperLayout(nested, new Set(['OUTER']), new Set())).toBeNull();
    for (const n of ['ZUWAKU', '図枠1', 'A3WAKU', 'TITLE_BLOCK']) {
      const lay = DocumentPostProcessor.detectPaperLayout({ [n]: new CadBlock(n, new Point2D(0, 0), box()) }, new Set(), new Set());
      expect([n, !!lay]).toEqual([n, true]);
    }
  });
  // ezdxf (MIT) の examples_dxf と GDAL (MIT) の autotest/ogr/data/dxf。0.2564 まではどれも使っていないブロックを用紙にしていた
  const DIR = process.env.QD_DXF_OSS_SAMPLES || '';
  const files = ['ezdxf/examples_dxf/colors.dxf', 'ezdxf/examples_dxf/dimension_in_nested_blocks.dxf', 'ezdxf/examples_dxf/insert_bricscad_level_1.dxf', 'gdal-frozen-off.dxf', 'gdal-block-insert-order.dxf'];
  for (const f of files) {
    test.skipIf(!DIR || !fs.existsSync(path.join(DIR, f)))(f + ': 用紙を作らない', async () => {
      const b = fs.readFileSync(path.join(DIR, f));
      const d: any = await DxfReader.parse(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength), f);
      expect(d.paperLayouts().length).toBe(0);
      expect(d.entities().length).toBeGreaterThan(0);
    }, 60000);
  }
});
