// 【追加 0.9712】同梱の部品を gzip から Brotli に替えた (作者の決定 2026-12-19、報告 wasm-encoding-9471/埋め込みの符号化の比較_9471.md)。
// 本体が ?pack で読む部品と HTML に埋める qd-ooxml-pack・qd-pdfium-pack は Brotli (頭 "QDBR"・大きさ・CRC-32)、
// Worker の中で ?raw で読む部品と Brotli を広げる部品自身は gzip のままであることを確かめる (Worker は Brotli を広げる部品を持たないため)。
import { describe, expect, test } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { decodePack } from '../../tools/pack-codec.mjs';
import { unpackGzipBase64 } from '../../src/common/wasm/base64';

const root = path.resolve(__dirname, '../..');
const srcFiles = (dir: string): string[] => fs.readdirSync(dir, { withFileTypes: true }).flatMap(e =>
  e.isDirectory() ? srcFiles(path.join(dir, e.name)) : /\.(ts|tsx|mts|js|mjs)$/.test(e.name) ? [path.join(dir, e.name)] : []);
// ソースの import '…/x.b64.txt?pack' と ?raw を集める (ファイル → 読み方)
const uses = new Map<string, Set<string>>();
for (const f of srcFiles(path.join(root, 'src'))) {
  for (const m of fs.readFileSync(f, 'utf8').matchAll(/from '([^']+\.b64\.txt)\?(pack|raw)'/g)) {
    const file = path.resolve(path.dirname(f), m[1]);
    if (!uses.has(file)) uses.set(file, new Set());
    uses.get(file)!.add(m[2]);
  }
}
const kind = (text: string) => {
  const b = Buffer.from(text.slice(0, 32).replace(/\s+/g, ''), 'base64');
  return b.subarray(0, 4).toString('latin1') === 'QDBR' ? 'br' : b[0] === 0x1f && b[1] === 0x8b ? 'gz' : '?';
};

describe('同梱の部品の縮め方', () => {
  test('部品を読む所が 30 か所より多く見つかる (集め方が壊れていない)', () => {
    expect(uses.size).toBeGreaterThan(30);
  });
  test('?pack で読む部品は Brotli (名前は .br.b64.txt)。Brotli を広げる部品だけ gzip', () => {
    const bad: string[] = [];
    for (const [file, how] of uses) {
      if (!how.has('pack')) continue;
      const rel = path.relative(root, file).split(path.sep).join('/');
      const want = rel === 'src/vendor/brotli/brotli.wasm.gz.b64.txt' ? 'gz' : 'br';
      const k = kind(fs.readFileSync(file, 'utf8'));
      if (k !== want || !rel.endsWith('.' + want + '.b64.txt')) bad.push(rel + ' ' + k);
    }
    expect(bad).toEqual([]);
  });
  test('?raw で読む部品 (Worker の中で広げる) は gzip のまま', () => {
    const bad: string[] = [];
    for (const [file, how] of uses) {
      if (!how.has('raw')) continue;
      const rel = path.relative(root, file).split(path.sep).join('/');
      if (kind(fs.readFileSync(file, 'utf8')) !== 'gz' || !rel.endsWith('.gz.b64.txt')) bad.push(rel);
    }
    expect(bad).toEqual([]);
  });
  test('HTML に埋める qd-ooxml-pack・qd-pdfium-pack は Brotli で、道具と画面の広げ方が同じ中身を返す', async () => {
    for (const name of ['qd-ooxml-pack.b64', 'qd-pdfium-pack.b64']) {
      const text = fs.readFileSync(path.join(root, 'src/vendor/packs', name), 'utf8');
      expect(kind(text)).toBe('br');
      const a = decodePack(text);
      const b = await unpackGzipBase64(text);
      expect(b.length).toBe(a.length);
      expect(Buffer.from(b).equals(a)).toBe(true);
    }
  }, 60000);
  test('?pack の部品はすべて広がる (大きさ・CRC-32 が頭と合う)', () => {
    let n = 0;
    for (const [file, how] of uses) if (how.has('pack')) { expect(decodePack(fs.readFileSync(file, 'utf8')).length).toBeGreaterThan(0); n++; }
    expect(n).toBeGreaterThan(25);   // 【変更 0.10772】30 から (ppt の予備 2 つと mediabunny を外して 30 になった)
  }, 60000);
});
