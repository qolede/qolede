// 【追加 0.565】版の HTML のハッシュの記録 (tools/release-hash.mjs) の試験。
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { expect, test } from 'vitest';
import { addToManifest, hashLine, manifestLine, sha256Of } from '../../tools/release-hash.mjs';

test('SHA-256 と sha256sum の書式', () => {
  expect(sha256Of(Buffer.from('abc'))).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  expect(hashLine('aa', 'Qolede0945.html')).toBe('aa  Qolede0945.html\n');
});
test('記録は版ごとに 1 行で、同じ版は書けない', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qd-rel-'));
  try {
    const f = path.join(dir, 'd', 'releases.txt');
    addToManifest(f, manifestLine('565', 'aa', 10, '2026-11-01'));
    addToManifest(f, manifestLine('566', 'bb', 20, '2026-11-01'));
    expect(fs.readFileSync(f, 'utf8')).toBe('0.565 aa 10 2026-11-01\n0.566 bb 20 2026-11-01\n');
    expect(() => addToManifest(f, manifestLine('565', 'cc', 30, '2026-11-02'))).toThrow('既にある');
    expect(fs.readFileSync(f, 'utf8')).toBe('0.565 aa 10 2026-11-01\n0.566 bb 20 2026-11-01\n');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
