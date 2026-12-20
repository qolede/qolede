// @vitest-environment happy-dom
// 【追加 0.4361】65 回目のコード全体レビュー (誤り・安定 1/2) で直した所の試験。R1 ハッチング・R3 点群の凡例 (終わらない繰り返し)・R2 クロソイド・R4 古い snapshot
import { describe, expect, test } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { resetStaleSnapshots, snapshotAppVersion } from '../fixtures-setup';

describe('R4 前の版で書いた snapshot を消して書き直させる', () => {
  test('版を landing.ts から読む', () => {
    expect(snapshotAppVersion()).toMatch(/^0\.\d+$/);
  });
  test('控えの版が違えば .snap を消して控えを書き直す。同じ版なら何もしない。.snap 以外は消さない', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qd-snap-'));
    fs.writeFileSync(path.join(dir, 'a.test.ts.snap'), 'old');
    fs.writeFileSync(path.join(dir, 'note.txt'), 'keep');
    expect(resetStaleSnapshots(dir, '0.1')).toBe(true);   // 控えが無い = 古い
    expect(fs.existsSync(path.join(dir, 'a.test.ts.snap'))).toBe(false);
    expect(fs.readFileSync(path.join(dir, '.version'), 'utf8').trim()).toBe('0.1');
    fs.writeFileSync(path.join(dir, 'b.test.ts.snap'), 'new');
    expect(resetStaleSnapshots(dir, '0.1')).toBe(false);
    expect(fs.existsSync(path.join(dir, 'b.test.ts.snap'))).toBe(true);
    expect(resetStaleSnapshots(dir, '0.2')).toBe(true);
    expect(fs.existsSync(path.join(dir, 'b.test.ts.snap'))).toBe(false);
    expect(fs.existsSync(path.join(dir, 'note.txt'))).toBe(true);
    fs.rmSync(dir, { recursive: true });
  });
  test('置き場が無ければ何もしない', () => {
    expect(resetStaleSnapshots(path.join(os.tmpdir(), 'qd-no-such-' + Date.now()), '0.1')).toBe(false);
  });
});

describe('R1・R3 終わらない繰り返し (値がとても大きい)', () => {
  test('ハッチングの模様の基準点が 1e308・無限大でも描き終える (線は引かない)', async () => {
    const { CadRenderer } = await import('../../src/app/formats/cad/cad-renderer');
    const { Bounds2D } = await import('../../src/cad-engine/index');
    const r: any = Object.create(CadRenderer.prototype);
    r.view = { scale: 1, tx: 0, ty: 0 };
    r.toScreen = (x: number, y: number) => [x, y];
    let strokes = 0;
    const ctx: any = { setLineDash() {}, beginPath() {}, moveTo() {}, lineTo() {}, stroke() { strokes++; } };
    const b = new Bounds2D(0, 0, 10, 10);
    for (const y of [-1e308, 1e300, Infinity, -Infinity]) {
      r.drawHatchPatLines(ctx, [{ a: 90, x: 0, y, dx: -720, dy: 0, dash: [] }], b);
      r.drawHatchPatLines(ctx, [{ a: 0, x: 0, y, dx: 0, dy: 1, dash: [] }], b);
    }
    expect(strokes).toBe(0);
    r.drawHatchPatLines(ctx, [{ a: 0, x: 0, y: 0, dx: 0, dy: 1, dash: [] }], b);
    expect(strokes).toBeGreaterThan(5);   // ふつうの模様は今までどおり引く
  });
  test('点群の凡例: 値がとても大きく幅がとても小さくても描き終える (目盛り 100 本まで)', async () => {
    const { drawLegend } = await import('../../src/app/formats/points/point-style');
    let texts = 0;
    const c: any = new Proxy({}, { get: (t: any, k: string) => k in t ? t[k] : (k === 'fillText' ? () => { texts++; } : () => undefined), set: (t: any, k: string, v: any) => { t[k] = v; return true; } });
    const cv: any = { width: 80, height: 200, style: {}, clientWidth: 80, clientHeight: 200, getContext: () => c };
    drawLegend(cv, 1e9, 1e9 + 2.384185791015625e-7, () => [0, 0, 0], v => String(v), 'GPS', '#000');
    expect(texts).toBeLessThanOrEqual(101);
  });
});

describe('R2 SXF のクロソイドの A がとても小さい・大きい', () => {
  test('A² が 0・無限になる A は描かず (null)、すぐ終わる。ふつうの A は今までどおり描く', async () => {
    const { SxfAnnot } = await import('./ref/sxf-10971/sxf-annot')   /* 【変更 0.10973】クロソイドは部品 (sxf_feat.rs)。前の TS の確かめ */;
    const { EntityProperties } = await import('../../src/cad-engine/index');
    const p = EntityProperties.of('1', '0', '#000000', 'CONTINUOUS', 0.25);
    const t = performance.now();
    expect(SxfAnnot.clothoid(0, 0, 1e-308, 0, 0, 0, 2147483647, p)).toBeNull();
    expect(SxfAnnot.clothoid(0, 0, 1e200, 0, 0, 0, 10, p)).toBeNull();
    expect(performance.now() - t).toBeLessThan(1000);
    const c = SxfAnnot.clothoid(0, 0, 30, 0, 0, 0, 45, p)!;
    expect(c.vertices().length).toBeGreaterThan(8);
    const small = SxfAnnot.clothoid(0, 0, 1e-150, 0, 0, 0, 1, p);   // 長さは ±20A までに縮める。足し合わせは区切りの数まで
    expect(small === null || small.vertices().every(v => Number.isFinite(v.point.x) && Number.isFinite(v.point.y))).toBe(true);
  });
});
