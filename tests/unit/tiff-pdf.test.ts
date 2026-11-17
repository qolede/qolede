// 【追加 0.685】TIFF を PDF に包む (src/tiff/tiff-pdf.ts) の試験。
//   ・見本 (tests/fixtures/tiff-pdf/*.tif。tests/fixtures/tiff-pdf-make.py で作った) を包み、PDF の辞書と、
//     画像の流れのバイトが TIFF のストリップ・タイルのバイトそのままであることを確かめる。
//   ・包めないものは null。壊れたデータ (でたらめな書き換え) でも例外で止まらない。
//   ・PDFium で描いた画素と自前のデコーダーの画素の比べは、ブラウザーで tests/regress/tiff-pdf-smoke.mjs が行う。
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, test } from 'vitest';
import { TiffPdf, pdfRenderScale, wrapTiffPage, type TiffPdf as Wrapped } from '../../src/tiff/tiff-pdf';
import { listPages, pageInfo } from '../../src/tiff/tiff-decoder';

const dir = path.join(__dirname, '..', 'fixtures', 'tiff-pdf');
const load = (name: string) => { const b = fs.readFileSync(path.join(dir, name)); return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer; };
const latin1 = (u8: Uint8Array) => Buffer.from(u8).toString('latin1');

/** 包んだ PDF を読み、オブジェクト番号 → { dict, stream } にする (xref の位置も確かめる) */
function parsePdf(pdf: Uint8Array) {
  const s = latin1(pdf);
  expect(s.startsWith('%PDF-1.7\n')).toBe(true);
  const sx = Number(/startxref\n(\d+)\n%%EOF\n$/.exec(s)![1]);
  expect(s.slice(sx, sx + 4)).toBe('xref');
  const rows = s.slice(sx).split('\n').slice(3).filter(l => / n $/.test(l)).map(l => Number(l.slice(0, 10)));
  const objs = new Map<number, { dict: string; stream: Uint8Array | null }>();
  rows.forEach((at, i) => {
    const n = i + 1;
    expect(s.startsWith(n + ' 0 obj\n', at)).toBe(true);
    const body = at + (n + ' 0 obj\n').length;
    const st = s.indexOf('stream\n', body), end = s.indexOf('\nendobj\n', body);
    if (st >= 0 && st < end) {
      const dict = s.slice(body, st);
      const len = Number(/\/Length (\d+)/.exec(dict)![1]);
      const from = st + 7;
      expect(s.slice(from + len, from + len + 10)).toBe('\nendstream');
      objs.set(n, { dict, stream: pdf.subarray(from, from + len) });
    } else objs.set(n, { dict: s.slice(body, end), stream: null });
  });
  return objs;
}
/** TIFF の i 番目のストリップ・タイルのバイト */
function block(buf: ArrayBuffer, page: number, i: number) {
  const pg = listPages(buf)[page];
  const offs = pg.tags[324] || pg.tags[273], cnts = pg.tags[325] || pg.tags[279];
  return new Uint8Array(buf, offs[i], cnts[i]);
}
function images(w: Wrapped) {
  const objs = parsePdf(w.pdf);
  return [...objs.entries()].filter(([, o]) => /\/Subtype \/Image/.test(o.dict)).map(([, o]) => o);
}
// 【変更 0.910】見本 (tests/fixtures/tiff-pdf) はリポジトリに入れない。手元で作ってあるときだけ試す (無ければ飛ばす)。
const HAVE_FX = fs.existsSync(path.join(__dirname, '..', 'fixtures', 'tiff-pdf'));

