// 【追加 0.1180】DWG の切り抜いた画像 (IMAGE の表示の 4 と切り抜きの入) は、枠を切り抜きの輪にする (DXF は 0.971 から)。
// 本体の並びは WIPEOUT と同じ (ODA の仕様書 20.4.79、acad-ts の DwgObjectReader で確かめた)。
// 見本は LibreDWG の test-data の Leader.dwg・Leader.dxf (R14〜R2018、画像 5 枚のうち切り抜いたもの 3 枚)。QD_LIBREDWG_TESTDATA を渡したときだけ試す
// (見本はリポジトリに入れない)。DWG と DXF で画像の枠が同じ点になることを確かめる。
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, test } from 'vitest';
import { DwgReader, DxfReader } from '../../src/cad-engine/index';
import { CadPolyline, CadText } from '../../src/cad-engine/common/model';

const dir = process.env.QD_LIBREDWG_TESTDATA || '';
const has = !!dir && fs.existsSync(path.join(dir, '2000', 'Leader.dwg'));
const ab = (f: string) => { const b = fs.readFileSync(f); return b.buffer.slice(b.byteOffset, b.byteOffset + b.length); };
/** 画像の枠 (「[画像] 名前」の文字の直前の閉じた折れ線) の点。並びは位置で */
const frames = (doc: any) => {
  const es = doc.entities(), out: number[][][] = [];
  for (let i = 1; i < es.length; i++) if (es[i] instanceof CadText && String(es[i].txt || es[i].text?.() || '').startsWith('[画像]') && es[i - 1] instanceof CadPolyline)
    { const f = es[i - 1].vertices().map((v: any) => [+v.point.x.toFixed(4), +v.point.y.toFixed(4)]); if (f.length > 3 && f[0][0] === f[f.length - 1][0] && f[0][1] === f[f.length - 1][1]) f.pop(); out.push(f); }   // 閉じる点 (最初と同じ) は DXF だけが持つので除いて比べる
  return out.sort((a, b) => a[0][0] - b[0][0] || a[0][1] - b[0][1]);
};
describe.skipIf(!has)('LibreDWG の Leader の切り抜いた画像', () => {
  for (const ver of ['r14', '2000', '2004', '2007', '2010', '2013', '2018']) {
    test(ver + ': DWG の枠が DXF と同じ切り抜きの輪', async () => {
      const g: any = await DwgReader.parse(ab(path.join(dir, ver, 'Leader.dwg')), 'l.dwg');
      const x: any = await DxfReader.parse(ab(path.join(dir, ver, 'Leader.dxf')), 'l.dxf');
      const fg = frames(g), fx = frames(x);
      expect(fx.length).toBeGreaterThanOrEqual(3);
      expect(fx.some(f => f.length > 4)).toBe(true);   // 四角でない輪がある
      expect(fg).toEqual(fx);
    });
  }
});
