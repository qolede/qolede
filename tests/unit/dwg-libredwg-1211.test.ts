import fs from 'node:fs';
import path from 'node:path';
// 【追加 0.1211】LibreDWG (GPLv3 以降) の dwg.spec と突き合わせて DWG に足した描き方の試験 (0.1211〜)。
// 見本の図面はリポジトリに入れない。QD_DWG_R12_SAMPLES = LibreDWG の test/test-data があるときだけ、DWG と同じ図面の DXF とを比べる
import { describe, expect, test } from 'vitest';
import { DwgReader, DxfReader } from '../../src/cad-engine/index';

const DIR = process.env.QD_DWG_R12_SAMPLES || '';
const rd = (f: string) => { const b = fs.readFileSync(f); return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength); };
const has = (stem: string) => !!DIR && fs.existsSync(path.join(DIR, stem + '.dwg')) && fs.existsSync(path.join(DIR, stem + '.dxf'));
const round = (v: unknown) => JSON.stringify(v, (_k, x) => (typeof x === 'number' ? Math.round(x * 1000) / 1000 : x));
/** 図形の種類ごとの、ハンドル (大文字) と形の値 */
const shapes = (doc: any, kinds: string[]) => doc.entities()
  .filter((e: any) => kinds.includes(e.constructor.name))
  .map((e: any) => round({ k: e.constructor.name, h: String(e.properties().handle).toUpperCase(), p1: e.p1, p2: e.p2, p3: e.p3, p4: e.p4, fit: e.fitPts }))
  .sort();

describe('0.1211 引出線 (LEADER) の矢印とスプライン', () => {
  for (const stem of ['r14/Leader', '2000/Leader', '2004/Leader', '2007/Leader', '2010/Leader', '2013/Leader', '2018/Leader', '2000/TS1']) {
    test.skipIf(!has(stem))(stem + ': 矢印 (SOLID) と曲線の引出線が DXF と同じ', async () => {
      const a = await DwgReader.parse(rd(path.join(DIR, stem + '.dwg')), stem);
      const b = await DxfReader.parse(rd(path.join(DIR, stem + '.dxf')), stem);
      const sa = shapes(a, ['CadSolid', 'CadSpline']), sb = shapes(b, ['CadSolid', 'CadSpline']);
      expect(sa.length).toBeGreaterThan(0);
      if (stem === 'r14/Leader') {   // R14 の DXF は代理図形の書き方が DWG と違う (DWG は本物の図形) ので、引出線の分だけ比べる
        const lead = (s: string[]) => s.filter(x => /"h":"72E"/.test(x));
        expect(lead(sa)).toEqual(lead(sb));
      } else expect(sa).toEqual(sb);
    }, 60000);
  }
});