describe.skipIf(!HAVE_FX)('包めるもの: 辞書とバイト列', () => {
  const cases: Array<[string, RegExp[], boolean?]> = [
    ['g4.tif', [/\/Filter \/CCITTFaxDecode/, /\/K -1 /, /\/Columns 77 \/Rows 45 /, /\/BlackIs1 false/, /\/ColorSpace \/DeviceGray/, /\/BitsPerComponent 1 /]],
    ['g4-black-is-zero.tif', [/\/K -1 /, /\/BlackIs1 true/]],
    ['g4-strips.tif', [/\/K -1 /, /\/Rows 8 /]],
    ['g3-1d.tif', [/\/K 0 /, /\/EncodedByteAlign false \/EndOfLine true/]],
    ['g3-2d.tif', [/\/K 4 /, /\/EndOfLine true/]],
    ['g3-2d-fill.tif', [/\/K 4 /, /\/EncodedByteAlign true \/EndOfLine true/]],
    ['mh.tif', [/\/K 0 /, /\/EncodedByteAlign true \/EndOfLine false \/EndOfBlock false/]],
    ['rgb-lzw.tif', [/\/Filter \/LZWDecode/, /\/ColorSpace \/DeviceRGB/, /\/BitsPerComponent 8 /]],
    ['rgb-lzw-pred.tif', [/\/Filter \/LZWDecode/, /\/DecodeParms << \/Predictor 2 \/Colors 3 \/BitsPerComponent 8 \/Columns 77 >>/]],
    ['gray-deflate.tif', [/\/Filter \/FlateDecode/, /\/ColorSpace \/DeviceGray/]],
    ['gray-deflate-pred.tif', [/\/Predictor 2 \/Colors 1 /]],
    ['gray-packbits.tif', [/\/Filter \/RunLengthDecode/]],
    ['gray-white-is-zero.tif', [/\/Decode \[1 0\]/]],
    ['rgb-none.tif', [/\/ColorSpace \/DeviceRGB/]],
    ['rgb-rows1.tif', [/\/Height 1 /]],
    ['rgb-none-rows1.tif', [/\/Height 1 /]],
    ['rgb-tiles.tif', [/\/Width 32 \/Height 16 /]],
    ['rgb-be-deflate.tif', [/\/Filter \/FlateDecode/]],
    ['rgb-jpeg.tif', [/\/Filter \/DCTDecode/, /\/ColorSpace \/DeviceRGB/]],
    ['cmyk-lzw.tif', [/\/ColorSpace \/DeviceCMYK/]],
    ['palette8-lzw.tif', [/\/ColorSpace \[\/Indexed \/DeviceRGB 255 <[0-9a-f]{1536}>\]/]],
    ['gray16-be-deflate.tif', [/\/BitsPerComponent 16 /]],
    ['gray16-le-none.tif', [/\/BitsPerComponent 16 /], true],
    ['rgb-bigtiff.tif', [/\/Filter \/LZWDecode/]],
    ['pages3.tif', [/\/Filter \/LZWDecode/]],
  ];
  for (const [name, want, changed] of cases) {
    test(name, () => {
      const buf = load(name);
      const w = wrapTiffPage(buf, 0);
      expect(w).not.toBeNull();
      if (!w) return;
      expect([w.width, w.height]).toEqual([77, 45]);
      const objs = parsePdf(w.pdf);
      expect(objs.get(3)!.dict).toContain('/MediaBox [0 0 77 45]');
      const ims = images(w);
      expect(ims.length).toBe(w.blocks);
      for (const re of want) expect(ims[0].dict).toMatch(re);
      if (!w.big && !changed) ims.forEach((im, i) => expect(Buffer.from(im.stream!).equals(Buffer.from(block(buf, 0, i)))).toBe(true));
      // 置き方: 部分ごとに q w 0 0 h x0 (H-y0-h) cm /Ii Do Q
      const content = latin1(objs.get(4)!.stream!);
      expect(content.split('\n').filter(Boolean).length).toBe(w.blocks);
      if (!w.big) {
        const pg = listPages(buf)[0];
        expect(pageInfo(w.tags, w.comp, w.photometric, w.bps, w.spp)).toEqual(pageInfo(pg.tags, w.comp, w.photometric, w.bps, w.spp));
      }
    });
  }
  test('ストリップとタイルの置き方', () => {
    const t = wrapTiffPage(load('rgb-tiles.tif'), 0)!;
    const c = latin1(parsePdf(t.pdf).get(4)!.stream!).trim().split('\n');
    expect(c.length).toBe(3 * 3);   // 幅 32・高さ 16 のタイル: 77/32 → 3 列、45/16 → 3 段
    expect(c[0]).toBe('q 32 0 0 16 0 29 cm /I0 Do Q');
    expect(c[4]).toBe('q 32 0 0 16 32 13 cm /I4 Do Q');
    expect(c[8]).toBe('q 32 0 0 16 64 -3 cm /I8 Do Q');   // 端のタイルは箱 (MediaBox) からはみ出して切られる
    const s = wrapTiffPage(load('g4-strips.tif'), 0)!;
    const d = latin1(parsePdf(s.pdf).get(4)!.stream!).trim().split('\n');
    expect(d.length).toBe(6);
    expect(d[0]).toBe('q 77 0 0 8 0 37 cm /I0 Do Q');
    expect(d[5]).toBe('q 77 0 0 5 0 0 cm /I5 Do Q');   // 最後のストリップは残りの 5 行
  });
  test('16 ビットのリトルエンディアンの無圧縮は、バイト順を入れ替えた写し', () => {
    const buf = load('gray16-le-none.tif');
    const im = images(wrapTiffPage(buf, 0)!)[0].stream!;
    const raw = block(buf, 0, 0);
    expect(im.length).toBe(raw.length);
    for (let i = 0; i < 64; i += 2) expect([im[i], im[i + 1]]).toEqual([raw[i + 1], raw[i]]);
  });
  test('複数ページ', () => {
    const buf = load('pages3.tif');
    const ws = [0, 1, 2].map(i => wrapTiffPage(buf, i)!);
    expect(ws.map(w => [w.pageCount, w.pageIndex, w.comp])).toEqual([[3, 0, 5], [3, 1, 8], [3, 2, 32773]]);
    expect(wrapTiffPage(buf, 9)!.pageIndex).toBe(2);   // 範囲の外は最後のページ (自前と同じ)
    ws.forEach((w, p) => images(w).forEach((im, i) => expect(Buffer.from(im.stream!).equals(Buffer.from(block(buf, p, i)))).toBe(true)));
  });
  test('BigTIFF は 64 ビットの位置を読み、普通の TIFF と同じ絵のバイト', () => {
    const big = wrapTiffPage(load('rgb-bigtiff.tif'), 0)!;
    const classic = wrapTiffPage(load('rgb-lzw.tif'), 0)!;
    expect(big.big).toBe(true);
    expect(TiffPdf.pages(load('rgb-bigtiff.tif')).pages.length).toBe(1);
    expect(images(big).map(i => Buffer.from(i.stream!).toString('hex'))).toEqual(images(classic).map(i => Buffer.from(i.stream!).toString('hex')));
  });
  test('向き (Orientation) は既定では付けず、orient で付ける', () => {
    const buf = load('rgb-orient6.tif');
    const plain = wrapTiffPage(buf, 0)!;
    expect([plain.width, plain.height]).toEqual([77, 45]);
    const o = wrapTiffPage(buf, 0, { orient: true })!;
    expect([o.width, o.height]).toEqual([45, 77]);
    const objs = parsePdf(o.pdf);
    expect(objs.get(3)!.dict).toContain('/MediaBox [0 0 45 77]');
    expect(latin1(objs.get(4)!.stream!).startsWith('q 0 -1 1 0 0 77 cm\n')).toBe(true);
    // 8 通りとも、左上 (0, H) と右下 (W, 0) が表示の箱の角に移る
    for (let n = 2; n <= 8; n++) {
      const [a, b, c, d, e, f] = TiffPdf._internal.orientMatrix(n, 77, 45)!;
      const box = n >= 5 ? [45, 77] : [77, 45];
      for (const [u, v] of [[0, 45], [77, 0], [0, 0], [77, 45]]) {
        const X = a * u + c * v + e, Y = b * u + d * v + f;
        expect([0, box[0]]).toContain(X);
        expect([0, box[1]]).toContain(Y);
      }
    }
  });
  test('縮めて描く倍率: 部分が画面で 4 画素より薄くならない', () => {
    const strip = (h: number) => ({ tiled: false, blockW: 1000, blockH: h });
    expect(pdfRenderScale(strip(1), 0.1)).toBe(1);        // 1 行ストリップは原寸で描いてから縮める
    expect(pdfRenderScale(strip(16), 0.1)).toBe(0.25);
    expect(pdfRenderScale(strip(8000), 0.02)).toBe(0.02);  // 1 枚のストリップはそのまま
    expect(pdfRenderScale({ tiled: true, blockW: 256, blockH: 128 }, 0.01)).toBe(4 / 128);
    expect(pdfRenderScale(strip(45), 1)).toBe(1);
    expect(wrapTiffPage(load('rgb-tiles.tif'), 0)).toMatchObject({ tiled: true, blockW: 32, blockH: 16 });
  });
  test('PackBits の 0x80 は抜く (PDF では終わりの印)', () => {
    const f = TiffPdf._internal.packBitsForPdf;
    const plain = new Uint8Array([2, 1, 2, 3, 0xFE, 9]);
    expect(f(plain)).toBe(plain);   // 無ければ写さない
    expect([...f(new Uint8Array([0x80, 2, 1, 2, 3, 0x80, 0xFE, 9, 0x80]))]).toEqual([2, 1, 2, 3, 0xFE, 9]);
  });
});

