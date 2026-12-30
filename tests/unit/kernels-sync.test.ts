// 【追加 0.11391】計算の芯 (kernels) を本体の画面で同期に組み立てる所が残っていないかと、起こした部品の置き場 (src/common/kernels.ts の
//   initKernels・fillKernelsPool・openKernels) を確かめる。0.11381 の kernels-size.test.ts (kernels が 8 MB 未満か) を置き換えた。
//   Chromium はメインスレッドで 8 MB (8,388,608 バイト) を超える wasm の new WebAssembly.Module・new WebAssembly.Instance を止める。
//   kernels は速さ優先で組むと超えるので、本体の画面では起動の最初に非同期で組み立て、起こした部品を置き場から渡す。
//   ブラウザー (旗なし) での確かめは tests/regress/kernels-sync-smoke.mjs
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, test } from 'vitest';
import { fillKernelsPool, initKernels, kernelsPoolStats, openKernels } from '../../src/common/wasm/kernels';

const LIMIT = 8 * 1024 * 1024;
const root = path.resolve(__dirname, '../..');
const recorded = new Map(fs.readFileSync(path.join(root, 'docs/wasm.txt'), 'utf8').split('\n').filter(l => l && !l.startsWith('#')).map(l => { const [n, w] = l.split(' '); return [n, Number(w)]; }));
const walk = (d: string): string[] => fs.readdirSync(d, { withFileTypes: true }).flatMap(e => e.isDirectory() ? (e.name === 'vendor' ? [] : walk(path.join(d, e.name))) : /\.ts$/.test(e.name) ? [path.join(d, e.name)] : []);

describe('計算の芯を同期に組み立てる所が残っていない (0.11391)', () => {
  test('同期の組み立て・起こし (new WebAssembly.Module・Instance) は決めた所だけ', () => {
    const found: string[] = [];
    for (const f of walk(path.join(root, 'src'))) {
      const s = fs.readFileSync(f, 'utf8');
      for (const m of s.matchAll(/new WebAssembly\.(Module|Instance)\(/g)) found.push(path.relative(root, f).split(path.sep).join('/') + ' ' + m[1]);
    }
    // kernels.ts: provideKernels (試験が渡すバイト列。本体の画面は渡さない) と openKernels (置き場が空のとき。Worker・試験はここ)。
    // brotli・jxl・jpx (TIFF) は 8 MB より十分小さい (下の試験)
    expect(found.sort()).toEqual(['src/common/wasm/brotli.ts Instance', 'src/common/wasm/kernels.ts Instance', 'src/common/wasm/kernels.ts Module', 'src/tiff/tiff-decoder.ts Instance', 'src/tiff/tiff-decoder.ts Instance']);
    const k = fs.readFileSync(path.join(root, 'src/common/wasm/kernels.ts'), 'utf8');
    expect(k).toMatch(/mod = await WebAssembly\.compile\(base64ToBytes\(el\.textContent/);   // 埋め込みは非同期で組み立てる
    expect(fs.readFileSync(path.join(root, 'src/entry/app-main.ts'), 'utf8').indexOf("import './kernels-ready'")).toBeLessThan(fs.readFileSync(path.join(root, 'src/entry/app-main.ts'), 'utf8').indexOf("import '../app/index'"));
  });
  test('同期に起こす小さな部品 (brotli・jxl・jpx) は 8 MB 未満', () => {
    for (const n of ['brotli', 'jxl', 'jpx']) { expect(recorded.get(n)).toBeGreaterThan(0); expect(recorded.get(n)!).toBeLessThan(LIMIT); }
  });
  test('起こした部品の置き場: 起こしたての別々の部品を渡し、裏で起こし足す', async () => {
    await initKernels();   // 試験では部品はもう渡してある (setup-kernels.ts)。置き場を満たす
    const s0 = kernelsPoolStats();
    expect(s0.left).toBe(s0.size);
    const ks = [openKernels(), openKernels(), openKernels()];
    expect(new Set(ks).size).toBe(3);
    expect(new Set(ks.map(k => k.memory)).size).toBe(3);
    // 起こしたて: 同じ計算が同じ答え、メモリーは使い始めの大きさ
    for (const k of ks) { expect(k.memory.buffer.byteLength).toBe(ks[0].memory.buffer.byteLength); }
    const s1 = kernelsPoolStats();
    expect(s1.taken - s0.taken).toBe(3);
    expect(s1.left).toBe(s0.size - 3);
    await fillKernelsPool();
    expect(kernelsPoolStats().left).toBe(s0.size);
    expect(kernelsPoolStats().dry).toBe(0);
  });
});
