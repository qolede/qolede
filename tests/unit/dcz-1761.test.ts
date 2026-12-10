// 【追加 0.1761】DynaCAD の図面の先頭近くの縮小画像 (8 ビットの DIB) を取り出す (大きな図面の一覧の縮小画像)
import { expect, test } from 'vitest';
import { dczThumbnail } from '../../src/cad-engine/dcz-thumb';
import { CAD_FILE_BYTES, CAD_FILE_MAX_BYTES, DCZ_EXPANDED_BYTES } from '../../src/common/limits';

/** 署名のあとに 3×2 画素・2 色の DIB (下から上) を置いたもの */
function sample(height: number) {
  const head = new TextEncoder().encode('DynaCAD21 Ver.1.00\r\n\x1a\0\x01\0\0\0図面\0\0\0\0');
  const bih = new Uint8Array(40), dv = new DataView(bih.buffer);
  dv.setUint32(0, 40, true); dv.setInt32(4, 3, true); dv.setInt32(8, height, true); dv.setUint16(12, 1, true); dv.setUint16(14, 8, true); dv.setUint32(32, 2, true);
  const pal = new Uint8Array([255, 255, 255, 0, 0, 0, 255, 0]);   // 0 = 白、1 = 赤 (B G R 0)
  const pix = new Uint8Array([1, 0, 0, 0, 0, 0, 0, 0]);         // 1 行 4 バイト (3 画素 + 詰め物)。ファイルの最初の行
  const out = new Uint8Array(head.length + 40 + pal.length + pix.length + 16);
  out.set(head); out.set(bih, head.length); out.set(pal, head.length + 40); out.set(pix, head.length + 48);
  return out;
}

test('下から上の DIB を上から下の RGBA にする', () => {
  const t = dczThumbnail(sample(2))!;
  expect([t.width, t.height]).toEqual([3, 2]);
  expect([...t.rgba.subarray(12, 16)]).toEqual([255, 0, 0, 255]);   // ファイルの最初の行は絵の一番下 (2 行目の左端)
  expect([...t.rgba.subarray(0, 4)]).toEqual([255, 255, 255, 255]);
});

test('高さが負なら上から下のまま', () => {
  const t = dczThumbnail(sample(-2))!;
  expect([...t.rgba.subarray(0, 4)]).toEqual([255, 0, 0, 255]);
});

test('DIB が無ければ null', () => {
  expect(dczThumbnail(new Uint8Array(4096))).toBeNull();
});

test('上限: 50 MB を超えたら「開く」、1 GB まで読む、dcz の本体は 2040 MB まで戻す', () => {
  expect(CAD_FILE_BYTES).toBe(50 * 1048576);
  expect(CAD_FILE_MAX_BYTES).toBe(1024 * 1048576);
  expect(DCZ_EXPANDED_BYTES).toBeGreaterThan(410287232);   // 17_進捗図 の本体の大きさ
});