// ---- 小さな TIFF を組み立てる (包めない場合の試験用。リトルエンディアン、8 ビット灰色の無圧縮が土台) --------
function mkTiff(extra: Record<number, number[]> = {}, data = new Uint8Array(8 * 4).fill(7)) {
  const tags: Record<number, number[]> = { 256: [8], 257: [4], 258: [8], 259: [1], 262: [1], 273: [0], 277: [1], 278: [4], 279: [data.length], ...extra };
  const ids = Object.keys(tags).map(Number).sort((a, b) => a - b);
  const ifdAt = 8, dataAt = ifdAt + 2 + ids.length * 12 + 4;
  const extraAt = dataAt + data.length;
  const long: number[] = [];
  const u8 = new Uint8Array(extraAt + 4096);
  const dv = new DataView(u8.buffer);
  u8.set([0x49, 0x49, 42, 0]); dv.setUint32(4, ifdAt, true);
  dv.setUint16(ifdAt, ids.length, true);
  let ex = extraAt;
  ids.forEach((id, i) => {
    const e = ifdAt + 2 + i * 12, v = id === 273 && !extra[273] ? [dataAt] : tags[id];
    dv.setUint16(e, id, true); dv.setUint16(e + 2, 4, true); dv.setUint32(e + 4, v.length, true);
    if (v.length === 1) dv.setUint32(e + 8, v[0], true);
    else { dv.setUint32(e + 8, ex, true); v.forEach(x => { dv.setUint32(ex, x, true); ex += 4; }); }
  });
  long.length = 0;
  u8.set(data, dataAt);
  return u8.buffer.slice(0, Math.max(ex, extraAt)) as ArrayBuffer;
}

