// 【追加 0.4401】DWG・DXF に入っている縮小画像を取り出す (一覧で先に出す・50 MB を超える図面)。
//   見本は QD_LIBREDWG_TESTDATA (LibreDWG の test/test-data) があれば数える
import fs from 'node:fs';
import path from 'node:path';
import { expect, test } from 'vitest';
import { cadThumbForList, dibToRgba, dwgThumbAddress, dwgThumbPick, dxfThumbFromTail, readDwgThumb, readDxfThumb, readEmbeddedCadThumb } from '../../src/cad-engine/common/thumb';

const SENT = [0x1F, 0x25, 0x6D, 0x07, 0xD4, 0x36, 0x28, 0x28, 0x9D, 0x57, 0xCA, 0x3F, 0x9D, 0x44, 0x10, 0x2B];

/** 3×2 画素・8 ビット・2 色 (0 = 地、1 = 線) の DIB。下から上 */
function dib(bg: [number, number, number], ink: [number, number, number]) {
  const b = new Uint8Array(40 + 8 + 8), dv = new DataView(b.buffer);
  dv.setUint32(0, 40, true); dv.setInt32(4, 3, true); dv.setInt32(8, 2, true); dv.setUint16(12, 1, true); dv.setUint16(14, 8, true); dv.setUint32(32, 2, true);
  b.set([bg[2], bg[1], bg[0], 0, ink[2], ink[1], ink[0], 0], 40);
  b.set([1, 0, 0, 0, 0, 0, 0, 0], 48);   // ファイルの最初の行 = 絵の一番下。左端だけ線
  return b;
}

/** 頭 (種類 1) と BMP (種類 2) を持つ DWG の形 */
function dwg(ver: string, img: Uint8Array, code = 2) {
  const addr = 0x40, dirLen = 21 + 9 * 2, start = addr + dirLen + 80;
  const u8 = new Uint8Array(start + img.length), dv = new DataView(u8.buffer);
  u8.set([...ver].map(c => c.charCodeAt(0)));
  dv.setUint32(13, addr, true);
  u8.set(SENT, addr);
  u8[addr + 20] = 2;
  u8[addr + 21] = 1; dv.setUint32(addr + 22, addr + dirLen, true); dv.setUint32(addr + 26, 80, true);
  u8[addr + 30] = code; dv.setUint32(addr + 31, start, true); dv.setUint32(addr + 35, img.length, true);
  u8.set(img, start);
  return u8;
}
const reader = (u8: Uint8Array) => async (s: number, e: number) => u8.slice(s, e);

test('DWG: 0x0D の位置から BMP を取り出し、下から上の行を上から下にする', async () => {
  const u8 = dwg('AC1018', dib([255, 255, 255], [255, 0, 0]));
  expect(dwgThumbAddress(u8)).toBe(0x40);
  const raw = (await readDwgThumb(reader(u8), u8.length))!;
  expect(raw.kind).toBe('dib');
  const t = dibToRgba(raw.bytes)!;
  expect([t.width, t.height]).toEqual([3, 2]);
  expect([...t.rgba.subarray(12, 16)]).toEqual([255, 0, 0, 255]);   // 2 行目の左端
  expect([...t.rgba.subarray(0, 4)]).toEqual([255, 255, 255, 255]);
});

test('DWG: R12 以前・印の違うもの・範囲の外は読まない', async () => {
  const u8 = dwg('AC1009', dib([0, 0, 0], [255, 255, 255]));
  expect(dwgThumbAddress(u8)).toBeNull();
  const bad = dwg('AC1015', dib([0, 0, 0], [255, 255, 255]));
  bad[0x40] = 0;
  expect(await readDwgThumb(reader(bad), bad.length)).toBeNull();
  const cut = dwg('AC1015', dib([0, 0, 0], [255, 255, 255]));
  expect(dwgThumbPick(cut.subarray(0x40), cut.length - 10)).toBeNull();   // 画像がファイルの外に出る
});

test('DWG: PNG (種類 6) は PNG のまま返す', async () => {
  // 【変更 0.4461】頭の IHDR (幅・高さ 1) も入れる (幅・高さを見るようになった)
  const png = new Uint8Array(40); png.set([0x89, 0x50, 0x4E, 0x47, 13, 10, 26, 10, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, 0, 0, 0, 1, 0, 0, 0, 1]);
  const u8 = dwg('AC1032', png, 6);
  const raw = (await readDwgThumb(reader(u8), u8.length))!;
  expect(raw.kind).toBe('png');
  expect(raw.bytes.length).toBe(40);
});

