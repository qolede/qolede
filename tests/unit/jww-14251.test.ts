// 【追加 0.14251】Worker から届いた JWW の図面でも、塗りの点マークがソリッドの上に出る (印が落ちない)。code 7 の丸は濃く塗る
import { expect, test } from 'vitest';
import { rehydrateCadDocument } from '../../src/app/formats/cad/cad-worker-pool';
import { CadRenderer } from '../../src/app/formats/cad/cad-renderer';
import { JwwReader } from '../../src/cad-engine/jww/reader';
import { CadHatch } from '../../src/cad-engine/common/model';
import { base, buf, d, dw, fullHeader, newClass, w } from './jww-make';

test('塗りの点マークは、後ろに書いたソリッドより上。code 7 は濃い塗り', async () => {
  const ten = (c: number) => [...base({ style: 100 }), ...d(0), ...d(0), ...dw(0), ...dw(c), ...d(0), ...d(1)];
  const solid = [...base({ color: 2 }), ...[-10, -10, 10, -10, 10, 10, -10, 10].flatMap(v => d(v))];
  const h = fullHeader({ drawFirst: 1 });
  const parsed: any = await JwwReader.parse(buf([...h, ...w(3), ...newClass('CDataTen'), ...ten(6), ...w(0x8001), ...ten(7), ...newClass('CDataSolid'), ...solid, ...w(0), ...dw(0)]));
  const doc: any = rehydrateCadDocument(structuredClone(parsed));
  const list = doc.paperLayouts()[0].entities();
  const seq = CadRenderer.jwwSequence({ '': list }, doc._jww.order);
  expect(seq.map((e: any) => !!e.properties().jwwMark)).toEqual([false, true, true]);
  expect((seq[2] as CadHatch).opaque).toBe(true);
});
