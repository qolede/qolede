// @vitest-environment node
// 54 回目のコード全体レビュー 0.3591 (速さ 5/10: 画像) の試験。8 ビットの TIFF の行をまとめて写す道が、1 値ずつの道と同じ画素になること
import { describe, expect, test } from 'vitest';
import { TiffDecoder } from '../../src/tiff/tiff-decoder';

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
const rgbVals = (w: number, h: number, spp: number) => Uint8Array.from({ length: w * h * spp }, (_, i) => (i * 29 + (i >> 5)) & 255);
const tags = (w: number, h: number, spp: number, extra: Tag[]): Tag[] => [
  [256, 3, [w]], [257, 3, [h]], [258, 3, Array(spp).fill(8)], [259, 3, [1]], [262, 3, [spp >= 3 ? 2 : 1]], [277, 3, [spp]], ...extra,
];
function expectRgb(r: { rgba: Uint8Array; width: number; height: number }, vals: Uint8Array, w: number, h: number, spp: number, rows = h) {
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const o = (y * w + x) * 4, s = (y * w + x) * spp;
    const want = y < rows ? (spp >= 3 ? [vals[s], vals[s + 1], vals[s + 2]] : [vals[s], vals[s], vals[s]]) : [0, 0, 0];
    expect([r.rgba[o], r.rgba[o + 1], r.rgba[o + 2]], `${x},${y}`).toEqual(want);
  }
}

describe('R1 8 ビットの TIFF の行をまとめて写す', () => {
  test('RGB を 3 つの帯に分けたもの', async () => {
    const w = 7, h = 5, v = rgbVals(w, h, 3), rb = w * 3;
    const strips = [v.subarray(0, rb * 2), v.subarray(rb * 2, rb * 4), v.subarray(rb * 4)];
    const r = await TiffDecoder.decode(makeTiff([{ tags: tags(w, h, 3, [[278, 3, [2]]]), data: strips }]), 0);
    expectRgb(r, v, w, h, 3);
  });
  test('灰色をタイルに分け、右と下のタイルがはみ出すもの', async () => {
    const w = 20, h = 18, tw = 16, th = 16, v = rgbVals(w, h, 1);
    const tiles: Uint8Array[] = [];
    for (let ty = 0; ty < h; ty += th) for (let tx = 0; tx < w; tx += tw) {
      const t = new Uint8Array(tw * th).fill(77);   // はみ出す所はでたらめな値
      for (let y = 0; y < th && ty + y < h; y++) for (let x = 0; x < tw && tx + x < w; x++) t[y * tw + x] = v[(ty + y) * w + tx + x];
      tiles.push(t);
    }
    const tg: Tag[] = tags(w, h, 1, [[322, 3, [tw]], [323, 3, [th]]]);
    const buf = makeTiff([{ tags: tg, data: tiles }]);
    // makeTiff は 273・279 (帯) に置くので、タイルの 324・325 に名前を替える (IFD の番号の順は崩れるが、読み手は順を問わない)
    const dv = new DataView(buf), ifd = dv.getUint32(4, true), n = dv.getUint16(ifd, true);
    for (let i = 0; i < n; i++) { const p = ifd + 2 + i * 12, c = dv.getUint16(p, true); if (c === 273) dv.setUint16(p, 324, true); if (c === 279) dv.setUint16(p, 325, true); }
    const r = await TiffDecoder.decode(buf, 0);
    expectRgb(r, v, w, h, 1);
  });
  test('RGBA (ExtraSamples) の 4 値', async () => {
    const w = 5, h = 3, v = rgbVals(w, h, 4);
    const r = await TiffDecoder.decode(makeTiff([{ tags: tags(w, h, 4, [[278, 3, [h]], [338, 3, [2]]]), data: [v] }]), 0);
    for (let i = 0; i < w * h; i++) expect(r.rgba[i * 4 + 3]).toBe(v[i * 4 + 3]);
    expectRgb(r, v, w, h, 4);
  });
  test('帯が途中で切れたファイルは、切れた行の残りを 0 にする (今までどおり)', async () => {
    const w = 6, h = 4, v = rgbVals(w, h, 3), cut = w * 3 * 2 + 5;   // 3 行目の途中で切れる
    const r = await TiffDecoder.decode(makeTiff([{ tags: tags(w, h, 3, [[278, 3, [h]]]), data: [v.slice(0, cut)] }]), 0);
    expectRgb(r, v, w, 2, 3);
    const o = (2 * w) * 4;
    expect([r.rgba[o], r.rgba[o + 1], r.rgba[o + 2]]).toEqual([v[36], v[37], v[38]]);
    const o2 = (2 * w + 2) * 4;   // 3 行目の 3 画素目は無い
    expect([r.rgba[o2], r.rgba[o2 + 1], r.rgba[o2 + 2]]).toEqual([0, 0, 0]);
  });
});
