// @vitest-environment node
// 【追加 0.7591】縮小版 (概観。GDAL・COG の overview、SubIFDs) を縮小画像と間引きに使う所と、ストリップ・タイルが複数の JPEG
// (JPEGTables つき。GDAL が書く航空写真など) を PDF に包む所の試験。見本はここで組み立てる (リポジトリに見本の TIFF は入れない)。
// JPEG の画素は Node では展開できないので、包んだ PDF の作り (表を前に置いたか・大きさを SOF から取ったか) だけを見る
// (画素は Chrome の PDFium で GDAL の読みと照らし、差 0 だった。reports の md)。
import { describe, expect, test } from 'vitest';
import { listPages, pickOverview, jpegWithTables, TiffDecoder } from '../../src/tiff/tiff-decoder';
import { wrapTiffPage } from '../../src/tiff/tiff-pdf';

type Tag = [number, number, number[]];
const TSIZE: Record<number, number> = { 1: 1, 3: 2, 4: 4, 7: 1 };
function valBytes(type: number, vals: number[]) {
  const out: number[] = [];
  for (const v of vals) for (let i = 0; i < TSIZE[type]; i++) out.push(Math.floor(v / 2 ** (8 * i)) & 255);
  return out;
}
/** 小さな TIFF (リトルエンディアン)。ifds は IFD の鎖の順。tile が真ならデータの位置を 324・325 に書く */
function makeTiff(ifds: { tags: Tag[]; data: Uint8Array[]; tile?: boolean }[]) {
  const chunks: number[] = [0x49, 0x49, 42, 0, 0, 0, 0, 0];
  const u32 = (v: number) => [v & 255, (v >> 8) & 255, (v >> 16) & 255, (v >>> 24) & 255];
  const setU32 = (at: number, v: number) => { u32(v).forEach((b, i) => { chunks[at + i] = b; }); };
  let prevNext = 4;
  const ifdAt: number[] = [];
  for (const ifd of ifds) {
    const offs: number[] = [];
    for (const d of ifd.data) { offs.push(chunks.length); d.forEach(b => chunks.push(b)); if (chunks.length & 1) chunks.push(0); }
    const [oTag, cTag] = ifd.tile ? [324, 325] : [273, 279];
    const tags: Tag[] = ifd.tags.filter(t => t[0] !== oTag && t[0] !== cTag);
    tags.push([oTag, 4, offs], [cTag, 4, ifd.data.map(d => d.length)]);
    tags.sort((a, b) => a[0] - b[0]);
    const where: number[] = [];
    for (const [, type, vals] of tags) {
      const bytes = valBytes(type, vals);
      if (bytes.length > 4) { where.push(chunks.length); bytes.forEach(b => chunks.push(b)); if (chunks.length & 1) chunks.push(0); } else where.push(-1);
    }
    const at = chunks.length;
    ifdAt.push(at);
    setU32(prevNext, at);
    chunks.push(tags.length & 255, tags.length >> 8);
    tags.forEach(([code, type, vals], i) => {
      chunks.push(code & 255, code >> 8, type, 0, ...u32(vals.length));
      const bytes = valBytes(type, vals);
      if (where[i] >= 0) chunks.push(...u32(where[i])); else chunks.push(...bytes.concat([0, 0, 0, 0]).slice(0, 4));
    });
    prevNext = chunks.length;
    chunks.push(0, 0, 0, 0);
  }
  return { buf: Uint8Array.from(chunks).buffer, ifdAt };
}
const gray = (w: number, h: number, extra: Tag[] = [], v = 100): { tags: Tag[]; data: Uint8Array[] } => ({
  tags: [[256, 4, [w]], [257, 4, [h]], [258, 3, [8]], [259, 3, [1]], [262, 3, [1]], [277, 3, [1]], [278, 4, [h]], ...extra],
  data: [new Uint8Array(w * h).fill(v)],
});

