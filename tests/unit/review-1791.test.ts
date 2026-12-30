// @vitest-environment happy-dom
// 【追加 0.1791】30 回目のコード全体レビューの直し (R2 図面の読み込みの中止・R3 文字の点群の 1 行も返らない片・R4 用紙の比べの円・F1 readWhole)
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { CadWorkerPool, cancelCadParse, parseCadInWorker } from '../../src/app/formats/cad/cad-worker-pool';
import { readWhole } from '../../src/common/reader-context';
import { FileHash } from '../../src/app/delivery/file-hash';
import { PointRead } from '../../src/app/formats/points/point-read';
import { dczPaperScore } from '../../src/cad-engine/dcz/paper';
import { Bounds2D, CadCircle, EntityProperties, Point2D } from '../../src/cad-engine/common/model';

/** 片ずつ渡す偽のファイル (stream の片の数を数える) */
function chunked(size: number, chunk: number) {
  let pulled = 0;
  const blob = new Blob([new Uint8Array(size).fill(7)]);
  const file = Object.assign(new File([blob], 'big.dcz'), {
    stream() {
      let at = 0;
      return new ReadableStream<Uint8Array>({
        pull(c) {
          if (at >= size) { c.close(); return; }
          const n = Math.min(chunk, size - at);
          pulled++; at += n;
          c.enqueue(new Uint8Array(n).fill(7));
        },
      });
    },
  });
  return { file, pulled: () => pulled };
}

describe('F1 readWhole', () => {
  test('丸ごと読み、読んだバイト数を知らせる', async () => {
    const { file } = chunked(10000, 3000), seen: number[] = [];
    const u8 = await readWhole(file, n => seen.push(n));
    expect(u8!.length).toBe(10000);
    expect(seen).toEqual([3000, 6000, 9000, 10000]);
  });
  test('stopped が真になったら読むのをやめて null', async () => {
    const { file, pulled } = chunked(100000, 1000);
    let n = 0;
    expect(await readWhole(file, () => { n++; }, () => n >= 3)).toBeNull();
    expect(pulled()).toBeLessThan(10);
  });
  test('ファイルの長さより多く来たら例外 (FileHash の文と同じ)', async () => {
    const f = Object.assign(new Blob([new Uint8Array(10)]), { stream: () => new Blob([new Uint8Array(20)]).stream() });
    await expect(readWhole(f, () => {})).rejects.toThrow('読んだ大きさが合いません');
  });
  test('FileHash.read は大きいファイルで readWhole を使い、割合を 0〜100 で知らせる', async () => {
    const { file } = chunked(40 * 1048576, 4 * 1048576), ps: number[] = [];  // HASH_PROGRESS_BYTES (32 MB) より大きい
    const u8 = await FileHash.read(file, p => ps.push(p));
    expect(u8.length).toBe(40 * 1048576);
    expect(ps[ps.length - 1]).toBe(100);
  });
});

describe('R2 図面の読み込みの中止', () => {
  const made: unknown[] = [];
  beforeEach(() => { made.length = 0; CadWorkerPool.clear(); CadWorkerPool.make = () => { made.push(1); return { postMessage() {}, terminate() {} } as unknown as Worker; }; });
  afterEach(() => CadWorkerPool.clear());
  test('大きなファイルを読んでいる間に中止すると、読むのをやめて AbortError (Worker は作らない)', async () => {
    const { file, pulled } = chunked(64 * 1048576, 1048576);
    const p = parseCadInWorker(file, 30000, 'preview', null, 1 << 30, (stage, f) => { if (stage === 'read' && f !== null && f > 0) cancelCadParse('preview'); });
    await expect(p).rejects.toMatchObject({ name: 'AbortError' });
    expect(pulled()).toBeLessThan(64);
    expect(made.length).toBe(0);
  });
});

describe('R3 文字の点群で 1 行も返らない片', () => {
  test.each([
    ['0 0 0', 1],                 // 改行の無い 1 行だけ
    ['x,y,z\n1,2,3', 1],         // 見出しと 1 点、最後に改行が無い
    ['x y z\n1 2 3\n4 5 6', 2],
  ])('%j は %i 点', async (s, n) => {
    const r = await PointRead.read(new File([s as string], 'a.xyz'));
    expect(r!.n).toBe(n);
  });
  test('見出しだけのファイルは RangeError でなく、点が無いと断る', async () => {
    let err: unknown = null;
    try { await PointRead.read(new File(['# x y z\n'], 'a.xyz')); } catch (e) { err = e; }
    expect(err).not.toBeInstanceOf(RangeError);
  });
});

describe('R4 用紙の比べの円', () => {
  test('円を 12 分割で描く (直径の線にしない)', () => {
    const W = 96, H = 96, win = new Bounds2D(-50, -50, 50, 50);
    const rgba = new Uint8ClampedArray(W * H * 4).fill(255);
    for (let k = 0; k < 720; k++) {   // 縮小画像: 半径 40 の円
      const a = k / 720 * 2 * Math.PI, x = Math.floor((40 * Math.cos(a) + 50) * W / 100), y = Math.floor(H - (40 * Math.sin(a) + 50) * H / 100);
      if (x >= 0 && x < W && y >= 0 && y < H) rgba.fill(0, (y * W + x) * 4, (y * W + x) * 4 + 3);
    }
    const sc = dczPaperScore({ width: W, height: H, rgba }, [new CadCircle(new Point2D(0, 0), 40, new EntityProperties())], win, win);
    expect(sc.paper).toBeGreaterThan(0.6);   // 0.1781 は直径の線を描き 0.1 ほど
  });
});
