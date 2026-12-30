// @vitest-environment happy-dom
// 【追加 0.4941】速さのレビュー 8 巡目 1 回目: イメージ・tar の小さな読みを塊でまとめる (R1・R2)、書庫の小さな中身は切り出さずに写す (R3)
import { describe, expect, it } from 'vitest';
import { readArchive, readDeliveryArchive, listArchive } from '../../src/common/archive/archive';
import { discReader } from '../../src/common/archive/disc-image';
import { ZipDelivery } from '../../src/common/delivery/zip-delivery';
import { ARCHIVE_COPY_BYTES, DISC_READ_CHUNK } from '../../src/common/limits';
// @ts-ignore 試験用の書庫を作る道具 (.mjs)
import { buildTar } from '../fixtures/lzh-make.mjs';
// @ts-ignore
import { buildZip } from '../fixtures/zip-make.mjs';

const td = new TextDecoder();
/** blob.slice を数える File */
function counted(b: Uint8Array, name: string) {
  const f = new File([b as BlobPart], name, { lastModified: 1 });
  const n = { slices: 0 };
  const orig = f.slice.bind(f);
  (f as any).slice = (...a: any[]) => { n.slices++; return orig(...a); };
  return { f, n };
}
const fill = (len: number, c: number) => new Uint8Array(len).fill(c);

describe('R1 discReader: 小さな読みを 64 KB の塊でまとめる', () => {
  const data = new Uint8Array(3 * DISC_READ_CHUNK).map((_, i) => i * 7);
  it('同じ塊の中の読みは 1 回の切り出しで済む', async () => {
    const { f, n } = counted(data, 'x.iso');
    const read = discReader(f);
    for (let i = 0; i < 32; i++) {
      const u = await read(i * 2048, 2048);
      expect(u[5]).toBe(data[i * 2048 + 5]);
    }
    expect(n.slices).toBe(1);
  });
  it('塊をまたぐ読み・大きな読みはそのまま読む。範囲の外は断る', async () => {
    const { f, n } = counted(data, 'x.iso');
    const read = discReader(f);
    const u = await read(DISC_READ_CHUNK - 10, 20);
    expect([...u]).toEqual([...data.subarray(DISC_READ_CHUNK - 10, DISC_READ_CHUNK + 10)]);
    const big = await read(0, 2 * DISC_READ_CHUNK);
    expect(big.length).toBe(2 * DISC_READ_CHUNK);
    expect(n.slices).toBe(2);
    await expect(read(data.length - 1, 2)).rejects.toThrow(/範囲の外/);
  });
  it('覚える塊の数を超えたら古いものから忘れる', async () => {
    const { f, n } = counted(data, 'x.iso');
    const read = discReader(f, 1024, 2);
    await read(0, 10); await read(1024, 10); await read(2048, 10);   // 3 つ目で最初の塊を忘れる
    await read(1024, 10); await read(2048, 10);
    expect(n.slices).toBe(3);
    await read(0, 10);
    expect(n.slices).toBe(4);
  });
});

describe('R2・R3 tar: 頭をまとめて読み、小さな中身は写す', () => {
  const entries = [{ name: 'PRODUCT/INDEX_C.XML', data: Buffer.from('<x/>') }];
  for (let i = 0; i < 300; i++) entries.push({ name: 'PRODUCT/PHOTO/P' + String(i).padStart(4, '0') + '.JPG', data: Buffer.from('jpeg' + i) });
  entries.push({ name: 'PRODUCT/BIG.BIN', data: Buffer.from(fill(ARCHIVE_COPY_BYTES + 1, 0x41)) });
  const tar = buildTar(entries);
  it('目次: 300 件の頭を数回の切り出しで読む', async () => {
    const { f, n } = counted(tar, 'a.tar');
    const l = await listArchive(f, 'tar');
    expect(l.length).toBe(302);
    expect(n.slices).toBeLessThan(40);   // 0.4843 までは 1 件ずつ (302 回)
  });
  it('成果品として開く: 中身は同じ、小さなものは切り出さない', async () => {
    const { f, n } = counted(tar, '成果品.tar');
    const r = await readDeliveryArchive(f);
    expect(r.files.length).toBe(302);
    const byPath = new Map(r.files.map(x => [(x as any).customPath, x]));
    expect(td.decode(await byPath.get('成果品/PHOTO/P0123.JPG')!.arrayBuffer())).toBe('jpeg123');
    const big = new Uint8Array(await byPath.get('成果品/BIG.BIN')!.arrayBuffer());
    expect(big.length).toBe(ARCHIVE_COPY_BYTES + 1);
    expect(big[ARCHIVE_COPY_BYTES]).toBe(0x41);
    expect(n.slices).toBeLessThan(60);   // 0.4940 までは目次 302 回 + 中身 302 回
  });
  it('フォルダの中の tar を広げるときも同じ中身', async () => {
    const r = await readArchive(new File([tar as BlobPart], 'a.tar'), 'X/a.tar');
    const p = r.files.find(x => (x as any).customPath === 'X/a.tar/PRODUCT/PHOTO/P0007.JPG')!;
    expect(td.decode(await p.arrayBuffer())).toBe('jpeg7');
  });
});

describe('R3 ZIP の無圧縮の中身: 小さなものは写し、大きなものは切り出す', () => {
  it('中身は同じ', async () => {
    const zip = buildZip([
      { name: 'PRODUCT/INDEX_C.XML', data: Buffer.from('<x/>'), method: 0 },
      { name: 'PRODUCT/BIG.BIN', data: Buffer.from(fill(ARCHIVE_COPY_BYTES + 5, 0x42)), method: 0 },
    ]);
    const { f } = counted(new Uint8Array(zip), 'z.zip');
    const r = await ZipDelivery.read(f, () => {}, {});
    const by = new Map(r.files.map(x => [x.name, x]));
    expect(td.decode(await by.get('INDEX_C.XML')!.arrayBuffer())).toBe('<x/>');
    const big = new Uint8Array(await by.get('BIG.BIN')!.arrayBuffer());
    expect(big.length).toBe(ARCHIVE_COPY_BYTES + 5);
    expect(big[ARCHIVE_COPY_BYTES + 4]).toBe(0x42);
  });
});