describe('縮小版 (概観) をページに付ける', () => {
  test('ページの後ろの NewSubfileType 1・4・5 の IFD は、ページに数えず前のページの縮小版・マスクに付く', () => {
    const { buf } = makeTiff([gray(400, 200), gray(200, 100, [[254, 4, [1]]]), gray(100, 50, [[254, 4, [1]]]), gray(400, 200, [[254, 4, [4]]]),
      gray(200, 100, [[254, 4, [5]]]), gray(30, 30)]);
    const pages = listPages(buf);
    expect(pages.map(p => p.width)).toEqual([400, 30]);
    expect(pages[0].ovr!.map(p => p.width)).toEqual([200, 100]);
    expect(pages[0].masks!.map(p => p.width)).toEqual([400, 200]);
    expect(pages[1].ovr).toBeUndefined();
  });
  test('SubIFDs (330) の指す IFD も縮小版として付く', () => {
    // 2 つ目の IFD を鎖から外し、1 つ目の 330 から指す
    const { buf, ifdAt } = makeTiff([gray(400, 200, [[330, 4, [0]]]), gray(100, 50, [[254, 4, [1]]])]);
    const dv = new DataView(buf);
    const n = dv.getUint16(ifdAt[0], true);
    for (let i = 0; i < n; i++) {
      const e = ifdAt[0] + 2 + i * 12;
      if (dv.getUint16(e, true) === 330) dv.setUint32(e + 8, ifdAt[1], true);
    }
    dv.setUint32(ifdAt[0] + 2 + n * 12, 0, true);
    const pages = listPages(buf);
    expect(pages.length).toBe(1);
    expect(pages[0].ovr!.map(p => p.width)).toEqual([100]);
  });
  test('pickOverview: 縮小画像は一辺を満たす最も小さいもの、間引きは収まる最も大きいもの。色の形式が違うものは使わない', () => {
    const { buf } = makeTiff([gray(4000, 2000, [[274, 3, [6]]]), gray(2000, 1000, [[254, 4, [1]]]), gray(1000, 500, [[254, 4, [1]]]),
      gray(250, 125, [[254, 4, [1]]]), { ...gray(125, 63, [[254, 4, [1]]]), tags: [[256, 4, [125]], [257, 4, [63]], [258, 3, [8, 8, 8]], [259, 3, [1]], [262, 3, [2]], [277, 3, [3]], [278, 4, [63]], [254, 4, [1]]] }]);
    const pg = listPages(buf)[0];
    expect(pickOverview(pg, 256, 0)!.width).toBe(1000);   // 256 に収めると 256×128 → 250 は足りない
    expect(pickOverview(pg, 200, 0)!.width).toBe(250);
    expect(pickOverview(pg, 0, 1200 * 600)!.width).toBe(1000);
    expect(pickOverview(pg, 0, 4000 * 2000)).toBeNull();   // 間引かない大きさ
    expect(pickOverview(pg, 5000, 0)).toBeNull();          // 原寸より大きい
    expect(pickOverview(pg, 256, 0)!.tags[274]).toEqual([6]);   // 向きは本体の値を写す
  });
  test('decode に fitPx を渡すと縮小版を読み、info に原寸と割合が入る', async () => {
    const { buf } = makeTiff([gray(800, 400, [], 10), gray(400, 200, [[254, 4, [1]]], 20), gray(100, 50, [[254, 4, [1]]], 30)]);
    const r = await TiffDecoder.decode(buf, 0, { fitPx: 90 });
    expect([r.width, r.height, r.rgba[0]]).toEqual([100, 50, 30]);
    expect(r.info).toMatchObject({ fullWidth: 800, fullHeight: 400, reducedBy: 8, overview: true });
    const r2 = await TiffDecoder.decode(buf, 0, { maxOut: 400 * 200 });
    expect([r2.width, r2.rgba[0], r2.info.reducedBy]).toEqual([400, 20, 2]);
    const r3 = await TiffDecoder.decode(buf, 0);
    expect([r3.width, r3.rgba[0], r3.info.overview]).toEqual([800, 10, undefined]);
  });
  test('wrapTiffPage に fitPx を渡すと縮小版を包み、原寸も返す', () => {
    const { buf } = makeTiff([gray(800, 400), gray(400, 200, [[254, 4, [1]]]), gray(100, 50, [[254, 4, [1]]])]);
    const w = wrapTiffPage(buf, 0, { fitPx: 64 })!;
    expect([w.width, w.height, w.fullWidth, w.fullHeight, w.overview]).toEqual([100, 50, 800, 400, true]);
    const w2 = wrapTiffPage(buf, 0)!;
    expect([w2.width, w2.fullWidth, w2.overview]).toEqual([800, 800, false]);
  });
});

