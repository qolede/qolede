// @vitest-environment happy-dom
// 【追加 0.4981】誤り・安定性のレビュー 8 巡目 1 回目: 大きさの壊れた UDF のファイル (S1)・複数の範囲のファイルと件数の上限 (S2)・7z/RAR の部品を放す (S3)
import { describe, expect, it, vi } from 'vitest';
import zlib from 'node:zlib';
import { listArchive, readDeliveryArchive } from '../../src/common/archive/archive';
import { discList } from '../../src/common/archive/disc-image';
import '../../src/common/wasm/rar-pack';
import { rarExtract, rarList } from '../../src/common/archive/rar';
import { ARCHIVE_WASM_KEEP_BYTES } from '../../src/common/limits';
// @ts-ignore 試験の見本 (.mjs)
import * as D from '../fixtures/disc-images.mjs';
// @ts-ignore
import { buildRar4 } from '../fixtures/rar-make.mjs';

const img = (k: string) => new Uint8Array(zlib.gunzipSync(Buffer.from((D as Record<string, string>)[k], 'base64')));
const fileOf = (b: Uint8Array, name: string) => new File([b as BlobPart], name, { lastModified: 1 });

/** UDF のイメージの写真の File Entry の大きさを書き換える (札の検査和も直す) */
function patchSize(b: Uint8Array, size: bigint): Uint8Array {
  const u = b.slice(), dv = new DataView(u.buffer);
  for (let o = 0; o + 2048 <= u.length; o += 2048) {
    const tag = u[o] | (u[o + 1] << 8);
    if ((tag !== 261 && tag !== 266) || u[o + 27] !== 5 || dv.getBigUint64(o + 56, true) < 1000n) continue;
    dv.setBigUint64(o + 56, size, true);
    let s = 0;
    for (let i = 0; i < 16; i++) if (i !== 4) s += u[o + i];
    u[o + 4] = s & 255;
  }
  return u;
}

describe('S1 大きさの壊れた UDF のファイル', () => {
  it('記録されていない所がイメージより大きいものは「大きさが壊れている」とし、ほかは開く', async () => {
    const b = patchSize(img('PY_UDFONLY'), 3000000000n);
    const l = await listArchive(fileOf(b, 'bad.iso'), 'iso');
    const jpg = l.find(e => e.name.endsWith('測点1.jpg'))!;
    expect(jpg.bad).toBe('大きさが壊れている');
    const r = await readDeliveryArchive(fileOf(b, 'bad2.iso'));   // 0.4980 までは 3 GB の 0 の配列を取ろうとして全体が開けなかった
    expect(r.files.map(f => f.name)).toEqual(['INDEX_C.XML']);
    expect(r.notes.join()).toMatch(/大きさが壊れている/);
  });
  it('イメージより小さい分の 0 埋めは開ける (大きな配列を取らない)', async () => {
    const orig = img('PY_UDFONLY');
    const b = patchSize(orig, BigInt(orig.length - 100));
    const l = await listArchive(fileOf(b, 'z.iso'), 'iso');
    const jpg = l.find(e => e.name.endsWith('測点1.jpg'))!;
    expect(jpg.bad).toBeUndefined();
    expect(jpg.part!().size).toBe(orig.length - 100);
  });
});

describe('S2 複数の範囲に分けたファイルと件数の上限', () => {
  it('上限を超えた分は 1 件として数える (続きのレコードを別に数えない)', async () => {
    const r = await discList(new Blob([img('LA_MULTI') as BlobPart]), 0);
    expect(r.items.length).toBe(0);
    expect(r.omitted).toBe(1);
  });
});

describe('S3 7z・RAR の部品は大きくなったら放す', () => {
  it('大きな RAR の後は部品を作り直す (小さなものは使い回す)', async () => {
    const asc = (s: string) => Array.from(s, c => c.charCodeAt(0));
    const small = buildRar4([{ name: asc('a.txt'), data: Buffer.from('abc') }]);
    const spy = vi.spyOn(WebAssembly, 'instantiate');
    try {
      await rarList(small);
      await rarList(small);
      const n0 = spy.mock.calls.length;
      expect(n0).toBeLessThanOrEqual(1);   // 小さなものは使い回す
      const big = buildRar4([{ name: asc('b.bin'), data: new Uint8Array(ARCHIVE_WASM_KEEP_BYTES + (4 << 20)).fill(9) }]);
      const out = await rarExtract(big, 1 << 30, 1 << 30);
      expect(out[0].data.length).toBe(ARCHIVE_WASM_KEEP_BYTES + (4 << 20));
      const n1 = spy.mock.calls.length;
      await rarList(small);
      expect(spy.mock.calls.length).toBe(n1 + 1);   // 放したので起こし直した
    } finally { spy.mockRestore(); }
  }, 60000);
});
