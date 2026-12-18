// 【追加 0.9511】速さ 17 巡目の 3 回目: 図枠探し (findFrames) で、図形の中心は図枠の候補が 2 つ以上残ったときだけ集め、折線の頂点の並びを作らない。
// 0.9501 までの実装 (tests/unit/ref/cad-frames-9501.ts) と同じ答えになることを、図枠のある図面・無い図面をでたらめに 300 枚作って比べる
// (閉じた 4 点の折線・始めに戻る 5 点の折線・別々の 4 本の線・膨らみのある辺の折線、中に線・円・文字・小さな折線)
import { it, expect } from 'vitest';
import { CadLine, CadPolyline, CadText, CadCircle, Point2D, EntityProperties, CadColor } from '../../src/cad-engine/index';
import { findFrames } from '../../src/app/formats/cad/cad-frames';
import { findFrames as oldFrames } from './ref/cad-frames-9501';
const P = EntityProperties.of('0', CadColor.byIndex(7), '', 0.13);
let seed = 7; const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
const poly = (pts: number[][], closed: boolean, bulge = 0) => new CadPolyline(pts.map((p, i) => { const v = new CadPolyline.Vertex(new Point2D(p[0], p[1])); if (bulge && i === 1) (v as any).bulge = bulge; return v; }), closed, P);
it('図枠探しが 0.9501 までと同じ答え (0.9511)', () => {
  let found = 0;
  for (let r = 0; r < 300; r++) {
    const ents: any[] = [];
    const nfr = 1 + Math.floor(rnd() * 5);
    for (let k = 0; k < nfr; k++) {
      const x = k * 500 + rnd() * 3, y = (rnd() < 0.5 ? 0 : 400), w = 420 * (0.9 + rnd() * 0.2), h = 297 * (0.9 + rnd() * 0.2);
      const m = Math.floor(rnd() * 4);
      if (m === 0) ents.push(poly([[x, y], [x + w, y], [x + w, y + h], [x, y + h]], true));
      else if (m === 1) ents.push(poly([[x, y], [x + w, y], [x + w, y + h], [x, y + h], [x, y]], rnd() < 0.5));
      else if (m === 2) ents.push(new CadLine(new Point2D(x, y), new Point2D(x + w, y), P), new CadLine(new Point2D(x, y + h), new Point2D(x + w, y + h), P), new CadLine(new Point2D(x, y), new Point2D(x, y + h), P), new CadLine(new Point2D(x + w, y), new Point2D(x + w, y + h), P));
      else ents.push(poly([[x, y], [x + w, y], [x + w, y + h], [x, y + h]], true, rnd() < 0.5 ? 0.3 : 0));
      const inner = Math.floor(rnd() * 30);
      for (let i = 0; i < inner; i++) {
        const t = rnd();
        const px = x + rnd() * w, py = y + rnd() * h;
        if (t < 0.4) ents.push(new CadLine(new Point2D(px, py), new Point2D(px + rnd() * 20, py + (rnd() < 0.3 ? 0 : rnd() * 20)), P));
        else if (t < 0.6) ents.push(new CadCircle(new Point2D(px, py), 3, P));
        else if (t < 0.8) ents.push(new CadText(new Point2D(px, py), 2, 'a', 0, 1, '', 0, 0, null, false, P));
        else ents.push(poly([[px, py], [px + 5, py], [px + 5, py + 7]], rnd() < 0.5));
      }
    }
    if (rnd() < 0.3) ents.push(poly([[0, 0]], false));
    const b = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };
    for (const e of ents) { const q = e.bounds(); b.minX = Math.min(b.minX, q.minX); b.minY = Math.min(b.minY, q.minY); b.maxX = Math.max(b.maxX, q.maxX); b.maxY = Math.max(b.maxY, q.maxY); }
    const x: [number, number, number, number] = [b.minX, b.minY, b.maxX, b.maxY];
    const a = oldFrames(ents, x), c = findFrames(ents, x);
    expect(c).toEqual(a);
    found += a.length;
  }
  expect(found).toBeGreaterThan(100);
});
