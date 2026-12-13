// 【追加 0.4441】68 回目のコード全体レビュー (速さ 2/2)。R1 閉じた輪の多い道を LoopPath で作る
// (Chrome の closePath は道の長さに比例する手間がかかり、輪が n 個で n² になる)
import { afterEach, describe, expect, test } from 'vitest';
import { LoopPath, type PathSink } from '../../src/common/loop-path';
import { xdwPath } from '../../src/app/formats/xdw/xdw-paint';

// Path2D の代わり: 命令を覚える。addPath は相手の命令を写す
type Op = (string | number)[];
class FakePath2D {
  ops: Op[] = [];
  moveTo(x: number, y: number) { this.ops.push(['M', x, y]); }
  lineTo(x: number, y: number) { this.ops.push(['L', x, y]); }
  bezierCurveTo(a: number, b: number, c: number, d: number, x: number, y: number) { this.ops.push(['C', a, b, c, d, x, y]); }
  closePath() { this.ops.push(['Z']); }
  addPath(p: FakePath2D) { this.ops.push(['add']); for (const o of p.ops) this.ops.push(o); }
}
const g = globalThis as unknown as { Path2D?: unknown };
const saved = g.Path2D;
afterEach(() => { g.Path2D = saved; });

/** addPath の印を除いた命令の並び (直に書いたときと同じになるはず) */
const flat = (p: FakePath2D) => p.ops.filter(o => o[0] !== 'add');

describe('R1 LoopPath', () => {
  test('輪ごとに小さな道を閉じて足す。大きな道で closePath を呼ばない', () => {
    g.Path2D = FakePath2D;
    const lp = new LoopPath();
    const direct = new FakePath2D();
    for (const s of [lp, direct] as PathSink[]) for (let k = 0; k < 3; k++) { s.moveTo(k, 0); s.lineTo(k + 1, 0); s.lineTo(k, 1); s.closePath(); }
    const p = lp.done() as unknown as FakePath2D;
    expect(flat(p)).toEqual(direct.ops);
    expect(p.ops.filter(o => o[0] === 'add').length).toBe(3);
    // 大きな道に直に積んだ Z は無い (どれも addPath で写したもの)
    let depth = 0;
    for (const o of p.ops) { if (o[0] === 'add') depth = 1; else if (o[0] === 'Z') expect(depth).toBe(1); }
  });
  test('閉じていない線も done で足す。閉じた直後の lineTo は輪の始点から (canvas と同じ)', () => {
    g.Path2D = FakePath2D;
    const lp = new LoopPath();
    lp.moveTo(5, 6); lp.lineTo(7, 6); lp.closePath();
    lp.lineTo(9, 9);
    lp.moveTo(1, 1); lp.bezierCurveTo(1, 2, 3, 4, 5, 6);
    const p = lp.done() as unknown as FakePath2D;
    expect(flat(p)).toEqual([['M', 5, 6], ['L', 7, 6], ['Z'], ['M', 5, 6], ['L', 9, 9], ['M', 1, 1], ['C', 1, 2, 3, 4, 5, 6]]);
  });
  test('何も無い所の closePath は何もしない', () => {
    g.Path2D = FakePath2D;
    const lp = new LoopPath();
    lp.closePath();
    expect((lp.done() as unknown as FakePath2D).ops).toEqual([]);
  });
  test('Path2D の無い所では ctx にそのまま書き、ctx の今の道を塗る', () => {
    g.Path2D = undefined;
    const ctx = new FakePath2D() as FakePath2D & { fills: unknown[]; strokes: number };
    ctx.fills = []; ctx.strokes = 0;
    const c = Object.assign(ctx, { fill: (...a: unknown[]) => { ctx.fills.push(a); }, stroke: () => { ctx.strokes++; } });
    const lp = new LoopPath(c);
    lp.moveTo(0, 0); lp.lineTo(1, 0); lp.lineTo(0, 1); lp.closePath();
    lp.fill(c as unknown as CanvasRenderingContext2D, 'evenodd');
    lp.stroke(c as unknown as CanvasRenderingContext2D);
    expect(lp.path).toBeNull();
    expect(ctx.ops).toEqual([['M', 0, 0], ['L', 1, 0], ['L', 0, 1], ['Z']]);
    expect(ctx.fills).toEqual([['evenodd']]);
    expect(ctx.strokes).toBe(1);
  });
  test('Path2D があれば fill・stroke は作った道を渡す', () => {
    g.Path2D = FakePath2D;
    const got: unknown[][] = [];
    const ctx = { fill: (...a: unknown[]) => got.push(['fill', ...a]), stroke: (...a: unknown[]) => got.push(['stroke', ...a]) } as unknown as CanvasRenderingContext2D;
    const lp = new LoopPath();
    lp.moveTo(0, 0); lp.lineTo(1, 1); lp.closePath();
    lp.fill(ctx, 'nonzero'); lp.stroke(ctx);
    expect(got[0][1]).toBe(lp.path);
    expect(got[0][2]).toBe('nonzero');
    expect(got[1][1]).toBe(lp.path);
  });
  test('DocuWorks の道 (xdwPath) も同じ命令の並び', () => {
    g.Path2D = FakePath2D;
    const p = xdwPath([0, 1, 2, 1, 3, 4, 2, 5, 6, 7, 8, 9, 10, 3, 1, 11, 12, 0, 20, 21, 3]) as unknown as FakePath2D;
    expect(flat(p)).toEqual([['M', 1, 2], ['L', 3, 4], ['C', 5, 6, 7, 8, 9, 10], ['Z'], ['M', 1, 2], ['L', 11, 12], ['M', 20, 21], ['Z']]);
  });
});