describe.skipIf(!HAVE_FX)('包めないものは null (自前のデコーダーに落とす)', () => {
  test('土台の小さな TIFF は包める', () => { expect(wrapTiffPage(mkTiff(), 0)).not.toBeNull(); });
  const nulls: Array<[string, Record<number, number[]>]> = [
    ['FillOrder 2', { 266: [2] }],
    ['面順次 (PlanarConfiguration 2) の RGB', { 277: [3], 258: [8, 8, 8], 262: [2], 284: [2] }],
    ['アルファ (ExtraSamples)', { 277: [2], 258: [8, 8], 338: [2] }],
    ['YCbCr の非 JPEG', { 277: [3], 258: [8, 8, 8], 262: [6] }],
    ['旧方式の JPEG (6)', { 259: [6] }],
    ['JPEGTables 付きの JPEG', { 259: [7], 347: [0xFF, 0xD8, 0xFF, 0xD9] }],
    ['未知の圧縮', { 259: [34712] }],
    ['Predictor 3 (浮動小数)', { 259: [8], 317: [3] }],
    ['無圧縮の Predictor 2', { 317: [2] }],
    ['BitsPerSample 12', { 258: [12] }],
    ['Lab', { 262: [8] }],
    ['インクが CMYK でない', { 277: [4], 258: [8, 8, 8, 8], 262: [5], 332: [2] }],
    ['ストリップの位置がファイルの外', { 273: [999999] }],
    ['ストリップの数が足りない', { 278: [1] }],
    ['CCITT なのに 8 ビット', { 259: [4] }],
    ['CCITT の非圧縮モード', { 259: [3], 258: [1], 292: [2] }],
    ['画素数が上限を超える', { 256: [20000], 257: [20000], 278: [20000] }],
  ];
  for (const [name, extra] of nulls) test(name, () => { expect(wrapTiffPage(mkTiff(extra), 0)).toBeNull(); });
  test('リトルエンディアンの 16 ビットで圧縮あり', () => { expect(wrapTiffPage(load('gray16-le-deflate.tif'), 0)).toBeNull(); });
  test('面順次・アルファ付きの見本', () => {
    expect(wrapTiffPage(load('rgb-planar.tif'), 0)).toBeNull();
    expect(wrapTiffPage(load('rgba-lzw.tif'), 0)).toBeNull();
  });
  test('古い形の LZW (先頭が 00 01)', () => {
    expect(wrapTiffPage(mkTiff({ 259: [5] }, new Uint8Array([0, 1, 2, 3])), 0)).toBeNull();
  });
  test('TIFF でないもの', () => {
    expect(wrapTiffPage(new ArrayBuffer(3), 0)).toBeNull();
    expect(wrapTiffPage(new TextEncoder().encode('%PDF-1.7 not a tiff').buffer as ArrayBuffer, 0)).toBeNull();
  });
});

