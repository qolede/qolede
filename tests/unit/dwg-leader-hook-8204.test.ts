// 【追加 0.8204】DWG の引出線の引っかけ線 (DWG は頂点に持たない。AutoCAD は描くときに足し、DXF には足した頂点を書く)
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, test } from 'vitest';
import { CadPolyline, DwgReader, DxfReader } from '../../src/cad-engine/index';

const OMD = process.env.QD_OMD_SAMPLES || '';
const omd = (f: string) => path.join(OMD, f);
const has = (...fs0: string[]) => !!OMD && fs0.every(f => fs.existsSync(omd(f)));
const load = async (f: string) => (/\.dwg$/.test(f) ? DwgReader : DxfReader).parse(fs.readFileSync(omd(f)).buffer.slice(0) as ArrayBuffer, f);
const lines = async (f: string) => {
  const d = await load(f), out: string[] = [];
  const all = [...d.entities(), ...(Object.values(d.blocks()) as any[]).flatMap(b => b.entities())];
  for (const e of all) if (e instanceof CadPolyline) out.push(e.verticesArr.map(v => v.point.x.toFixed(2) + ',' + v.point.y.toFixed(2)).join(' '));
  return out.sort();
};

describe('0.8204 AutoCAD の見本 (omd-test-drawings)', () => {
  for (const b of ['ldrhook-2018', 'ldrhook-2013', 'ldrdim-2018', 'ldrspl-2018']) {
    test.skipIf(!has(b + '.dwg', b + '.dxf'))(`${b}: 引出線の頂点 (引っかけ線を含む) が DXF と同じ`, async () => {
      expect(await lines(b + '.dwg')).toEqual(await lines(b + '.dxf'));
    });
  }
});
