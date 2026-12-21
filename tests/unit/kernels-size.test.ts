// 【追加 0.11371】メインスレッドで同期に組み立てて起こす部品 (計算の芯 kernels・Brotli の展開 brotli) の wasm が、Chromium の上限
//   8 MB (8,388,608 バイト) を超えていないか確かめる。超えると new WebAssembly.Module・new WebAssembly.Instance が
//   「WebAssembly.Compile is disallowed on the main thread」の RangeError になり、本体で部品を使う所が止まる (0.11331〜0.11363 の kernels)。
//   ブラウザーでの確かめは tests/regress/kernels-sync-smoke.mjs
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, test } from 'vitest';

const LIMIT = 8 * 1024 * 1024;
const root = path.resolve(__dirname, '../..');
const recorded = new Map(fs.readFileSync(path.join(root, 'docs/wasm.txt'), 'utf8').split('\n').filter(l => l && !l.startsWith('#')).map(l => { const [n, w] = l.split(' '); return [n, Number(w)]; }));

describe('メインスレッドで同期に使う wasm の大きさ (0.11371)', () => {
  test('kernels (埋め込みの base64 を戻した大きさ) が 8 MB 未満', () => {
    const b64 = fs.readFileSync(path.join(root, 'src/vendor/kernels/kernels.wasm.b64.txt'), 'utf8').replace(/\s+/g, '');
    const n = Buffer.from(b64, 'base64').length;
    expect(n).toBe(recorded.get('kernels'));
    expect(n).toBeLessThan(LIMIT);
  });
  test('brotli (記録の大きさ) が 8 MB 未満', () => {
    expect(recorded.get('brotli')).toBeGreaterThan(0);
    expect(recorded.get('brotli')!).toBeLessThan(LIMIT);
  });
});
