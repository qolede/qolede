// @vitest-environment happy-dom
// 【追加 0.3522】Word 6.0 / 95 の段落の書式 (スタイルの番号は 2 バイト)・表の行の書式 (sprm 190、TC 10 バイト・罫線 2 バイト)・
// WMF の図 (PICF 58 バイトの後に WMF) を読む (src/office-core/doc.ts の readDoc・readTap・brcWord6・docPicture)。
// 見本は Apache POI (Apache-2.0) の試験ファイル (tests/fixtures/poi-old-fetch.mjs が取ってくる。無ければその試験は飛ばす)。
// 列の幅・罫線は LibreOffice 24.2 で docx に書き出した tblGrid・tcBorders と同じ値
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { readCfb } from '../../src/office-core/cfb';
import { brcWord6, docSprmReader, readDoc, renderDoc } from '../../src/office-core/doc';
import type { OfficeUrls } from '../../src/office-core/prelude';
const ops6 = (u8: Uint8Array) => { const v = docSprmReader(1)(u8, 0, u8.length); const out: number[][] = []; for (let i = 0; i < v.length; i += 4) out.push([...v.subarray(i, i + 4)]); return out; };   // 【変更 0.9828】指図 (種類, a, b, c)

const FX = path.resolve(__dirname, '../fixtures/poi-old');
const has = fs.existsSync(path.join(FX, 'Bug50955.doc')) && fs.existsSync(path.join(FX, 'Bug60942.doc'));
const open = (f: string) => { const b = fs.readFileSync(path.join(FX, f)); return readDoc(readCfb(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer)); };
const rows = (m: ReturnType<typeof readDoc>) => m.blocks.filter(b => b.row);

describe('小道具', () => {
  it('Word 6 の罫線 (2 バイト) を Word 97 の形に直す', () => {
    // 太さ 2 (1.5 pt = 1/8 pt で 12)・種類 1・色 16 (灰色)
    expect(brcWord6(2 | (1 << 3) | (16 << 6))).toEqual({ w: 12, type: 1, ico: 16 });
    // 太さの欄が 6・7 は破線・点線 (太さ 0.75 pt)
    expect(brcWord6(6 | (1 << 3))).toEqual({ w: 6, type: 6, ico: 0 });
    expect(brcWord6(0)).toEqual({ w: 0, type: 0, ico: 0 });
  });
  it('表の行の書式 (190)・塗り (191) を Word 97 の番号に直す', () => {
    const u8 = new Uint8Array([190, 4, 0, 1, 0, 0, 191, 2, 0, 0]);
    expect(ops6(u8)).toEqual([[53, 3, 6, 0], [55, 8, 10, 0]]);   // 範囲 3〜6・8〜10
  });
});

describe.skipIf(!has)('POI の見本', () => {
  it('Bug60942.doc (Word 95): 2 列の表の列の幅', () => {
    const r = rows(open('Bug60942.doc'));
    expect(r.length).toBeGreaterThan(0);
    expect(r[0].tap!.cells!.map(c => c.w)).toEqual([3969, 5173]);
  });
  it('Bug50955.doc (Word 6): 表の列の幅と罫線、WMF の図', async () => {
    const m = open('Bug50955.doc');
    expect(m.word6).toBe(true);
    const r = rows(m);
    expect(r.length).toBe(1);
    const cells = r[0].tap!.cells!;
    expect(cells.map(c => c.w)).toEqual([709, 2977]);
    expect(cells[0].brc!.t).toEqual({ w: 12, type: 1, ico: 15 });   // 1.5 pt・灰色 (#808080)
    const urls = [] as OfficeUrls;
    const host = document.createElement('div');
    await renderDoc(m, host, urls);
    const td = host.querySelectorAll('td');
    expect(td.length).toBe(2);
    expect((td[0] as HTMLElement).style.borderTop).toBe('1.5pt solid #808080');
    const img = host.querySelector<HTMLImageElement>('img.ofd-docimg');
    expect(img).not.toBeNull();
    expect(parseFloat(img!.style.width)).toBeCloseTo(700 * 655 / 1000 / 15, 3);   // 目標の幅 700 twip × 横の倍率 65.5 %
    expect(host.querySelector('.oc-ph')).toBeNull();
    expect(urls.length).toBeGreaterThan(0);
  });
});
