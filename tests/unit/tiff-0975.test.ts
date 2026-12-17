// @vitest-environment node
// 【追加 0.975】TIFF 6.0 の仕様書 (と Technical Note 2・libtiff の対応表) に照らして直した所・足した所の試験。
// 見本はここで組み立てる (リポジトリに見本の TIFF は入れない)。JPEG・WebP の画素はブラウザーでしか展開できないので、
// ここでは見出しの組み立て・断り方・PDF に包むときの扱いだけを見る (画素は手元の Chrome で正解データと照らした)。
import { describe, expect, test } from 'vitest';
import { listPages, TiffDecoder } from '../../src/tiff/tiff-decoder';
import { wrapTiffPage } from '../../src/tiff/tiff-pdf';

const { decodeCCITT, decodeLZW, decodeThunder, decodeNext, jpegFrame, jpegWithAdobe, ojpegHeader } = TiffDecoder._internal;

// ---- 小さな TIFF を組み立てる (リトルエンディアン、IFD は 1 つ以上) ----
type Tag = [number, number, number[]];   // [番号, 型, 値]
const TSIZE: Record<number, number> = { 1: 1, 3: 2, 4: 4, 5: 4, 13: 4, 16: 8 };   // 5 (RATIONAL) は分子・分母を並べて渡す
function makeTiff(ifds: { tags: Tag[]; data: Uint8Array[] }[]) {
  const chunks: number[] = [0x49, 0x49, 42, 0, 0, 0, 0, 0];
  const u32 = (v: number) => [v & 255, (v >> 8) & 255, (v >> 16) & 255, (v >>> 24) & 255];
  const setU32 = (at: number, v: number) => { u32(v).forEach((b, i) => { chunks[at + i] = b; }); };
  let prevNext = 4;
  for (const ifd of ifds) {
    const offs: number[] = [];
    for (const d of ifd.data) { offs.push(chunks.length); d.forEach(b => chunks.push(b)); if (chunks.length & 1) chunks.push(0); }
    const tags: Tag[] = ifd.tags.filter(t => t[0] !== 273 && t[0] !== 279);
    tags.push([273, 4, offs], [279, 4, ifd.data.map(d => d.length)]);
    tags.sort((a, b) => a[0] - b[0]);
    // 長い値は IFD の前に置く
    const where: number[] = [];
    for (const [, type, vals] of tags) {
      const bytes = valBytes(type, vals);
      if (bytes.length > 4) { where.push(chunks.length); bytes.forEach(b => chunks.push(b)); if (chunks.length & 1) chunks.push(0); }
      else where.push(-1);
    }
    const at = chunks.length;
    setU32(prevNext, at);
    chunks.push(tags.length & 255, tags.length >> 8);
    tags.forEach(([code, type, vals], i) => {
      chunks.push(code & 255, code >> 8, type, 0, ...u32(type === 5 ? vals.length / 2 : vals.length));
      const bytes = valBytes(type, vals);
      if (where[i] >= 0) chunks.push(...u32(where[i]));
      else { const b4 = bytes.concat([0, 0, 0, 0]).slice(0, 4); chunks.push(...b4); }
    });
    prevNext = chunks.length;
    chunks.push(0, 0, 0, 0);
  }
  return Uint8Array.from(chunks).buffer;
}
function valBytes(type: number, vals: number[]) {
  const out: number[] = [];
  for (const v of vals) {
    const n = TSIZE[type];
    for (let i = 0; i < n; i++) out.push(Math.floor(v / 2 ** (8 * i)) & 255);
  }
  return out;
}
const base = (w: number, h: number, bps: number[], photometric: number, extra: Tag[] = [], comp = 1): Tag[] => [
  [256, 3, [w]], [257, 3, [h]], [258, 3, bps], [259, 3, [comp]], [262, 3, [photometric]], [277, 3, [bps.length]], [278, 3, [h]], ...extra,
];
/** ビット列 (MSB から) にまとめる */
function packBits(vals: number[], bps: number, rowSamples: number) {
  const rows = Math.ceil(vals.length / rowSamples), rowBytes = Math.ceil(rowSamples * bps / 8);
  const out = new Uint8Array(rows * rowBytes);
  for (let r = 0; r < rows; r++) {
    let bit = 0;
    for (let i = 0; i < rowSamples; i++) {
      const v = vals[r * rowSamples + i];
      for (let b = bps - 1; b >= 0; b--, bit++) if ((v >> b) & 1) out[r * rowBytes + (bit >> 3)] |= 0x80 >> (bit & 7);
    }
  }
  return out;
}
const bitsToBytes = (s: string) => Uint8Array.from({ length: Math.ceil(s.length / 8) }, (_, i) => parseInt(s.slice(i * 8, i * 8 + 8).padEnd(8, '0'), 2));
const px = (r: { rgba: Uint8Array; width: number }, x: number, y: number) => Array.from(r.rgba.subarray((y * r.width + x) * 4, (y * r.width + x) * 4 + 4));

