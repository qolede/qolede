// 【追加 0.4141】辺の無い面 (球・トーラス) の立体に輪郭の線を描く
import fs from 'node:fs';
import { describe, test, expect } from 'vitest';
import { parseSat, acisWireframe } from '../../src/cad-engine/common/acis';
import { CadCircle, CadPolyline, DwgReader, EntityProperties } from '../../src/cad-engine/index';

const P = EntityProperties.of('0', '0', '#000000', 'CONTINUOUS', 0.25);
const sat = (surface: string) => `700 0 1 0
@7 unknown 7 ACIS 7.0 NT 24 Thu Jan 01 00:00:00 2026
1 9.9999999999999995e-07 1e-10
body $-1 $1 $-1 $-1 #
lump $-1 $-1 $2 $0 #
shell $-1 $-1 $-1 $3 $-1 $1 #
face $-1 $-1 $-1 $2 $-1 $4 forward single #
${surface}
End-of-ACIS-data
`;
const bbox = (ents: any[]) => {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const e of ents) { const b = e.bounds(); x0 = Math.min(x0, b.minX); y0 = Math.min(y0, b.minY); x1 = Math.max(x1, b.maxX); y1 = Math.max(y1, b.maxY); }
  return [x0, y0, x1, y1].map(v => Math.round(v * 100) / 100);
};

describe('0.4141 辺の無い立体', () => {
  test('球: 上から見た外形の円と緯線・経線', () => {
    const d = parseSat(sat('sphere-surface $-1 10 20 5 3 1 0 0 0 0 1 forward_v I I I I #'))!;
    const w = acisWireframe(d, P);
    expect(w.some(e => e instanceof CadCircle && Math.abs((e as any).r - 3) < 1e-9)).toBe(true);
    expect(w.filter(e => e instanceof CadPolyline).length).toBe(3);
    expect(bbox(w)).toEqual([7, 17, 13, 23]);
  });
  test('トーラス: 外と内の赤道・上と下・管の切り口 4 つ', () => {
    const d = parseSat(sat('torus-surface $-1 0 0 0 0 0 1 10 2 1 0 0 forward_v I I I I #'))!;
    const w = acisWireframe(d, P);
    expect(w.length).toBe(8);
    expect(bbox(w)).toEqual([-12, -12, 12, 12]);
  });
  test('辺のある面は今までどおり辺だけ (輪を持つ面には足さない)', () => {
    const d = parseSat(sat('sphere-surface $-1 0 0 0 1 1 0 0 0 0 1 forward_v I I I I #\nloop $-1 $-1 $-1 $3 #').replace('face $-1 $-1 $-1 $2 $-1 $4', 'face $-1 $-1 $5 $2 $-1 $4'))!;
    // 輪 ($5) を持つ面は辺で描く。この輪には辺が無いので何も出ない (輪郭を足さないことの確かめ)
    expect(acisWireframe(d, P).length).toBe(0);
  });
  // LibreDWG (GPL-3.0) の test/test-data/2007/ATMOS-DC22S.dwg: 0.4081 までは、トーラスだけの 3DSOLID 1 個が何も出なかった
  const F = (process.env.QD_LIBREDWG_TESTDATA || '') + '/2007/ATMOS-DC22S.dwg';
  test.skipIf(!process.env.QD_LIBREDWG_TESTDATA || !fs.existsSync(F))('ATMOS-DC22S.dwg: 立体 119 個がすべて描ける', async () => {
    const b = fs.readFileSync(F);
    const { BaseDwgParser } = await import('../../src/cad-engine/dwg/base');
    const P2: any = BaseDwgParser.prototype, orig = P2._modelerEntity;
    let fails = 0, all = 0;
    P2._modelerEntity = function (o: any) { const r = orig.call(this, o); all++; if (!r) fails++; return r; };
    try { await DwgReader.parse(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength), 'x'); } finally { P2._modelerEntity = orig; }
    expect(all).toBeGreaterThan(50);
    expect(fails).toBe(0);
  }, 120000);
});
