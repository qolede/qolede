// @vitest-environment happy-dom
// 【追加 0.4581】73 回目のコード全体レビュー (誤り・安定 1/2)。
//   R1 0.4541 のポリラインの間引きで、円弧 (ふくらみ) の後の頂点を円弧の前の点と比べていた (円弧の後の辺が落ちることがあった)
//   R2 DXF・DWG の画像の切り抜きの点が十数万あると、Math.min(...並び) の RangeError で画像の図形ごと落ちていた
import { describe, expect, test } from 'vitest';
import { DxfReader } from '../../src/cad-engine/index';
import { DwgHelpers } from '../../src/cad-engine/dwg/helpers';
import { CadColor, CadPolyline, EntityProperties } from '../../src/cad-engine/common/model';
import type { SxfRaster } from '../../src/cad-engine/common/model';
import { CadRenderer } from '../../src/app/formats/cad/cad-renderer';

const enc = (s: string) => { const u = new TextEncoder().encode(s); return u.buffer.slice(u.byteOffset, u.byteOffset + u.byteLength) as ArrayBuffer; };
function fakeCanvas(log: unknown[][]) {
  const ctx: any = new Proxy({}, {
    get: (t: any, k: string) => k in t ? t[k] : (k === 'measureText' ? () => ({ width: 10 }) : (k === 'canvas' ? fake : (...a: unknown[]) => { log.push([k, ...a]); return undefined; })),
    set: (t: any, k: string, v: any) => { t[k] = v; return true; },
  });
  const fake: any = { width: 800, height: 600, clientWidth: 800, clientHeight: 600, style: {}, getContext: () => ctx, getBoundingClientRect: () => ({ left: 0, top: 0, width: 800, height: 600 }), addEventListener() {}, removeEventListener() {} };
  return fake;
}
async function paths(ents: string[]) {
  const doc: any = await DxfReader.parse(enc(['0', 'SECTION', '2', 'ENTITIES', ...ents, '0', 'ENDSEC', '0', 'EOF', ''].join('\n')), 'a.dxf');
  const log: unknown[][] = [];
  const r: any = new CadRenderer(fakeCanvas(log), true);
  r.render(doc); log.length = 0; r.draw();
  return log;
}

describe('R1 円弧の後の頂点は円弧の終わりと比べる', () => {
  test('円弧で (0,0)→(100,0)、(0,0) のすぐそば、(0,100) の折れ線: 円弧の後の辺 (100,0)→(0,0.001) を落とさない', async () => {
    const log = await paths(['0', 'LWPOLYLINE', '8', '0', '90', '4', '70', '0',
      '10', '0', '20', '0', '42', '1', '10', '100', '20', '0', '10', '0', '20', '0.001', '10', '0', '20', '100']);
    const k = log.findIndex(l => l[0] === 'arc');
    const m = log.find(l => l[0] === 'moveTo') as number[];
    const after = log.slice(k + 1).filter(l => l[0] === 'lineTo') as number[][];
    expect(after.length).toBe(2);   // (0, 0.001) と (0, 100)。0.4541 は (0, 0.001) を円弧の前の (0, 0) と比べて送り、(0, 100) を引いたときに捨てた
    expect(Math.abs(after[0][1] - m[1])).toBeLessThan(0.5);   // 始めの点のすぐそば
  });
});

describe('R2 画像の切り抜きの点が多くても枠は残る', () => {
  test('点が 20 万の切り抜き (四角でない) は投げずに枠だけ', () => {
    const p = EntityProperties.of('1', '0', CadColor.byIndex(1), '', -1);
    const clip = Array.from({ length: 200000 }, (_, i) => [Math.cos(i) * 10, Math.sin(i) * 10]);
    const rasters: SxfRaster[] = [];
    const out = DwgHelpers.imageEntities([0, 0], [1, 0], [0, 1], [40, 20], 'a.jpg', clip, true, p, rasters);
    expect(out.some(e => e instanceof CadPolyline)).toBe(true);
    expect(rasters.length).toBe(0);
  });
  test('四角の切り抜き (2 点・4 点) は今までどおり画像を描く', () => {
    const p = EntityProperties.of('1', '0', CadColor.byIndex(1), '', -1);
    for (const clip of [[[-0.5, -0.5], [19.5, 9.5]], [[-0.5, -0.5], [19.5, -0.5], [19.5, 9.5], [-0.5, 9.5]]]) {
      const rasters: SxfRaster[] = [];
      DwgHelpers.imageEntities([0, 0], [1, 0], [0, 1], [40, 20], 'a.jpg', clip, true, p, rasters);
      expect(rasters.length).toBe(1);
    }
  });
});
