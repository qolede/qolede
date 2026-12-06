// @vitest-environment happy-dom
// 【追加 0.1170】図枠を見つける (formats/cad/cad-frames。ezpzfile-cad の findFrames を書き直したもの)
import { describe, expect, test } from 'vitest';
import { DxfReader } from '../../src/cad-engine/index';
import { CadRenderer } from '../../src/app/formats/cad/cad-renderer';
import { findFrames } from '../../src/app/formats/cad/cad-frames';
import { CadPrint } from '../../src/app/shell/print';

const ascii = (s: string) => { const u = new TextEncoder().encode(s); return u.buffer.slice(u.byteOffset, u.byteOffset + u.byteLength) as ArrayBuffer; };
const sec = (name: string, body: string[]) => ['0', 'SECTION', '2', name, ...body, '0', 'ENDSEC'];
const line = (x0: number, y0: number, x1: number, y1: number) => ['0', 'LINE', '8', '0', '10', String(x0), '20', String(y0), '11', String(x1), '21', String(y1)];
const rect = (x: number, y: number, w: number, h: number) => ['0', 'LWPOLYLINE', '8', 'WAKU', '90', '4', '70', '1', '10', String(x), '20', String(y), '10', String(x + w), '20', String(y), '10', String(x + w), '20', String(y + h), '10', String(x), '20', String(y + h)];
function fill(x: number, y: number, w: number, h: number) {
  const out: string[] = [];
  for (let i = 0; i < 15; i++) out.push(...line(x + 20 + i * 20, y + 30, x + 30 + i * 20, y + h - 40));
  out.push(...rect(x + w - 150, y + 10, 140, 40));   // 表題欄 (中の四角は図枠にしない)
  return out;
}
const fake = () => {
  const ctx: any = new Proxy({}, { get: (t: any, k: string) => k in t ? t[k] : (k === 'measureText' ? () => ({ width: 10 }) : () => undefined), set: (t: any, k: string, v: any) => { t[k] = v; return true; } });
  return { width: 800, height: 600, clientWidth: 800, clientHeight: 600, style: {}, getContext: () => ctx, getBoundingClientRect: () => ({ left: 0, top: 0, width: 800, height: 600 }), addEventListener() {}, removeEventListener() {} } as any;
};

describe('図枠 (0.1170)', () => {
  test('A3 の図枠が 2 段 3 列に並んだ図面 (閉じた折線と、別々の 4 本の線) を、上の段の左から見つける', async () => {
    const ents: string[] = [];
    for (let row = 0; row < 2; row++) for (let col = 0; col < 3; col++) {
      const x = col * 500, y = row * 400;
      if (row === 0 && col === 1) ents.push(...line(x, y, x + 420, y), ...line(x, y + 297, x + 420, y + 297), ...line(x, y, x, y + 297), ...line(x + 420, y, x + 420, y + 297));
      else ents.push(...rect(x, y, 420, 297));
      ents.push(...fill(x, y, 420, 297));
    }
    const doc = await DxfReader.parse(ascii([...sec('ENTITIES', ents), '0', 'EOF', ''].join('\n')), 'a.dxf');
    const r: any = new CadRenderer(fake(), true);
    r.render(doc);
    const fs = r.frames();
    expect(fs.length).toBe(6);
    expect(fs.map((f: number[]) => [Math.round(f[0]), Math.round(f[1])])).toEqual([[0, 400], [500, 400], [1000, 400], [0, 0], [500, 0], [1000, 0]]);
    // 寄せる: 図枠が画面に収まる
    r.fitRect(fs[4]);
    const a = r.toScreen(fs[4][0], fs[4][1]), b = r.toScreen(fs[4][2], fs[4][3]);
    expect(Math.min(a[0], b[0])).toBeGreaterThanOrEqual(0);
    expect(Math.max(a[0], b[0])).toBeLessThanOrEqual(800);
    expect(Math.abs(b[0] - a[0]) > 700 || Math.abs(a[1] - b[1]) > 500).toBe(true);
    // 印刷の範囲: 図枠の 1 枚
    r._printFrame = fs[0];
    expect(CadPrint.region(r, 'frame')).toEqual({ minX: fs[0][0], minY: fs[0][1], maxX: fs[0][2], maxY: fs[0][3] });
  });
  test('図枠が 1 つだけ・図形の多くが枠の外にあるときは見つけない', async () => {
    const one = await DxfReader.parse(ascii([...sec('ENTITIES', [...rect(0, 0, 420, 297), ...fill(0, 0, 420, 297)]), '0', 'EOF', ''].join('\n')), 'a.dxf');
    const r: any = new CadRenderer(fake(), true);
    r.render(one);
    expect(r.frames()).toEqual([]);
    const ents = [...rect(0, 0, 420, 297), ...fill(0, 0, 420, 297), ...rect(500, 0, 420, 297), ...fill(500, 0, 420, 297)];
    for (let i = 0; i < 200; i++) ents.push(...line(2000 + i * 3, 0, 2001 + i * 3, 900));
    const out = await DxfReader.parse(ascii([...sec('ENTITIES', ents), '0', 'EOF', ''].join('\n')), 'a.dxf');
    const r2: any = new CadRenderer(fake(), true);
    r2.render(out);
    expect(r2.frames()).toEqual([]);
  });
  test('用紙らしくない縦横比の四角は図枠にしない', () => {
    expect(findFrames([], [0, 0, 1, 1])).toEqual([]);
  });
});
