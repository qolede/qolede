// @vitest-environment happy-dom
// 【追加 0.1632】3 回目のリファクタリング (0.1631〜、報告は共有フォルダーの reports/リファクタリングの検討_1631.md) の見張り。
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, test } from 'vitest';
import { FileHash } from '../../src/app/delivery/file-hash';
import { readGridFile } from '../../src/app/formats/geo/grid-view';
import { readBlobAlive } from '../../src/app/formats/step/step-read';

const ROOT = path.resolve(__dirname, '../..');
const walk = (d: string, out: string[] = []): string[] => {
  for (const e of fs.readdirSync(d, { withFileTypes: true })) {
    const p = path.join(d, e.name);
    if (e.isDirectory()) { if (e.name !== 'vendor') walk(p, out); } else if (/\.ts$/.test(e.name)) out.push(p);
  }
  return out;
};
const srcFiles = walk(path.join(ROOT, 'src'));
const rel = (p: string) => path.relative(path.join(ROOT, 'src'), p).split(path.sep).join('/');

// 片ずつ渡す Blob の代わり。n 片を渡し、何片読まれたかを数える
const chunked = (n: number, size = 1000) => {
  const seen = { pulled: 0, cancelled: false };
  const blob = {
    size: n * size,
    stream: () => new ReadableStream<Uint8Array>({
      pull(c) { if (seen.pulled < n) { c.enqueue(new Uint8Array(size).fill(0x31 + (seen.pulled % 9))); seen.pulled++; } else c.close(); },
      cancel() { seen.cancelled = true; },
    }),
    arrayBuffer: () => { throw new Error('丸ごと読んではいけない'); },
  } as unknown as Blob;
  return { blob, seen };
};

describe('0.1632 片ずつ読む繰り返しは common/reader-context の streamBytes に 1 つ', () => {
  test('file.stream().getReader() を書くのは streamBytes と展開 (DecompressionStream) の所だけ', () => {
    const hits = srcFiles.filter(f => /\.stream\(\)\.getReader\(\)/.test(fs.readFileSync(f, 'utf8'))).map(rel).sort();
    expect(hits).toEqual(['common/reader-context.ts']);
  });
  test('ファイルの SHA-256: 途中でやめると AbortError、読むのをやめる', async () => {
    const { blob, seen } = chunked(40, 1 << 20);   // 40 MB (HASH_PROGRESS_BYTES = 32 MB より大きい)
    let stop = false;
    const p = FileHash.read(blob, pct => { if (pct >= 30) stop = true; }, () => stop);
    await expect(p).rejects.toMatchObject({ name: 'AbortError' });
    expect(seen.cancelled).toBe(true);
    expect(seen.pulled).toBeLessThan(40);
  });
  test('ファイルの SHA-256: 読んだ大きさが size より多いと失敗し、読むのをやめる', async () => {
    const { blob, seen } = chunked(40, 1 << 20);
    const small = { size: 33 << 20, stream: () => blob.stream() } as unknown as Blob;
    await expect(FileHash.read(small, () => {})).rejects.toThrow('読んだ大きさが合いません');
    expect(seen.cancelled).toBe(true);
  });
  test('ファイルの SHA-256: 最後まで読めば中身を返し、進み具合は 100 で終わる', async () => {
    const { blob } = chunked(40, 1 << 20);
    const seen: number[] = [];
    const u8 = await FileHash.read(blob, p => seen.push(p));
    expect(u8.length).toBe(40 << 20);
    expect(u8[0]).toBe(0x31);
    expect(seen[seen.length - 1]).toBe(100);
  });
  test('STEP: alive が偽になったら null、読むのをやめる', async () => {
    const { blob, seen } = chunked(50);
    let k = 0;
    expect(await readBlobAlive(blob, () => ++k < 5)).toBeNull();
    expect(seen.cancelled).toBe(true);
    expect(seen.pulled).toBeLessThan(50);
  });
  test('格子の X Y Z: 途中でやめると「止めました」、読むのをやめる', async () => {
    const { seen } = chunked(1);
    const lines: string[] = [];
    for (let y = 0; y < 300; y++) for (let x = 0; x < 300; x++) lines.push(`${x} ${y} ${x + y}`);
    const text = new TextEncoder().encode(lines.join('\n'));
    const part = 4096;
    const file = Object.assign(new File([text], 'a.xyz'), {
      stream: () => { let i = 0; return new ReadableStream<Uint8Array>({ pull(c) { if (i < text.length) { c.enqueue(text.slice(i, i + part)); i += part; } else c.close(); }, cancel() { seen.cancelled = true; } }); },
    });
    let n = 0;
    await expect(readGridFile(file, 'xyz', { alive: () => ++n < 3 })).rejects.toThrow('止めました');
    expect(seen.cancelled).toBe(true);
    const g = await readGridFile(new File([text], 'b.xyz'), 'xyz');
    expect([g.nx, g.ny, g.valid]).toEqual([300, 300, 90000]);
  });
});