describe('IFD とページ (TIFF 6.0 の 2 章・Technical Note 1)', () => {
  test('型 13 (IFD) の値を持つ IFD を読める', async () => {
    const buf = makeTiff([{ tags: [...base(2, 1, [8], 1), [330, 13, [0]]], data: [Uint8Array.of(10, 200)] }]);
    const r = await TiffDecoder.decode(buf, 0);
    expect(px(r, 1, 0)).toEqual([200, 200, 200, 255]);
  });
  test('縮小画像 (SubfileType 255 = 2) はページに数えない', async () => {
    const page = { tags: base(1, 1, [8], 1), data: [Uint8Array.of(1)] };
    const red = { tags: [...base(1, 1, [8], 1), [255, 3, [2]] as Tag], data: [Uint8Array.of(2)] };
    const buf = makeTiff([page, red, page]);
    expect(listPages(buf).length).toBe(2);
    expect((await TiffDecoder.decode(buf, 0)).pageCount).toBe(2);
  });
});

describe('ビット深度・サンプルの形式', () => {
  test('12 ビットの灰色 (8 の倍数でない深さ) を型の範囲で 0〜255 にする', async () => {
    const vals = [0, 4095, 2048, 1000, 3000, 7];
    const buf = makeTiff([{ tags: base(3, 2, [12], 1), data: [packBits(vals, 12, 3)] }]);
    const r = await TiffDecoder.decode(buf, 0);
    const got = [0, 1, 2, 3, 4, 5].map(i => r.rgba[i * 4]);
    expect(got).toEqual(vals.map(v => Math.round(v * 255 / 4095)));
  });
  test('6 ビットの RGB と、半端な深さの差分 (Predictor 2)', async () => {
    const vals = [10, 20, 30, 12, 25, 63, 0, 0, 0];   // 3 画素 × RGB
    const diff = vals.map((v, i) => i < 3 ? v : (v - vals[i - 3]) & 63);
    const plain = makeTiff([{ tags: base(3, 1, [6, 6, 6], 2), data: [packBits(vals, 6, 9)] }]);
    const pred = makeTiff([{ tags: base(3, 1, [6, 6, 6], 2, [[317, 3, [2]]]), data: [packBits(diff, 6, 9)] }]);
    const a = await TiffDecoder.decode(plain, 0), b = await TiffDecoder.decode(pred, 0);
    expect(Array.from(b.rgba)).toEqual(Array.from(a.rgba));
    expect(px(a, 1, 0)).toEqual([Math.round(12 * 255 / 63), Math.round(25 * 255 / 63), 255, 255]);
  });
  test('SampleFormat 4 (形式が決まっていない) は符号なしとして読む', async () => {
    const buf = makeTiff([{ tags: base(2, 1, [8], 1, [[339, 3, [4]]]), data: [Uint8Array.of(0, 255)] }]);
    const r = await TiffDecoder.decode(buf, 0);
    expect([r.rgba[0], r.rgba[4]]).toEqual([0, 255]);
  });
  test('16 ビットのパレット (ColorMap は 3 × 65536 個)', async () => {
    const n = 65536, map = new Array(3 * n).fill(0);
    map[40000] = 0xFFFF; map[n + 40000] = 0x8000; map[2 * n + 40000] = 0;   // 40000 番 = 橙
    map[2 * n + 5] = 0xFFFF;                                             // 5 番 = 青
    const buf = makeTiff([{ tags: base(2, 1, [16], 3, [[320, 3, map]]), data: [Uint8Array.of(40000 & 255, 40000 >> 8, 5, 0)] }]);
    const r = await TiffDecoder.decode(buf, 0);
    expect(px(r, 0, 0)).toEqual([255, 128, 0, 255]);
    expect(px(r, 1, 0)).toEqual([0, 0, 255, 255]);
  });
});

