// 【追加 0.8203】ハッチングの文字の枠の境界 (path の 8) を方式どおりに扱う (AutoCAD の印刷: omd-test-drawings の textbox-cells)
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, test } from 'vitest';
import { CadHatch, DwgReader, DxfReader } from '../../src/cad-engine/index';

const ascii = (s: string) => new TextEncoder().encode(s).buffer as ArrayBuffer;
const OMD = process.env.QD_OMD_SAMPLES || '';
const omd = (f: string) => path.join(OMD, f);
const has = (...fs0: string[]) => !!OMD && fs0.every(f => fs.existsSync(omd(f)));
const load = async (f: string) => (/\.dwg$/.test(f) ? DwgReader : DxfReader).parse(fs.readFileSync(omd(f)).buffer.slice(0) as ArrayBuffer, f);

// 四角の折れ線の境界 (92 = 2 | 文字の枠なら 8)
const loop = (flag: number, x0: number, y0: number, x1: number, y1: number) => ['92', String(flag), '72', '0', '73', '1', '93', '4',
  '10', String(x0), '20', String(y0), '10', String(x1), '20', String(y0), '10', String(x1), '20', String(y1), '10', String(x0), '20', String(y1), '97', '0'];
const hatch = (style: number, loops: string[][]) => ascii(['0', 'SECTION', '2', 'ENTITIES', '0', 'HATCH', '8', '0', '10', '0', '20', '0', '30', '0',
  '2', 'SOLID', '70', '1', '71', '0', '91', String(loops.length), ...loops.flat(), '75', String(style), '76', '1', '98', '0', '0', 'ENDSEC', '0', 'EOF', ''].join('\n'));
const hatches = async (b: ArrayBuffer) => (await DxfReader.parse(b, 'a.dxf')).entities().filter(e => e instanceof CadHatch) as CadHatch[];

describe('0.8203 DXF のハッチングの文字の枠', () => {
  const outer = loop(3, 0, 0, 100, 100), box = loop(10, 40, 40, 60, 60);
  test('通常 (0) は今までどおり枠を抜く', async () => {
    const h = await hatches(hatch(0, [outer, box]));
    expect(h[0].boundariesArr.length).toBe(2);
    expect(h[0].textBoxes).toEqual([1]);
  });
  test('外側だけ (1)・無視 (2) は枠を捨てて塗り通す (0.8202 までは抜いた)', async () => {
    for (const st of [1, 2]) {
      const h = await hatches(hatch(st, [outer, box]));
      expect(h[0].boundariesArr.length).toBe(1);
      expect(h[0].textBoxes).toBeUndefined();
    }
  });
  test('枠だけのものは、通常なら塗り、外側だけ・無視なら描かない', async () => {
    expect((await hatches(hatch(0, [box]))).length).toBe(1);
    expect((await hatches(hatch(1, [box]))).length).toBe(0);
    expect((await hatches(hatch(2, [box]))).length).toBe(0);
  });
});

describe('0.8203 AutoCAD の見本 (omd-test-drawings の textbox-cells)', () => {
  test.skipIf(!has('textbox-cells-2018.dwg', 'textbox-cells-2018.dxf'))('DWG も DXF と同じ境界の数・文字の枠になる (0.8202 までは DWG は印を読まなかった)', async () => {
    const sig = async (f: string) => (await load(f)).entities().filter(e => e instanceof CadHatch).map(e => { const h = e as CadHatch; return h.boundariesArr.length + '/' + JSON.stringify(h.textBoxes || []) + '/' + (h.style || 0); });
    const x = await sig('textbox-cells-2018.dxf');
    expect(x.length).toBe(8);   // 12 のうち、枠だけで外側だけ・無視の 4 つは描かない
    expect(await sig('textbox-cells-2018.dwg')).toEqual(x);
  });
});