// 画素を持たない JPEG の形 (SOI・SOF0・SOS・EOI)。包む側は SOF の大きさと成分の数だけを見る
function fakeJpeg(w: number, h: number, nc: number, withTables = false) {
  const sof = [0xFF, 0xC0, 0, 8 + 3 * nc, 8, h >> 8, h & 255, w >> 8, w & 255, nc];
  for (let i = 0; i < nc; i++) sof.push(i + 1, 0x11, 0);
  const dqt = withTables ? [0xFF, 0xDB, 0, 4, 0, 1] : [];
  return Uint8Array.from([0xFF, 0xD8, ...dqt, ...sof, 0xFF, 0xDA, 0, 2, 1, 2, 3, 0xFF, 0xD9]);
}
const TABLES = [0xFF, 0xD8, 0xFF, 0xDB, 0, 4, 9, 9, 0xFF, 0xD9];
const jpegTags = (w: number, h: number, extra: Tag[]): Tag[] => [[256, 4, [w]], [257, 4, [h]], [258, 3, [8, 8, 8]], [259, 3, [7]], [262, 3, [6]], [277, 3, [3]], [347, 7, TABLES], ...extra];
const latin = (u: Uint8Array) => { let s = ''; for (const b of u) s += String.fromCharCode(b); return s; };

describe('ストリップ・タイルが複数の JPEG を PDF に包む (0.7590 までは自前の復号だけ)', () => {
  test('ストリップ: JPEGTables を前に置き、最後のストリップは SOF の行数で置く', () => {
    const { buf } = makeTiff([{ tags: jpegTags(64, 40, [[278, 4, [16]]]), data: [fakeJpeg(64, 16, 3), fakeJpeg(64, 16, 3), fakeJpeg(64, 8, 3)] }]);
    const w = wrapTiffPage(buf, 0)!;
    expect(w).not.toBeNull();
    expect(w.blocks).toBe(3);
    const t = latin(w.pdf);
    expect(t.match(/\/Filter \/DCTDecode/g)!.length).toBe(3);
    expect(t).toContain('/Width 64 /Height 8 ');
    expect(t).toContain('q 64 0 0 8 0 0 cm /I2 Do Q');
    // 表 (DQT 9 9) が各ストリップの SOI のすぐ後ろに入り、表の EOI は入らない
    expect(t.split('\xFF\xD8\xFF\xDB\x00\x04\x09\x09\xFF\xC0').length - 1).toBe(3);
  });
  test('タイル: 端のタイルもタイルの大きさで置く (はみ出しは MediaBox の外)', () => {
    const { buf } = makeTiff([{ tags: jpegTags(40, 20, [[322, 3, [32]], [323, 3, [16]]]), data: [0, 1, 2, 3].map(() => fakeJpeg(32, 16, 3)), tile: true }]);
    const w = wrapTiffPage(buf, 0)!;
    expect(w.blocks).toBe(4);
    expect(latin(w.pdf)).toContain('q 32 0 0 16 32 -12 cm /I3 Do Q');
  });
  test('12 ビット・成分の数が合わない・ブロックより大きい JPEG は包まない (自前に任せる)', () => {
    const j12 = fakeJpeg(64, 16, 3); j12[6] = 12;   // SOF の精度
    const mk = (d: Uint8Array[]) => makeTiff([{ tags: jpegTags(64, 32, [[278, 4, [16]]]), data: d }]).buf;
    expect(wrapTiffPage(mk([j12, fakeJpeg(64, 16, 3)]), 0)).toBeNull();
    expect(wrapTiffPage(mk([fakeJpeg(64, 16, 1), fakeJpeg(64, 16, 3)]), 0)).toBeNull();
    expect(wrapTiffPage(mk([fakeJpeg(64, 32, 3), fakeJpeg(64, 16, 3)]), 0)).toBeNull();
  });
  test('jpegWithTables: 表が無い・SOI で始まらないときは写しを返す', () => {
    const s = fakeJpeg(8, 8, 1);
    expect(Array.from(jpegWithTables(null, s))).toEqual(Array.from(s));
    expect(Array.from(jpegWithTables(TABLES, Uint8Array.of(1, 2, 3)))).toEqual([1, 2, 3]);
    expect(Array.from(jpegWithTables(TABLES, s).subarray(0, 8))).toEqual([0xFF, 0xD8, 0xFF, 0xDB, 0, 4, 9, 9]);
  });
});
