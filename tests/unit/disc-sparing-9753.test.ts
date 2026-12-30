// 【追加 0.9753】UDF のスペアリング (書き換えた CD-RW・DVD-RW で、傷んだ所を予備の場所に付け替える) の表を読むこと。
// 0.4843〜0.9752 は表の識別子を「UDF Sparing Table」(頭の * が無い 17 文字) と比べていて表を読まず、付け替えたブロックを元の場所から読んでいた。
// 見本 MK_CDRW201 (パケット 32 ブロック、表は区画 160 と 19968、ファイルは無い) の根のフォルダの File Entry のあるパケットを予備の場所 (区画 288) に移し、
// 表に付け替えを書いて、前と同じく壊れ無しで読めるか (表を読まなければ根が読めず壊れ 1) を確かめる
import zlib from 'node:zlib';
import { describe, expect, test, vi } from 'vitest';
import { discList } from '../../src/common/archive/disc-image';
// @ts-ignore 試験の見本 (.mjs)
import * as D from '../fixtures/disc-images.mjs';

const S = 2048;
const img = () => new Uint8Array(zlib.gunzipSync(Buffer.from((D as Record<string, string>).MK_CDRW201, 'base64')));
const content = async (b: Uint8Array, it: { extents?: { off: number; len: number; zero?: boolean }[]; inline?: Uint8Array }) => {
  if (it.inline) return Array.from(it.inline);
  const out: number[] = [];
  for (const e of it.extents || []) out.push(...(e.zero ? new Array(e.len).fill(0) : Array.from(b.subarray(e.off, e.off + e.len))));
  return out;
};

describe('UDF のスペアリングの表', () => {
  test('付け替えたパケットを予備の場所から読む', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const a = img();
    const before = await discList(new Blob([a as BlobPart]), 1000);
    expect(before.broken).toBe(0);
    // パーティションの頭は区画 1312。根のフォルダの File Entry のある区画 1408 = 論理ブロック 96 のパケット (96〜127) を区画 288〜319 に移す
    const b = img();
    expect(b[1408 * S] | (b[1408 * S + 1] << 8)).toBe(266);   // Extended File Entry
    b.copyWithin(288 * S, 1408 * S, 1440 * S);
    b.fill(0, 1408 * S, 1440 * S);
    for (const t of [160, 19968]) {
      const dv = new DataView(b.buffer, t * S);
      expect(new TextDecoder('latin1').decode(b.subarray(t * S + 17, t * S + 35))).toBe('*UDF Sparing Table');
      dv.setUint32(56, 96, true);   // 1 つ目の項目: 元の場所 (パケットの頭の論理ブロック) 96 → 予備の区画 288
      dv.setUint32(60, 288, true);
    }
    const after = await discList(new Blob([b as BlobPart]), 1000);
    expect(after.broken).toBe(0);
    expect(after.items.map(x => [x.name, x.dir, x.size, x.bad])).toStrictEqual(before.items.map(x => [x.name, x.dir, x.size, x.bad]));
    for (let i = 0; i < before.items.length; i++) {
      const x = before.items[i], y = after.items[i];
      if (!x.dir) expect(await content(b, y), x.name).toStrictEqual(await content(a, x));
    }
    // 表を読まなければ (0.9752 まで) 移した File Entry を元の空の場所から読み、壊れとして数える
    const c = b.slice();
    for (const t of [160, 19968]) new DataView(c.buffer, t * S).setUint32(56, 0xFFFFFFFF, true);
    expect((await discList(new Blob([c as BlobPart]), 1000)).broken).toBe(1);
    vi.restoreAllMocks();
  });
});