describe('色 (TIFF 6.0 の 16・20・21 章)', () => {
  test('RGB の ReferenceBlackWhite (16〜235) を広げる', async () => {
    const rbw: Tag = [532, 5, [16, 1, 235, 1, 16, 1, 235, 1, 16, 1, 235, 1]];
    const tags = base(2, 1, [8, 8, 8], 2, [rbw]);
    const buf = makeTiff([{ tags, data: [Uint8Array.of(16, 16, 16, 235, 235, 235)] }]);
    const r = await TiffDecoder.decode(buf, 0);
    expect(px(r, 0, 0)).toEqual([0, 0, 0, 255]);
    expect(px(r, 1, 0)).toEqual([255, 255, 255, 255]);
    // PDF には包まない (自前が式どおりに描く)
    expect(wrapTiffPage(buf, 0)).toBeNull();
  });
  test('CMYK の DotRange (0% と 100% の値) を使う', async () => {
    const buf = makeTiff([{ tags: base(2, 1, [8, 8, 8, 8], 5, [[336, 1, [20, 220]]]), data: [Uint8Array.of(20, 20, 20, 20, 220, 20, 20, 20)] }]);
    const r = await TiffDecoder.decode(buf, 0);
    expect(px(r, 0, 0)).toEqual([255, 255, 255, 255]);     // どれも 0%
    expect(px(r, 1, 0)).toEqual([0, 255, 255, 255]);       // シアン 100%
    expect(wrapTiffPage(buf, 0)).toBeNull();
  });
  test('面順次 (PlanarConfiguration 2) の YCbCr (Cb・Cr の面は間引いた大きさ)', async () => {
    // 4×2、間引き 2×2: Y は 8 個、Cb・Cr は 2 個ずつ
    const Y = Uint8Array.of(100, 100, 200, 200, 100, 100, 200, 200), Cb = Uint8Array.of(128, 128), Cr = Uint8Array.of(128, 200);
    const tags = base(4, 2, [8, 8, 8], 6, [[284, 3, [2]], [530, 3, [2, 2]]]);
    const buf = makeTiff([{ tags, data: [Y, Cb, Cr] }]);
    const r = await TiffDecoder.decode(buf, 0);
    expect(px(r, 0, 1)).toEqual([100, 100, 100, 255]);
    const right = px(r, 3, 0);
    expect(right[0]).toBeGreaterThan(right[1]);   // Cr が大きい = 赤み
  });
  test('符号つき (SampleFormat 2) は PDF に包まない', () => {
    const buf = makeTiff([{ tags: base(2, 1, [8], 1, [[339, 3, [2]]]), data: [Uint8Array.of(0, 255)] }]);
    expect(wrapTiffPage(buf, 0)).toBeNull();
  });
});

