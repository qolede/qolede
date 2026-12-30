// @vitest-environment node
// 【追加 0.874】0.848 のレビュー (担当 D) の直しの試験: ZIP64 の位置が書庫の外 (D6)・壊れた TIFF のエラーの種類 (D7)・
// 極端に小さい RowsPerStrip で展開が終わらない (D8)・対応形式の一覧の検査 (D9)
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { describe, expect, test } from 'vitest';
import { ZipReader } from '../../src/common/archive/zip';
import { FormatError, UserError, errorKind } from '../../src/common/errors';
import { TiffDecoder } from '../../src/tiff/tiff-decoder';

describe('D6 ZIP64 の終端記録の位置が書庫の外', () => {
  // ZIP64 の位置の記録 (locator) が、書庫の外・末尾の近くを指す書庫
  function mk(z64pos: bigint) {
    const u8 = new Uint8Array(100 + 20 + 22), dv = new DataView(u8.buffer);
    const loc = 100, eocd = 120;
    dv.setUint32(loc, 0x07064b50, true); dv.setBigUint64(loc + 8, z64pos, true); dv.setUint32(loc + 16, 1, true);
    dv.setUint32(eocd, 0x06054b50, true); dv.setUint16(eocd + 8, 0xFFFF, true); dv.setUint16(eocd + 10, 0xFFFF, true); dv.setUint32(eocd + 12, 0xFFFFFFFF, true); dv.setUint32(eocd + 16, 0xFFFFFFFF, true);
    return u8;
  }
  for (const pos of [130n, 1n << 40n, 1n << 63n]) test('位置 ' + pos + ': Blob で読む側も、全体を読む側と同じ案内', async () => {
    const u8 = mk(pos);
    const a = (() => { try { ZipReader.listEntries(u8.buffer as ArrayBuffer); } catch (e) { return e as Error; } return null; })();
    const b = await ZipReader.listEntriesOfBlob(new Blob([u8])).then(() => null, (e: Error) => e);
    expect(a).toBeInstanceOf(UserError);
    expect(b).toBeInstanceOf(UserError);
    expect(b && b.message).toBe('ZIP64 の書庫は読めませんでした。');
    expect(b && b.message).toBe(a && a.message);
  });
});

/** 小さい TIFF (リトルエンディアン、IFD 1 つ)。entries は [タグ, 型, 数, 値]。data は 8 バイト目から置く */
function tiff(entries: [number, number, number, number][], data: Uint8Array, dataAt = 8) {
  const ifd = dataAt + data.length + (data.length & 1);
  const u8 = new Uint8Array(ifd + 2 + entries.length * 12 + 4), dv = new DataView(u8.buffer);
  u8[0] = 0x49; u8[1] = 0x49; dv.setUint16(2, 42, true); dv.setUint32(4, ifd, true);
  u8.set(data, dataAt);
  dv.setUint16(ifd, entries.length, true);
  entries.forEach(([tag, type, count, value], i) => {
    const e = ifd + 2 + i * 12;
    dv.setUint16(e, tag, true); dv.setUint16(e + 2, type, true); dv.setUint32(e + 4, count, true);
    if (type === 3 && count === 1) dv.setUint16(e + 8, value, true); else dv.setUint32(e + 8, value, true);
  });
  return u8.buffer as ArrayBuffer;
}
const decodeErr = (ab: ArrayBuffer) => TiffDecoder.decode(ab, 0).then(() => null, (e: Error) => e);
/** 4×2 画素・8 ビットの灰色。comp は圧縮方式、data は 1 つだけのストリップ */
const gray = (comp: number, data: Uint8Array, more: [number, number, number, number][] = []) => {
  const base: [number, number, number, number][] = [[256, 4, 1, 4], [257, 4, 1, 2], [258, 3, 1, 8], [259, 3, 1, comp], [262, 3, 1, 1], [273, 4, 1, 8], [277, 3, 1, 1], [278, 4, 1, 2], [279, 4, 1, data.length]];
  const m = new Map(base.map(e => [e[0], e]));
  for (const e of more) m.set(e[0], e);
  return tiff(Array.from(m.values()).sort((a, b) => a[0] - b[0]), data);
};