/** 文字の DXF の最後の方 */
function dxfText(img: Uint8Array) {
  const hex = [...img].map(b => b.toString(16).toUpperCase().padStart(2, '0')).join('');
  const lines = ['  0', 'SECTION', '  2', 'THUMBNAILIMAGE', ' 90', String(img.length)];
  for (let i = 0; i < hex.length; i += 40) lines.push('310', hex.slice(i, i + 40));
  lines.push('  0', 'ENDSEC', '  0', 'EOF', '');
  return new TextEncoder().encode('  0\r\nSECTION\r\n  2\r\nHEADER\r\n  0\r\nENDSEC\r\n' + lines.join('\r\n'));
}
/** 2 進の DXF (R13 以降、群コード 2 バイト) */
function dxfBinary(img: Uint8Array) {
  const parts: number[] = [...new TextEncoder().encode('AutoCAD Binary DXF\r\n\x1a\0')];
  const code = (c: number) => parts.push(c & 255, c >> 8), str = (s: string) => parts.push(...new TextEncoder().encode(s), 0);
  code(0); str('SECTION'); code(2); str('THUMBNAILIMAGE'); code(90); parts.push(img.length & 255, (img.length >> 8) & 255, 0, 0);
  for (let i = 0; i < img.length; i += 20) { const s = img.subarray(i, i + 20); code(310); parts.push(s.length, ...s); }
  code(0); str('ENDSEC'); code(0); str('EOF');
  return new Uint8Array(parts);
}

test('DXF: THUMBNAILIMAGE の節の 16 進・2 進を DIB にする', async () => {
  const img = dib([255, 255, 255], [0, 0, 255]);
  for (const u8 of [dxfText(img), dxfBinary(img)]) {
    const raw = (await readDxfThumb(reader(u8), u8.length))!;
    expect(raw.kind).toBe('dib');
    expect([...raw.bytes]).toEqual([...img]);
  }
  expect(dxfThumbFromTail(new TextEncoder().encode('  0\nEOF\n'), false)).toBeNull();
});

test('DXF: BMP のファイルの頭 (BM) があれば外す', () => {
  const img = dib([255, 255, 255], [0, 0, 255]), bm = new Uint8Array(14 + img.length);
  bm.set([0x42, 0x4D]); bm.set(img, 14);
  expect([...dxfThumbFromTail(dxfText(bm), false)!.bytes]).toEqual([...img]);
});

test('DIB: 1 ビットと 24 ビット', () => {
  const one = new Uint8Array(40 + 8 + 4), dv = new DataView(one.buffer);
  dv.setUint32(0, 40, true); dv.setInt32(4, 2, true); dv.setInt32(8, -1, true); dv.setUint16(12, 1, true); dv.setUint16(14, 1, true);
  one.set([0, 0, 0, 0, 255, 255, 255, 0], 40); one[48] = 0b01000000;   // 2 画素目が 1 (白)
  expect([...dibToRgba(one)!.rgba]).toEqual([0, 0, 0, 255, 255, 255, 255, 255]);
  const t24 = new Uint8Array(40 + 4), d2 = new DataView(t24.buffer);
  d2.setUint32(0, 40, true); d2.setInt32(4, 1, true); d2.setInt32(8, 1, true); d2.setUint16(12, 1, true); d2.setUint16(14, 24, true);
  t24.set([10, 20, 30], 40);   // B G R
  expect([...dibToRgba(t24)!.rgba]).toEqual([30, 20, 10, 255]);
  d2.setUint32(16, 1, true);   // RLE8 は読まない
  expect(dibToRgba(t24)).toBeNull();
});

test('一覧の地: 暗い地は白に、白い線は黒に。1 色だけなら使わない', () => {
  const t = dibToRgba(dib([33, 40, 48], [255, 255, 255]))!;
  const u = cadThumbForList(t)!;
  expect([...u.rgba.subarray(0, 4)]).toEqual([255, 255, 255, 255]);
  expect([...u.rgba.subarray(12, 16)]).toEqual([0, 0, 0, 255]);
  const red = cadThumbForList(dibToRgba(dib([0, 0, 0], [255, 0, 0]))!)!;
  expect([...red.rgba.subarray(12, 16)]).toEqual([255, 0, 0, 255]);   // 色の付いた線はそのまま
  const white = dibToRgba(dib([255, 255, 255], [0, 0, 0]))!;
  expect(cadThumbForList(white)).toBe(white);   // 明るい地はそのまま
  expect(cadThumbForList(dibToRgba(dib([7, 7, 7], [7, 7, 7]))!)).toBeNull();
});

test('ファイル名で DWG・DXF・DynaCAD を選ぶ', async () => {
  const u8 = dwg('AC1024', dib([33, 40, 48], [255, 255, 255]));
  const f = new File([u8], 'a.DWG');
  const t = (await readEmbeddedCadThumb(f, async () => null))!;
  expect([t.width, t.height]).toEqual([3, 2]);
  expect(await readEmbeddedCadThumb(new File([u8], 'a.sfc'), async () => null)).toBeNull();
});

const dir = process.env.QD_LIBREDWG_TESTDATA || '';
test.skipIf(!dir || !fs.existsSync(dir))('LibreDWG の見本: R13 以降の AutoCAD の DWG は画像を読める', async () => {
  const files: string[] = [];
  const walk = (d: string) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) walk(p); else if (/\.dwg$/i.test(e.name)) files.push(p); } };
  walk(dir);
  let withImg = 0, r13 = 0;
  for (const p of files) {
    const u8 = new Uint8Array(fs.readFileSync(p));
    if (dwgThumbAddress(u8) == null) continue;
    r13++;
    const raw = await readDwgThumb(reader(u8), u8.length);
    if (!raw) continue;
    withImg++;
    if (raw.kind === 'dib') expect(dibToRgba(raw.bytes), p).not.toBeNull();
  }
  expect(withImg).toBeGreaterThan(r13 * 0.7);
});