describe('CCITT の非圧縮モード (TIFF 6.0 の 11 章・T.4 の付属書)', () => {
  // 行 = 白 黒 黒 白 白 白 白 白 (1 が黒)
  const row = [0, 1, 1, 0, 0, 0, 0, 0];
  const body = '01' + '1' + '000001' + '0000001' + '0';   // 白黒・黒・白 5 つ・抜ける (次は白)
  test('1 次元 (MH) の行の中', () => {
    const out = decodeCCITT(bitsToBytes('000000001111' + body), 8, 1, 2, 0, false);
    expect(Array.from(out)).toEqual(row);
  });
  test('2 次元 (G4) の行の中', () => {
    const out = decodeCCITT(bitsToBytes('0000001111' + body), 8, 1, 4, 0, false);
    expect(Array.from(out)).toEqual(row);
  });
  test('抜ける前に白を置く形 (00000000001t = 白 4 つ) と、抜けた後の普通の符号', () => {
    // 白 白 黒 (001)、白 4 つで抜ける (次は白)、普通の符号で白 1 つ (000111)
    const out = decodeCCITT(bitsToBytes('000000001111' + '001' + '00000000001' + '0' + '000111'), 8, 1, 2, 0, false);
    expect(Array.from(out)).toEqual([0, 0, 1, 0, 0, 0, 0, 0]);
    // 抜けた後が黒: 白 白 黒、白 1 つで抜ける (次は黒)、黒 2 つ (11)、白 2 つ (0111)
    const out2 = decodeCCITT(bitsToBytes('000000001111' + '001' + '00000001' + '1' + '11' + '0111'), 8, 1, 2, 0, false);
    expect(Array.from(out2)).toEqual([0, 0, 1, 0, 1, 1, 0, 0]);
  });
});

describe('古い形の LZW (TIFF 5.0 より前、libtiff の LZWDecodeCompat)', () => {
  /** 下位ビットから詰め、符号の幅は辞書が 512・1024・2048 に達してから広げる */
  function encodeCompat(src: Uint8Array) {
    const out: number[] = [];
    let acc = 0, nb = 0, width = 9;
    const put = (c: number) => { acc |= c << nb; nb += width; while (nb >= 8) { out.push(acc & 255); acc >>>= 8; nb -= 8; } };
    let dict = new Map<number, number>(), next = 258;
    put(256);
    let w = src[0];
    for (let i = 1; i < src.length; i++) {
      const c = src[i], key = w * 256 + c, hit = dict.get(key);
      if (hit !== undefined) { w = hit; continue; }
      put(w);
      dict.set(key, next++);
      if (next > (1 << width) - 1 + 1 && width < 12) width++;
      if (next >= 4094) { put(256); dict = new Map(); next = 258; width = 9; }
      w = c;
    }
    put(w); put(257);
    if (nb) out.push(acc & 255);
    return Uint8Array.from(out);
  }
  test('符号化したものが元に戻る', () => {
    let s = 7;
    const rnd = () => { s = (s * 1103515245 + 12345) & 0x7fffffff; return s; };
    const src = Uint8Array.from({ length: 30000 }, (_, i) => (i % 97 < 50 ? 65 : rnd() & 15));
    const enc = encodeCompat(src);
    expect(enc[0]).toBe(0);
    expect(enc[1] & 1).toBe(1);   // 古い形の印 (Clear が下位から)
    expect(Array.from(decodeLZW(enc, src.length, true))).toEqual(Array.from(src));
  });
  test('TIFF の中の古い形を見分けて読む', async () => {
    const src = Uint8Array.from({ length: 64 * 8 }, (_, i) => (i * 7) & 255);
    const buf = makeTiff([{ tags: base(64, 8, [8], 1, [], 5), data: [encodeCompat(src)] }]);
    const r = await TiffDecoder.decode(buf, 0);
    expect(Array.from({ length: src.length }, (_, i) => r.rgba[i * 4])).toEqual(Array.from(src));
  });
});

describe('ThunderScan・NeXT (libtiff の対応表)', () => {
  test('ThunderScan 4 ビット: 値・連続・2 ビットの差分・3 ビットの差分', () => {
    // 値 5 → 連続 2 → 差分 (+1, 書かない, -1) → 3 ビットの差分 (+3, -2)
    const data = Uint8Array.of(0xC5, 0x02, 0x40 | (1 << 4) | (2 << 2) | 3, 0x80 | (3 << 3) | 6);
    const out = decodeThunder(data, 7, 1, 4);
    const vals = Array.from({ length: 7 }, (_, x) => (out[x >> 1] >> ((x & 1) ? 0 : 4)) & 15);
    expect(vals).toEqual([5, 5, 5, 6, 5, 8, 6]);
  });
  test('NeXT 2 ビット: そのままの行・連続の行・一部分の行', () => {
    const w = 8;   // 1 行 2 バイト
    const data = Uint8Array.of(
      0x00, 0x1B, 0xE4,                 // 行 1: そのまま
      (1 << 6) | 3, (2 << 6) | 5,       // 行 2: 色 1 が 3 つ、色 2 が 5 つ
      0x40, 0, 1, 0, 1, 0x00,           // 行 3: 位置 1 から 1 バイト (残りは白 = 3)
    );
    const out = decodeNext(data, w, 3, 2);
    expect(Array.from(out)).toEqual([0x1B, 0xE4, 0b01010110, 0b10101010, 0xFF, 0x00]);
  });
});

