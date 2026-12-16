// @vitest-environment happy-dom
// 【追加 0.5161】誤り・安定のレビュー 10 巡目 2 回目 (98 回目): GeoJSON の縮小画像で座標の所が崩れていても投げない (S1)
import { describe, expect, test } from 'vitest';
import { drawFeatures } from '../../src/app/shell/thumb-extra';

// 描いた線の点だけを数える偽の描き先
function fakeCtx() {
  const calls: number[][] = [];
  const ctx = new Proxy({} as Record<string, unknown>, {
    get(t, k) {
      if (k === 'moveTo' || k === 'lineTo') return (x: number, y: number) => calls.push([x, y]);
      if (k in t) return t[k as string];
      return () => {};
    },
    set(t, k, v) { t[k as string] = v; return true; },
  });
  return { ctx: ctx as unknown as CanvasRenderingContext2D, calls };
}

function deep(n: number): unknown { let a: unknown = [1, 2]; for (let i = 0; i < n; i++) a = [a]; return a; }

describe('S1 座標の値は数と数の文字だけを読む', () => {
  test('5,000 段の入れ子の座標でも投げずに残りを描く', () => {
    const { ctx, calls } = fakeCtx();
    const feats = [
      { geometry: { type: 'LineString', coordinates: [deep(5000), deep(5000)] } },
      { geometry: { type: 'LineString', coordinates: [[0, 0], [10, 10]] } },
    ];
    expect(() => drawFeatures(ctx, 64, feats)).not.toThrow();
    expect(calls.length).toBeGreaterThan(0);
    for (const [x, y] of calls) { expect(Number.isFinite(x)).toBe(true); expect(Number.isFinite(y)).toBe(true); }
  });
  test('null や文字の座標でも投げない', () => {
    const { ctx } = fakeCtx();
    const feats = [
      { geometry: { type: 'Point', coordinates: null } },
      { geometry: { type: 'MultiPoint', coordinates: [null, 'x', [1, 2], ['3', '4']] } },
      { geometry: { type: 'Polygon', coordinates: [[null, [0, 0], [1, 0], [1, 1]]] } },
    ];
    expect(() => drawFeatures(ctx, 64, feats)).not.toThrow();
  });
  test('数の文字の座標は今までどおり数として読む', () => {
    const { ctx, calls } = fakeCtx();
    drawFeatures(ctx, 64, [{ geometry: { type: 'LineString', coordinates: [['0', '0'], ['10', '10']] } }]);
    expect(calls.length).toBe(2);
  });
});
