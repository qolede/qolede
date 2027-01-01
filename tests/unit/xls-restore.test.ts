// 図形を除いた写しで開いた .xls に、コメントと開いていたシートを戻す。入力はこの中で組み立てる
import fs from 'node:fs';
import { describe, expect, it } from 'vitest';
import { decodePackBytes } from '../../tools/pack-codec.mjs';
import { readXlsNotes, restoreXlsNotes } from '../../src/app/formats/office/xls-restore';

const u16 = (v: number) => [v & 255, (v >> 8) & 255];
const u32 = (v: number) => [...u16(v & 0xFFFF), ...u16(v >>> 16)];
const rec = (id: number, p: number[] = []) => [...u16(id), ...u16(p.length), ...p];
const bof = (dt: number) => rec(0x0809, [...u16(0x0600), ...u16(dt), ...new Array(12).fill(0)]);
const eof = rec(0x000a);
const str = (s: string) => [...s].map((c) => c.charCodeAt(0));
// 2 枚目が開いていたシート。コメントは 1 枚目の B3
const sheet1 = [...bof(0x10),
  ...rec(0x005d, [...u16(0x15), ...u16(0x12), ...u16(0x19), ...u16(1), ...new Array(14).fill(0), ...u32(0)]),
  ...rec(0x01b6, [...u16(0), ...u16(0), ...new Array(6).fill(0), ...u16(4), ...u16(16), ...u32(0)]),
  ...rec(0x003c, [0, ...str('memo')]), ...rec(0x003c, new Array(16).fill(0)),
  ...rec(0x001c, [...u16(2), ...u16(1), ...u16(0), ...u16(1), ...u16(2), 0, ...str('me'), 0]), ...eof];
const sheet2 = [...bof(0x10), ...eof];
function xls(): ArrayBuffer {
  const bound = (at: number, name: string) => rec(0x0085, [...u32(at), 0, 0, name.length, 0, ...str(name)]);
  const window1 = rec(0x003d, [...u16(0), ...u16(0), ...u16(0), ...u16(0), ...u16(0x38), ...u16(1), ...u16(0), ...u16(1), ...u16(600)]);
  const head = (a: number, b: number) => [...bof(5), ...window1, ...bound(a, 'S1'), ...bound(b, 'S2'), ...eof];
  const n = head(0, 0).length;
  const stream = [...head(n, n + sheet1.length), ...sheet1, ...sheet2];
  const SEC = 512, out = new Uint8Array(SEC * 11), v = new DataView(out.buffer);
  out.set([0xD0, 0xCF, 0x11, 0xE0, 0xA1, 0xB1, 0x1A, 0xE1]);
  v.setUint16(26, 3, true); v.setUint16(28, 0xFFFE, true); v.setUint16(30, 9, true); v.setUint16(32, 6, true);
  v.setUint32(44, 1, true); v.setUint32(48, 1, true); v.setUint32(56, 4096, true); v.setUint32(60, 0xFFFFFFFE, true); v.setUint32(68, 0xFFFFFFFE, true);
  out.fill(0xFF, 76, SEC + SEC);
  v.setUint32(76, 0, true);
  v.setUint32(SEC, 0xFFFFFFFD, true); v.setUint32(SEC + 4, 0xFFFFFFFE, true);
  for (let i = 2; i < 10; i++) v.setUint32(SEC + i * 4, i === 9 ? 0xFFFFFFFE : i + 1, true);
  const dir = SEC * 2;
  out.fill(0, dir, dir + SEC);
  const entry = (k: number, name: string, type: number, child: number, start: number, size: number) => {
    const o = dir + k * 128;
    [...name].forEach((c, i) => v.setUint16(o + i * 2, c.charCodeAt(0), true));
    v.setUint16(o + 64, name.length * 2 + 2, true); out[o + 66] = type; out[o + 67] = 1;
    v.setInt32(o + 68, -1, true); v.setInt32(o + 72, -1, true); v.setInt32(o + 76, child, true); v.setUint32(o + 116, start, true); v.setUint32(o + 120, size, true);
  };
  entry(0, 'Root Entry', 5, 1, 0xFFFFFFFE, 0);
  entry(1, 'Workbook', 2, -1, 2, 4096);
  out.set(stream, SEC * 3);
  return out.buffer;
}

describe('.xls のコメントと開くシートを戻す', () => {
  it('内蔵の読み取りで、コメントのセルと開いていたシートを得る', async () => {
    const got = await readXlsNotes(xls());
    expect(got.active).toBe('S2');
    expect([...got.sheets]).toEqual([['S1', [{ cellRef: 'B3', author: 'me', text: 'memo' }]]]);
  });
  it('表示のシートの読み出しを包んで付け直し、開いていたシートを出す', async () => {
    const went: number[] = [];
    const v: any = { sheetNames: ['S1', 'S2'], sheetIndex: 0, workbook: { getOrLoadWorksheet: async () => ({}) }, goToSheet: async (i: number) => { went.push(i); } };
    await restoreXlsNotes(v, xls());
    expect(went).toEqual([1]);
    expect(await v.workbook.getOrLoadWorksheet(0)).toMatchObject({ commentRefs: ['B3'], comments: [{ cellRef: 'B3', text: 'memo' }] });
    expect(await v.workbook.getOrLoadWorksheet(1)).toEqual({});
  });
  it('初めて出すシートを描く先読みの写しにも付ける', async () => {
    const preview: any = { worksheet: {} };
    const v: any = { sheetNames: ['S1', 'S2'], sheetIndex: 0, workbook: { getOrLoadWorksheet: async () => ({}), acquireWorksheetPreviewLease: async () => preview }, goToSheet: async () => {} };
    await restoreXlsNotes(v, xls());
    expect((await v.workbook.acquireWorksheetPreviewLease(0)).worksheet).toMatchObject({ commentRefs: ['B3'] });
  });
  it('埋め込みのライブラリに、包む先の名前がある (更新で無くなったら気づけるように)', () => {
    const all = Buffer.from(decodePackBytes(Buffer.from(fs.readFileSync('src/vendor/packs/qd-ooxml-pack.b64', 'utf8'), 'base64'))).toString();
    for (const name of ['async getOrLoadWorksheet(', 'async acquireWorksheetPreviewLease(', 'this.sheetViews.get(', 'async goToSheet(', 'commentRefs']) expect(all).toContain(name);
  });
});