describe('JPEG (Technical Note 2) と旧方式の JPEG (TIFF 6.0 の 22 章)', () => {
  const sof = (prec: number, marker = 0xC0, comps = 3) => {
    const L = 8 + 3 * comps, s = [0xFF, marker, L >> 8, L & 255, prec, 0, 8, 0, 8, comps];
    for (let i = 0; i < comps; i++) s.push(i + 1, 0x11, 0);
    return s;
  };
  test('フレームの精度・成分の数・可逆・Adobe の印を読む', () => {
    const j = Uint8Array.of(0xFF, 0xD8, ...sof(8), 0xFF, 0xDA, 0, 2);
    expect(jpegFrame(j)).toEqual({ precision: 8, comps: 3, lossless: false, adobe: false });
    expect(jpegFrame(jpegWithAdobe(j, 0))!.adobe).toBe(true);
    expect(jpegFrame(Uint8Array.of(0xFF, 0xD8, ...sof(12, 0xC1, 1), 0xFF, 0xDA, 0, 2))).toMatchObject({ precision: 12, comps: 1 });
    expect(jpegFrame(Uint8Array.of(0xFF, 0xD8, ...sof(8, 0xC3, 1), 0xFF, 0xDA, 0, 2))!.lossless).toBe(true);
  });
  // 【変更 0.7972】12 ビット・可逆の JPEG は rust/kernels の JPEG の復号で読むようになった (画素は tiff-jpeg-7972 の試験)。
  //   ここの JPEG は表も画素も無い形だけのものなので、断る理由は「展開できない」になる (0.7971 までは「12 ビットの JPEG」「可逆圧縮」と断っていた)
  test('12 ビット・可逆の JPEG は rust/kernels で読む (形だけの JPEG は展開できないと断る)', async () => {
    const j12 = Uint8Array.of(0xFF, 0xD8, ...sof(12, 0xC1, 1), 0xFF, 0xDA, 0, 2, 0xFF, 0xD9);
    const b12 = makeTiff([{ tags: base(8, 8, [12], 1, [], 7), data: [j12] }]);
    await expect(TiffDecoder.decode(b12, 0)).rejects.toThrow('JPEG 圧縮の画素を展開できませんでした');
    const jl = Uint8Array.of(0xFF, 0xD8, ...sof(8, 0xC3, 1), 0xFF, 0xDA, 0, 2, 0xFF, 0xD9);
    const bl = makeTiff([{ tags: base(8, 8, [8], 1, [], 7), data: [jl] }]);
    await expect(TiffDecoder.decode(bl, 0)).rejects.toThrow('JPEG 圧縮の画素を展開できませんでした');
  });
  test('旧方式: 519〜521 の表から SOI・DQT・DHT・SOF・SOS を組み立てる', () => {
    // ファイルの中の表: 量子化表 64 バイト × 2、DC 表・AC 表 (数 16 バイト + 値)
    const file = new Uint8Array(1000);
    for (let i = 0; i < 64; i++) { file[100 + i] = 1; file[200 + i] = 2; }
    file[300] = 0; file[301] = 1; file[316] = 0;      // DC: 長さ 2 の符号が 1 つ、値 0
    file[400] = 0; file[401] = 2; file[416] = 1; file[417] = 2;   // AC: 長さ 2 が 2 つ
    const tags: Record<number, number[]> = { 519: [100, 200, 200], 520: [300, 300, 300], 521: [400, 400, 400], 515: [0] };
    const oj = ojpegHeader(file, tags, 6, 3, [2, 1]);
    expect(oj.whole).toBeNull();
    const j = oj.build!(Uint8Array.of(0xAB, 0xCD), 40, 24);
    const marks: number[] = [];
    for (let i = 2; i < j.length - 1;) { if (j[i] !== 0xFF) break; marks.push(j[i + 1]); if (j[i + 1] === 0xDA) break; i += 2 + ((j[i + 2] << 8) | j[i + 3]); }
    expect(marks).toEqual([0xDB, 0xDB, 0xC4, 0xC4, 0xC0, 0xDA]);   // 量子化表は 2 つ (同じ位置は同じ表)
    expect(jpegFrame(j)).toMatchObject({ precision: 8, comps: 3 });
    const at = j.indexOf(0xC0, 2) - 1;
    expect([(j[at + 5] << 8) | j[at + 6], (j[at + 7] << 8) | j[at + 8]]).toEqual([24, 40]);
    expect(j[at + 11]).toBe(0x21);   // Y の間引き 2×1
    expect(j[at + 15]).toBe(1);      // Cb は 2 つ目の量子化表
    expect(Array.from(j.subarray(j.length - 4))).toEqual([0xAB, 0xCD, 0xFF, 0xD9]);
  });
  test('旧方式: 513 が絵全体の JPEG を指していれば、それをそのまま使う', () => {
    const whole = Uint8Array.of(0xFF, 0xD8, ...sof(8), 0xFF, 0xDA, 0, 2, 1, 2, 3, 0xFF, 0xD9);
    const file = new Uint8Array(200);
    file.set(whole, 50);
    const oj = ojpegHeader(file, { 513: [50], 514: [whole.length] }, 6, 3, [2, 2]);
    expect(Array.from(oj.whole!)).toEqual(Array.from(whole));
  });
  test('旧方式: 区切りの無いストリップは、再開の間隔をストリップ 1 本分にする', () => {
    const file = new Uint8Array(1000);
    for (let i = 0; i < 64; i++) file[100 + i] = 1;
    file[301] = 1; file[401] = 1;
    const oj = ojpegHeader(file, { 519: [100], 520: [300], 521: [400] }, 6, 3, [2, 1]);
    expect(oj.restart).toBe(false);
    expect(oj.mcusPerStrip(392, 24)).toBe(25 * 3);   // 幅 392 / 16 → 25 個、高さ 24 / 8 → 3 段
    expect(oj.mcusPerStrip(392, 20)).toBe(0);        // MCU の高さの倍数でなければ区切らない
  });
  test('PDF に包むとき: RGB の JPEG は色を変換させず、CMYK の JPEG も包む', () => {
    const j = Uint8Array.of(0xFF, 0xD8, ...sof(8), 0xFF, 0xDA, 0, 2, 0xFF, 0xD9);
    const rgb = wrapTiffPage(makeTiff([{ tags: base(8, 8, [8, 8, 8], 2, [], 7), data: [j] }]), 0)!;
    expect(new TextDecoder('latin1').decode(rgb.pdf)).toContain('/DCTDecode /DecodeParms << /ColorTransform 0 >>');
    const ycc = wrapTiffPage(makeTiff([{ tags: base(8, 8, [8, 8, 8], 6, [], 7), data: [j] }]), 0)!;
    expect(new TextDecoder('latin1').decode(ycc.pdf)).not.toContain('ColorTransform');
    // 【変更 0.7971】JPEG の成分の数が TIFF と合わないものは包まなくなったので、CMYK は 4 成分の JPEG で見る
    const j4 = Uint8Array.of(0xFF, 0xD8, ...sof(8, 0xC0, 4), 0xFF, 0xDA, 0, 2, 0xFF, 0xD9);
    const cmyk = wrapTiffPage(makeTiff([{ tags: base(8, 8, [8, 8, 8, 8], 5, [], 7), data: [j4] }]), 0)!;
    expect(new TextDecoder('latin1').decode(cmyk.pdf)).toContain('/DeviceCMYK');
  });
});
