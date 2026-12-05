// @vitest-environment happy-dom
// 【追加 0.898】512 MB (HASH_MAX_BYTES) を超えるファイルの SHA-256 は、丸ごと読まずに WASM で流し読みにする。
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';
import { FileHash } from '../../src/app/delivery/file-hash';
import { HASH_MAX_BYTES } from '../../src/common/limits';

const pack = fs.readFileSync(path.resolve(__dirname, '../../src/vendor/packs/qd-sha256-pack.b64'), 'utf8');
const block = new Uint8Array(1 << 20);
for (let i = 0; i < block.length; i++) block[i] = (i * 2654435761) >>> 24;
// 大きさだけ大きく、読むと同じ 1 MB を繰り返し渡す Blob (丸ごと読む arrayBuffer は呼ばれたら失敗にする)
const bigBlob = (mb: number) => ({
  size: mb << 20,
  arrayBuffer: () => { throw new Error('丸ごと読んではいけない'); },
  stream: () => { let i = 0; return new ReadableStream<Uint8Array>({ pull(c) { if (i++ < mb) c.enqueue(block.slice()); else c.close(); } }); },
}) as unknown as Blob;
const want = (mb: number) => { const h = crypto.createHash('sha256'); for (let i = 0; i < mb; i++) h.update(block); return h.digest('hex'); };

afterEach(() => { document.body.innerHTML = ''; FileHash.wasm = null; });

describe('大きなファイルの SHA-256', () => {
  test('512 MB を超えると流し読み (WASM) で計算し、node:crypto と同じ値', async () => {
    document.body.innerHTML = '<script type="application/octet-stream" id="qd-sha256-pack">\n  ' + pack + '\n</script>';
    const mb = (HASH_MAX_BYTES >> 20) + 3;
    const seen: number[] = [];
    const t = performance.now();
    const hex = await FileHash.digest(bigBlob(mb), p => seen.push(p));
    const ms = performance.now() - t;
    expect(hex).toBe(want(mb));
    expect(seen[seen.length - 1]).toBe(100);
    console.log(`流し読み ${mb} MB: ${ms.toFixed(0)} ms (${(mb * 1000 / ms).toFixed(0)} MB/s)`);
  }, 300000);
  test('部品 (pack) が無いときは分かりやすく失敗する', async () => {
    await expect(FileHash.digest(bigBlob((HASH_MAX_BYTES >> 20) + 1), () => {})).rejects.toThrow('流し読みの部品が見つかりません');
  });
});
