// @vitest-environment happy-dom
// 【追加 0.3488】.doc の EMF・WMF の図 (OfficeArt、Deflate で圧縮) と、.ppt の予備の読み取りが「対応しない」とした WMF を、
// Qolédé の描き手 (src/office-core/metafile.ts の metafileSvg。RTF と同じ) で SVG にして出す。0.3487 までは「表示できない形式」の札か、図が抜けた。
// 見本は Apache POI (Apache-2.0) の試験ファイル (tests/fixtures/poi-old-fetch.mjs が取ってくる。無ければ飛ばす)
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { readCfb } from '../../src/office-core/cfb';
import { readDoc, renderDoc } from '../../src/office-core/doc';
import { wmfExtent } from '../../src/office-core/metafile';
import { dataUrl } from '../../src/app/formats/office/ppt-fallback';
import type { OfficeUrls } from '../../src/office-core/prelude';

const FX = path.resolve(__dirname, '../fixtures/poi-old');
const has = fs.existsSync(path.join(FX, 'word_with_embeded.doc')) && fs.existsSync(path.join(FX, 'Bug50936_1.doc'));

// 小さな WMF: 頭 18 バイト + SETWINDOWEXT (高さ 100・幅 200) + 線 (MOVETO・LINETO) + 終わり
const u16 = (v: number) => [v & 255, (v >> 8) & 255];
const u32 = (v: number) => [v & 255, (v >> 8) & 255, (v >> 16) & 255, (v >>> 24) & 255];
const rec = (fn: number, params: number[]) => [...u32(3 + params.length), ...u16(fn), ...params.flatMap(u16)];
const body = [...rec(0x020C, [100, 200]), ...rec(0x0214, [10, 10]), ...rec(0x0213, [90, 190]), ...rec(0x0000, [])];
const wmf = new Uint8Array([...u16(1), ...u16(9), ...u16(0x300), ...u32((18 + body.length) / 2), ...u16(0), ...u32(5), ...u16(0), ...body]);

describe('WMF の大きさと、.ppt の予備の図', () => {
  it('SETWINDOWEXT から幅・高さ', () => {
    expect(wmfExtent(wmf)).toEqual([200, 100]);
  });
  it('「対応しない」とされた WMF を SVG の data: URL にする。PNG などはこれまでどおり、知らない形式は出さない', () => {
    const u = dataUrl({ id: 'a', mimeType: 'image/wmf', bytes: wmf, unsupported: true });
    expect(u).toMatch(/^data:image\/svg\+xml;base64,/);
    expect(atob(u!.split(',')[1])).toMatch(/<svg[^>]*viewBox="0 0 200 100"/);
    expect(dataUrl({ id: 'b', mimeType: 'image/png', bytes: new Uint8Array([1, 2]) })).toBe('data:image/png;base64,AQI=');
    expect(dataUrl({ id: 'c', mimeType: 'application/x-ole-storage', bytes: new Uint8Array([1]), unsupported: true })).toBeUndefined();
  });
});

describe.skipIf(!has)('POI の見本 (.doc)', () => {
  const draw = async (f: string) => {
    const b = fs.readFileSync(path.join(FX, f));
    const m = readDoc(readCfb(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer));
    const svgs: string[] = [];
    vi.spyOn(URL, 'createObjectURL').mockImplementation((x: Blob | MediaSource) => { svgs.push((x as Blob).type); return 'blob:' + svgs.length; });
    const host = document.createElement('div');
    await renderDoc(m, host, [] as OfficeUrls);
    vi.restoreAllMocks();
    return { host, svgs };
  };
  it('word_with_embeded.doc: EMF の図 4 枚を描く (札にしない)', async () => {
    const { host, svgs } = await draw('word_with_embeded.doc');
    expect(host.querySelectorAll('img.ofd-docimg').length).toBe(4);
    expect(host.querySelectorAll('.oc-ph').length).toBe(0);
    expect(svgs.filter(t => t === 'image/svg+xml').length).toBe(4);
  });
  it('Bug50936_1.doc: WMF の図 9 枚を描く', async () => {
    const { host } = await draw('Bug50936_1.doc');
    expect(host.querySelectorAll('img.ofd-docimg').length).toBe(9);
    expect(host.querySelectorAll('.oc-ph').length).toBe(0);
  });
});