describe.skipIf(!HAVE_FX)('【0.687】白黒の CCITT だけ、上限を上げられる (ccittPixels)', () => {
  test('2.8 億画素の G4 は、既定では包まず、ccittPixels で包む', () => {
    const buf = load('g4-huge.tif');
    expect(wrapTiffPage(buf, 0)).toBeNull();
    const w = wrapTiffPage(buf, 0, { ccittPixels: 1e9 });
    expect(w).not.toBeNull();
    expect(w && [w.width, w.height, w.ccitt]).toEqual([20000, 14000, true]);
    expect(wrapTiffPage(buf, 0, { ccittPixels: 2e8 })).toBeNull();   // 上げた上限も守る
  });
  test('【0.688】カラーは colorPixels で上げる', () => {
    const tiff = mkTiff({ 256: [20000], 257: [14000], 278: [1], 273: [], 279: [] });
    expect(wrapTiffPage(tiff, 0, { colorPixels: 1e9 })).toBeNull();   // ストリップの位置が無いので包めない (寸法の判定は通る)
    const buf = load('rgb-big-flat.tif');
    expect(wrapTiffPage(buf, 0)).not.toBeNull();                      // 3150 万画素は既定の上限 (1.2 億) の内
    expect(wrapTiffPage(buf, 0, { colorPixels: 1e7 })).not.toBeNull(); // 上限は TIFF_PIXELS より下げない
  });
  test('カラーは ccittPixels を渡しても上げない', () => {
    // 1.2 億画素を超える 8 ビット灰色 (中身は要らない: 寸法で断る)
    expect(wrapTiffPage(mkTiff({ 256: [20000], 257: [14000], 278: [14000] }), 0, { ccittPixels: 1e9 })).toBeNull();
  });
});

describe.skipIf(!HAVE_FX)('壊れたデータで止まらない', () => {
  // 決まった種の擬似乱数で、見本のバイトを書き換える (毎回同じ壊し方)
  let seed = 0x6090;
  const rnd = () => { seed = (seed * 1103515245 + 12345) >>> 0; return seed / 4294967296; };
  const names = HAVE_FX ? fs.readdirSync(dir).filter(n => n.endsWith('.tif')) : [];
  test('全見本 × 40 通りの書き換え・切り詰め', () => {
    let wrapped = 0, refused = 0;
    const t0 = Date.now();
    for (const name of names) {
      const orig = new Uint8Array(load(name));
      for (let k = 0; k < 40; k++) {
        const u8 = orig.slice(0, k % 5 === 4 ? Math.floor(orig.length * rnd()) : orig.length);
        const n = 1 + Math.floor(rnd() * 16);
        for (let j = 0; j < n && u8.length; j++) u8[Math.floor(rnd() * Math.min(u8.length, k % 2 ? 512 : u8.length))] = Math.floor(rnd() * 256);
        let r: Wrapped | null = null;
        try { r = wrapTiffPage(u8.buffer, Math.floor(rnd() * 3), { orient: !!(k & 1) }); }
        catch (e) { throw new Error(name + ' の ' + k + ' 回目で例外: ' + (e as Error).message); }
        if (r) { wrapped++; expect(r.pdf.length).toBeGreaterThan(100); } else refused++;
      }
    }
    expect(wrapped + refused).toBe(names.length * 40);
    expect(Date.now() - t0).toBeLessThan(20000);
  });
});
