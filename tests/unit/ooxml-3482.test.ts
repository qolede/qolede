// @vitest-environment happy-dom
// 0.3482 Office の簡易表示で EMF・WMF・TIFF の図を描く (OOXML を OSS と比べた結果_20261212 の I1)
import { describe, expect, it } from 'vitest';
import { metafileSvg } from '../../src/office-core/common/metafile';
import { splitWmfc } from '../../src/common/wmfc';
import { mediaFromBytes, tiffMedia } from '../../src/office-core/common/prelude';
import type { OfficeUrls } from '../../src/office-core/common/prelude';

/** 16 ビットの語の並びをバイトに */
const words = (...w: number[]) => { const b = new Uint8Array(w.length * 2); const dv = new DataView(b.buffer); w.forEach((v, i) => dv.setInt16(i * 2, v, true)); return b; };
const cat = (...a: Uint8Array[]) => { const o = new Uint8Array(a.reduce((n, x) => n + x.length, 0)); let p = 0; for (const x of a) { o.set(x, p); p += x.length; } return o; };
/** 長方形 1 つの WMF (placeable なら頭 22 バイトを付ける) */
function wmf(placeable: boolean) {
  const recs = cat(
    words(5, 0, 0x020C, 720, 1440),            // SETWINDOWEXT (y, x)
    words(5, 0, 0x020B, 0, 0),                 // SETWINDOWORG
    words(7, 0, 0x041B, 600, 1200, 100, 100),  // RECTANGLE (bottom, right, top, left)
    words(3, 0, 0x0000));                       // EOF
  const total = (18 + recs.length) / 2;
  const head = words(1, 9, 0x0300, total & 0xFFFF, total >>> 16, 0, 7, 0, 0);
  const body = cat(head, recs);
  if (!placeable) return body;
  const ph = words(0xCDD7 - 0x10000, 0x9AC6 - 0x10000, 0, 0, 0, 1440, 720, 1440, 0, 0, 0);
  return cat(ph, body);
}
/** 2×1 の RGB の無圧縮 TIFF (赤・青) */
function tiff() {
  const ifd: [number, number, number, number][] = [[256, 3, 1, 2], [257, 3, 1, 1], [258, 3, 3, 8 + 2 + 12 * 9 + 4], [259, 3, 1, 1], [262, 3, 1, 2], [273, 4, 1, 0], [277, 3, 1, 3], [278, 3, 1, 1], [279, 4, 1, 6]];
  const ifdLen = 2 + 12 * ifd.length + 4, bpsAt = 8 + ifdLen, dataAt = bpsAt + 6;
  const b = new Uint8Array(dataAt + 6), dv = new DataView(b.buffer);
  b.set([0x49, 0x49, 0x2A, 0]); dv.setUint32(4, 8, true); dv.setUint16(8, ifd.length, true);
  ifd.forEach(([tag, type, n, v], i) => {
    const o = 10 + i * 12; dv.setUint16(o, tag, true); dv.setUint16(o + 2, type, true); dv.setUint32(o + 4, n, true);
    const val = tag === 258 ? bpsAt : tag === 273 ? dataAt : v;
    if (type === 3 && n === 1) dv.setUint16(o + 8, val, true); else dv.setUint32(o + 8, val, true);
  });
  dv.setUint16(bpsAt, 8, true); dv.setUint16(bpsAt + 2, 8, true); dv.setUint16(bpsAt + 4, 8, true);
  b.set([255, 0, 0, 0, 0, 255], dataAt);
  return b;
}

describe('WMF・EMF を SVG に', () => {
  it('置ける形 (placeable) の WMF', () => {
    const svg = metafileSvg(wmf(true), 'wmf');
    expect(svg).toMatch(/^<svg/);
    expect(svg).toMatch(/rect|path|polygon/);
  });
  it('頭の無い WMF は窓の大きさで描く', () => {
    expect(metafileSvg(wmf(false), 'wmf')).toMatch(/^<svg/);
  });
  it('壊れたものは null (枠のまま)', () => {
    expect(metafileSvg(new Uint8Array([1, 0, 9, 0, 0, 3, 1, 2]), 'wmf')).toBeNull();
    expect(metafileSvg(new Uint8Array(60), 'emf')).toBeNull();
  });
  it('WMFC の注釈が無ければそのまま', () => {
    const b = wmf(false);
    expect(splitWmfc(b)).toEqual({ emf: null, wmf: b });
  });
  it('mediaFromBytes は WMF に URL を付ける (種類は wmf のまま)', () => {
    const urls: OfficeUrls = [];
    const m = mediaFromBytes(wmf(true), urls, 'word/media/image1.wmf');
    expect(m.kind).toBe('wmf');
    expect(m.url).toBeTruthy();
    expect(urls.length).toBe(1);
  });
});

describe('TIFF を BMP に', () => {
  it('展開して URL を付ける', async () => {
    const urls: OfficeUrls = [];
    const m = await tiffMedia(tiff(), urls);
    expect(m && m.kind).toBe('tiff');
    expect(m && m.url).toBeTruthy();
  });
  it('壊れた TIFF は null', async () => {
    expect(await tiffMedia(new Uint8Array([0x49, 0x49, 0x2A, 0, 8, 0, 0, 0]), [])).toBeNull();
  });
});