describe('D7 壊れた TIFF は「ファイルの壊れ」として伝える', () => {
  test('Deflate のデータが先頭から壊れている', async () => {
    const e = await decodeErr(gray(8, new Uint8Array(24).fill(0xFF)));
    expect(e).toBeInstanceOf(FormatError);
    expect(e && e.message).toBe('Deflate 圧縮のデータが壊れているため、展開できませんでした。');
    expect(errorKind(e)).toBe('format');
  });
  test('正しい Deflate は今までどおり読める', async () => {
    const zlib = await import('node:zlib');
    const r = await TiffDecoder.decode(gray(8, new Uint8Array(zlib.deflateSync(Buffer.from([0, 64, 128, 255, 255, 128, 64, 0])))), 0);
    expect([r.width, r.height, r.rgba[0], r.rgba[4], r.rgba[12]]).toEqual([4, 2, 0, 64, 255]);
  });
  test('中の JPEG の寸法が TIFF の寸法と合わない', async () => {
    // SOI + SOF0 (高さ 4000・幅 4000) だけの JPEG
    const j = new Uint8Array([0xFF, 0xD8, 0xFF, 0xC0, 0x00, 0x0B, 8, 0x0F, 0xA0, 0x0F, 0xA0, 1, 1, 0x11, 0, 0xFF, 0xD9, 0, 0, 0]);
    const e = await decodeErr(gray(7, j));
    expect(e).toBeInstanceOf(FormatError);
    expect(e && e.message).toContain('JPEG の寸法 (4000×4000) が TIFF の寸法と合いません。');
  });
});

describe('D8 極端に小さい RowsPerStrip・タイルの大きさ', () => {
  // 型 12 (DOUBLE) の値は、ファイルの中の 8 バイト。5e-312 (非正規化数) を置く
  const tiny = () => { const d = new Uint8Array(16); new DataView(d.buffer).setFloat64(8, 5e-312, true); return d; };
  test('RowsPerStrip が 5e-312: 展開が終わらないのでなく、すぐに断る', async () => {
    const e = await decodeErr(gray(1, tiny(), [[278, 12, 1, 16], [279, 4, 1, 8]]));
    expect(e).toBeInstanceOf(FormatError);
    expect(e && e.message).toContain('RowsPerStrip の値');
  });
  test('タイルの高さが 5e-312 も断る', async () => {
    const e = await decodeErr(gray(1, tiny(), [[322, 4, 1, 4], [323, 12, 1, 16], [324, 4, 1, 8], [325, 4, 1, 8]]));
    expect(e).toBeInstanceOf(FormatError);
    expect(e && e.message).toContain('タイルの大きさ');
  });
  test('ふつうの RowsPerStrip (画像の高さより大きい値・無し) は今までどおり', async () => {
    const d = new Uint8Array([0, 64, 128, 255, 255, 128, 64, 0]);
    for (const more of [[[278, 4, 1, 0xFFFFFFFF]], [[278, 4, 1, 0]]] as [number, number, number, number][][]) {
      const r = await TiffDecoder.decode(gray(1, d, more), 0);
      expect([r.width, r.height, r.rgba[4], r.rgba[16]]).toEqual([4, 2, 64, 255]);
    }
  });
});

describe('D9 対応形式の一覧の検査', () => {
  const root = path.resolve(__dirname, '../..');
  test('verify.mjs が format-catalog.mjs --check を呼ぶ', () => {
    expect(fs.readFileSync(path.join(root, 'tools/verify.mjs'), 'utf8')).toMatch(/'tools\/format-catalog\.mjs', '--check'/);
  });
  test('正本 (md) と画面のデータが合っている', () => {
    const r = spawnSync(process.execPath, ['tools/format-catalog.mjs', '--check'], { cwd: root, encoding: 'utf8' });
    expect(r.status, (r.stdout || '') + (r.stderr || '')).toBe(0);
  });
});
