// @vitest-environment happy-dom
// 【追加 0.1193】7z 書庫 (rust/sevenz = sevenz-rust2 の WebAssembly、common/sevenz・common/archive)
import { afterAll, describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { archiveKind, listArchive, readArchive } from '../../src/common/archive/archive';
import '../../src/common/wasm/sevenz-pack';
import { isSevenz, sevenzList } from '../../src/common/archive/sevenz';

// 7-Zip 23.01 で作った小さな書庫 (LZMA2・ソリッド): a.txt・empty.dat・写真/測点.txt (同じ行 50 回)
const SMALL = Uint8Array.from(Buffer.from('N3q8ryccAAS8o1LCvwAAAAAAAAAiAAAAAAAAAPaWFszgBYAANV0ANBlJ7o3pBhLsgZ0eVoLqlnxRsXLOly9T60kNCHgCG8P9ZY+lrsDq1oHswaHgczWCEV1e+QAAAACBMweuD9HFlIygkKB3XsVAGJ/h+Lz+FWdO7vH+MwnU+pOcbOcrA9Yteb75mSOUK3YUFppSagVFA9SHT6fwXNxV2a+jxfbUTBP/f2R16ki+uV+be4HobeGS/GY8VNU46EDPlybyEbQChDEgEWDkoYzs4j4P43+JrVWwFVNoHAAAABcGPQEJgIIABwsBAAEjAwEBBV0AEAAADIC2CgGhw78nAAA=', 'base64'));
const fileOf = (b: Uint8Array, name: string) => new File([b as BlobPart], name, { lastModified: 1 });
const td = new TextDecoder();
const LINE = '測点 No.1 地盤高 12.30\n';

describe('7z の目次と取り出し', () => {
  it('種類と頭', () => {
    expect(archiveKind('成果.7Z')).toBe('7z');
    expect(isSevenz(SMALL)).toBe(true);
    expect(isSevenz(new Uint8Array([0x50, 0x4b, 3, 4, 0, 0]))).toBe(false);
  });
  it('目次 (名前は UTF-8、フォルダ・空のファイルも)', async () => {
    const l = await sevenzList(SMALL);
    const names = l.map(e => e.name).sort();
    expect(names).toEqual(['a.txt', 'empty.dat', '写真', '写真/測点.txt'].sort());
    expect(l.find(e => e.name === '写真')!.dir).toBe(true);
    expect(l.find(e => e.name === '写真/測点.txt')!.size).toBe(Buffer.byteLength(LINE) * 50);
    expect(l.find(e => e.name === 'a.txt')!.mtime).toBeGreaterThan(Date.UTC(2020, 0, 1));
  });
  it('ツリーに広げる形 (readArchive)', async () => {
    const r = await readArchive(fileOf(SMALL, 'x.7z'), 'x.7z');
    const by = new Map(await Promise.all(r.files.map(async f => [f.customPath, td.decode(new Uint8Array(await f.arrayBuffer()))] as const)));
    expect(by.get('x.7z/a.txt')).toBe('hello 7z\n');
    expect(by.get('x.7z/写真/測点.txt')).toBe(LINE.repeat(50));
    expect(by.get('x.7z/empty.dat')).toBe('');
    expect(r.notes).toEqual([]);
  });
  it('壊れた書庫', async () => {
    const bad = SMALL.slice(); bad[40] ^= 0xFF; bad[41] ^= 0xFF;
    await expect((async () => { const l = await listArchive(fileOf(bad, 'b.7z'), '7z'); for (const e of l) if (e.data) await e.data(); })()).rejects.toThrow();
    await expect(sevenzList(SMALL.slice(0, 20))).rejects.toThrow(/7z/);
    await expect(sevenzList(new Uint8Array(10))).rejects.toThrow(/頭が違います/);
  });
});

// 7-Zip (7z) があるときだけ: 方式ごと (LZMA・LZMA2・PPMd・BZip2・Deflate・BCJ)、ソリッド、暗号化
const has7z = spawnSync('7z', ['i'], { stdio: 'ignore' }).status === 0;
describe.skipIf(!has7z)('7-Zip で作った書庫と突き合わせる', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qd7z-'));
  afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));
  const src = path.join(dir, 'src');
  fs.mkdirSync(path.join(src, 'sub'), { recursive: true });
  let x = 7; const noise = Buffer.alloc(300000).map(() => (x = (x * 1103515245 + 12345) >>> 0) >>> 24);
  const want = new Map<string, Buffer>([
    ['a.txt', Buffer.from(LINE.repeat(2000))], ['sub/noise.bin', noise],
    ['sub/prog.exe', Buffer.concat([Buffer.from('MZ'), Buffer.alloc(5000).map((_, i) => (i % 5 === 0 ? 0xE8 : i & 0xFF))])],
  ]);
  for (const [n, b] of want) fs.writeFileSync(path.join(src, n), b);
  const make = (name: string, args: string[]) => {
    const out = path.join(dir, name);
    const r = spawnSync('7z', ['a', '-t7z', ...args, out, '.'], { cwd: src });
    if (r.status !== 0) throw new Error(String(r.stderr));
    return new Uint8Array(fs.readFileSync(out));
  };
  const check = async (u8: Uint8Array) => {
    const r = await readArchive(fileOf(u8, 't.7z'), 't');
    expect(r.notes).toEqual([]);
    for (const [n, b] of want) {
      const f = r.files.find(f => f.customPath === 't/' + n)!;
      expect(Buffer.from(await f.arrayBuffer()).equals(b), n).toBe(true);
    }
  };
  for (const [name, args] of [
    ['lzma', ['-m0=lzma', '-ms=on']], ['lzma2', ['-m0=lzma2', '-mx=9', '-ms=on']], ['ppmd', ['-m0=ppmd', '-ms=off']],
    ['bzip2', ['-m0=bzip2']], ['deflate', ['-m0=deflate']], ['bcj', ['-mf=BCJ', '-m0=lzma2']], ['bcj2', ['-mf=BCJ2']], ['copy', ['-m0=copy']],
  ] as [string, string[]][]) it(name, async () => { await check(make(name + '.7z', args)); }, 30000);
  it('暗号化した中身は取り出せないと数える', async () => {
    const l = await listArchive(fileOf(make('enc.7z', ['-pqolede']), 'enc.7z'), '7z');
    expect(l.filter(e => !e.dir).every(e => e.bad && !e.data)).toBe(true);
  });
  it('目次まで暗号化したものは合言葉が要ると断る', async () => {
    await expect(sevenzList(make('he.7z', ['-pqolede', '-mhe=on']))).rejects.toThrow(/暗号化/);
  });
});
