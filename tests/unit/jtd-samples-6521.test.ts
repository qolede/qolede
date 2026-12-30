// @vitest-environment happy-dom
// 【追加 0.6521】一太郎の見本 (19,450 文書) を通しで読んで見つかった直し。見本は使わず、形だけを合成して確かめる。
//   1 埋め込みの画像: 頭が 04・07・08 00 01 00 のもの、元の場所の後ろの数が 2 (中身が 48 バイト後ろ) のもの、終わりの印の無い JPEG、EMF の絵
//   2 図 (\x03EmbeddedPress): EMF を 2 つ以上の注釈に分けたもの、"ENHMETA" の包み、模様のブラシ、大きな座標の EMF
//   3 本文の無い文書・中身の散らばった .jtd・所有者ファイル (~$)・中身が RTF の .jtd
import { describe, expect, test } from 'vitest';
import { Jtd } from '../../src/office-core/jtd/entry';
import { OfficeCore } from '../../src/office-core/index';
import { crc32 } from '../../src/common/archive/crc32';

const le32 = (v: number) => [v & 255, v >>> 8 & 255, v >>> 16 & 255, v >>> 24 & 255];
const le16 = (v: number) => [v & 255, v >> 8 & 255];
const be32 = (v: number) => [v >>> 24 & 255, v >>> 16 & 255, v >>> 8 & 255, v & 255];
const ascii = (s: string) => [...s].map(c => c.charCodeAt(0));

/** 埋め込みの Contents (画像)。head: 先頭のバイト、extra: 元の場所の後ろの数 (24 バイトの欄の数) */
function contents(data: number[], head = 9, extra = 0, path = 'C:\\TEMP\\IMG1.tmp') {
  const L = path.length;
  const b = [head, 0, 1, 0, ...Array(12).fill(0), L, ...ascii(path), 0, 1, ...le32(extra), 0, 1, ...le32(640), ...le32(480), ...Array(4).fill(0)];
  while (b.length < 42 + L - 4 + 24 * extra) b.push(0);
  b.push(...le32(data.length), ...data);
  return new Uint8Array(b);
}
/** 走査の前までの形の正しい JPEG (終わりの印 FF D9 は付けない) */
const jpeg = () => [0xFF, 0xD8, 0xFF, 0xC0, 0, 17, 8, 0, 30, 0, 40, 3, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1, 0xFF, 0xDA, 0, 12, 3, 1, 0, 2, 0x11, 3, 0x11, 0, 63, 0, 1, 2, 3, 4];
function png() {
  const chunk = (type: string, body: number[]) => { const t = [...ascii(type), ...body]; return [...be32(body.length), ...t, ...be32(crc32(new Uint8Array(t)))]; };
  return [137, 80, 78, 71, 13, 10, 26, 10, ...chunk('IHDR', [...be32(2), ...be32(3), 8, 2, 0, 0, 0]), ...chunk('IDAT', [1, 2, 3]), ...chunk('IEND', [])];
}
/** EMF (頭 108 バイト + 命令 + 終わり)。bounds: 右下の座標 */
function emf(records: number[][], bounds = [99, 49]) {
  const body = records.flat(), eof = [...le32(14), ...le32(20), 0, 0, 0, 0, ...le32(16), ...le32(20)];
  const total = 108 + body.length + eof.length;
  const h = [...le32(1), ...le32(108), ...le32(0), ...le32(0), ...le32(bounds[0]), ...le32(bounds[1]), ...le32(0), ...le32(0), ...le32(1000), ...le32(500),
    ...ascii(' EMF'), ...le32(0x10000), ...le32(total), ...le32(records.length + 2)];
  while (h.length < 108) h.push(0);
  return [...h, ...body, ...eof];
}
const rec = (type: number, ...vals: number[]) => [...le32(type), ...le32(8 + vals.length * 4), ...vals.flatMap(le32)];
/** METAFILE の包み + WMF の頭 + EMF を n 個の注釈 (WMFC) に分けたもの */
function metafile(e: number[], n: number) {
  const out = [...ascii('METAFILE'), ...Array(40).fill(0)];
  out.push(...le16(1), ...le16(9), ...le16(0x300), ...le32(0), ...le16(0), ...le32(0), ...le16(0));   // WMF の頭 (18 バイト)
  const step = Math.ceil(e.length / n);
  for (let k = 0; k < n; k++) {
    const part = e.slice(k * step, (k + 1) * step), rest = e.length - (k + 1) * step;
    const r = [...le16(0x626), ...le16(15), ...le16(34 + part.length), ...ascii('WMFC'), ...le32(1), ...le32(0x10000), ...le16(0), ...le32(0),
      ...le32(n), ...le32(part.length), ...le32(Math.max(0, rest)), ...le32(e.length), ...part];
    if (r.length % 2) r.push(0);
    out.push(...le32((r.length + 4) / 2), ...r);
  }
  out.push(...le32(3), ...le16(0));   // WMF の終わり
  return new Uint8Array(out);
}

describe('埋め込みの画像 (1)', () => {
  test('頭が 08 00 01 00 で、終わりの印の無い JPEG も読む', () => {
    for (const head of [4, 7, 8, 9]) {
      const im = Jtd.embeddedImage(contents(jpeg(), head));
      expect(im && [im.mime, im.width, im.height]).toEqual(['image/jpeg', 40, 30]);
    }
    expect(Jtd.embeddedImage(contents(jpeg(), 3))).toBeNull();   // 見本に無い頭は今までどおり読まない
  });
  test('元の場所の後ろの数が 2 なら、中身は 48 バイト後ろから', () => {
    const im = Jtd.embeddedImage(contents(png(), 9, 2));
    expect(im && [im.mime, im.width, im.height]).toEqual(['image/png', 2, 3]);
  });
  test('EMF の絵は SVG にして画像として出す', () => {
    const im = Jtd.embeddedImage(contents(emf([]), 9, 0, 'C:\\TEMP\\LOGO.emf'));
    expect(im && [im.mime, im.width, im.height]).toEqual(['image/svg+xml', 100, 50]);
    expect(im?.svg).toMatch(/^<svg /);
  });
});

describe('図 (2)', () => {
  test('2 つ・3 つの注釈に分けた EMF をつないで描く', () => {
    const e = emf([rec(94, 1, 0, 0, 0, 0, 0), rec(37, 1)]);
    for (const n of [1, 2, 3]) expect(Jtd.parseEmbeddedPress(metafile(e, n))?.format).toBe('emf');
  });
  test('模様のブラシ (CreateDIBPatternBrushPt) を選んでも図を捨てない (灰色で塗る近似)', () => {
    const v = Jtd.emfSvg(new Uint8Array(emf([rec(94, 1, 0, 0, 0, 0, 0), rec(37, 1)])), 0, emf([rec(94, 1, 0, 0, 0, 0, 0), rec(37, 1)]).length, 100, false);
    expect(v?.unsupportedRecords).toContain(94);
  });
  test('"ENHMETA" の包みの後ろの EMF', () => {
    const e = emf([]);
    const b = new Uint8Array([...ascii('ENHMETA'), 0, ...Array(24).fill(0), ...e]);
    expect(Jtd.parseEmbeddedPress(b)?.format).toBe('emf');
  });
  test('座標が大きく、画素の上限 (4,000 万) を超える EMF も描く (SVG にするので)', () => {
    const e = new Uint8Array(emf([], [8277, 8177]));
    expect(Jtd.emfSvg(e, 0, e.length, 100, true)?.width).toBe(8278);
  });
});

// 複合文書 (CFB) を作る (review-0848-office の作り方と同じ。流れは 4 KB ずつ)
function cfb(streams: { name: string; data: Uint8Array }[]) {
  const SEC = 512, per = 8;
  const n = 2 + streams.length * per;
  const u8 = new Uint8Array(SEC * (1 + n)), dv = new DataView(u8.buffer);
  u8.set([0xD0, 0xCF, 0x11, 0xE0, 0xA1, 0xB1, 0x1A, 0xE1], 0);
  dv.setUint16(24, 0x3E, true); dv.setUint16(26, 3, true); dv.setUint16(28, 0xFFFE, true); dv.setUint16(30, 9, true); dv.setUint16(32, 6, true);
  dv.setUint32(44, 1, true); dv.setUint32(48, 1, true); dv.setUint32(56, 4096, true); dv.setUint32(60, 0xFFFFFFFE, true); dv.setUint32(68, 0xFFFFFFFE, true);
  for (let i = 0; i < 109; i++) dv.setUint32(76 + i * 4, i === 0 ? 0 : 0xFFFFFFFF, true);
  const sec = (i: number) => SEC * (1 + i);
  for (let i = 0; i < SEC / 4; i++) dv.setUint32(sec(0) + i * 4, 0xFFFFFFFF, true);
  dv.setUint32(sec(0), 0xFFFFFFFD, true); dv.setUint32(sec(0) + 4, 0xFFFFFFFE, true);
  const entry = (i: number, name: string, type: number, child: number, right: number, start: number, size: number) => {
    const o = sec(1) + i * 128;
    for (let k = 0; k < name.length; k++) dv.setUint16(o + k * 2, name.charCodeAt(k), true);
    dv.setUint16(o + 64, (name.length + 1) * 2, true); u8[o + 66] = type; u8[o + 67] = 1;
    dv.setUint32(o + 68, 0xFFFFFFFF, true); dv.setUint32(o + 72, right, true); dv.setUint32(o + 76, child, true);
    dv.setUint32(o + 116, start, true); dv.setUint32(o + 120, size, true);
  };
  entry(0, 'Root Entry', 5, 1, 0xFFFFFFFF, 0xFFFFFFFE, 0);
  streams.forEach((s, k) => {
    const first = 2 + k * per;
    for (let i = 0; i < per; i++) dv.setUint32(sec(0) + (first + i) * 4, i === per - 1 ? 0xFFFFFFFE : first + i + 1, true);
    u8.set(s.data.subarray(0, SEC * per), sec(first));
    entry(1 + k, s.name, 2, 0xFFFFFFFF, k + 1 < streams.length ? 2 + k : 0xFFFFFFFF, first, SEC * per);
  });
  return u8.buffer as ArrayBuffer;
}
const open = (name: string, ab: ArrayBuffer) => OfficeCore.open(new File([ab], name), ab).then((d: any) => d, (e: Error) => e);

describe('開けない・読めない文書の扱い (3)', () => {
  test('本文の無い一太郎文書は空の 1 ページで開き、そう知らせる', async () => {
    const d = await open('空.jtd', cfb([{ name: 'DocumentViewStyles', data: new Uint8Array(64) }, { name: 'DocumentEditStyles', data: new Uint8Array(56) }]));
    expect(d.format).toBe('jtd');
    const host = document.createElement('div');
    await d.render(host);
    expect(host.textContent).toContain('この一太郎の文書には本文がありません');
    d.destroy();
  });
  test('中身が一様に散らばった .jtd は「壊れているか暗号化」と伝える', async () => {
    let x = 12345;
    const b = new Uint8Array(16384).map(() => (x = (x * 1103515245 + 12345) >>> 0) >>> 24);
    const e = await open('壊れ.jtd', b.buffer);
    expect(e.message).toMatch(/壊れているか、暗号化されている見込み/);
  });
  test('所有者ファイル (~$ で始まる 162 バイト)', async () => {
    const b = new Uint8Array(162); b[0] = 4; b.set([0x83, 0x65, 0x83, 0x58], 1);
    const e = await open('~$文書.jtd', b.buffer);
    expect(e.message).toMatch(/所有者ファイル/);
  });
  test('中身が RTF の .jtd は RTF として読む', async () => {
    const t = new TextEncoder().encode('{\\rtf1\\ansi\\deff0{\\fonttbl{\\f0 MS Mincho;}}\\f0 ABC\\par}');
    const d = await open('RTF.jtd', t.buffer as ArrayBuffer);
    expect(d.format).toBe('rtf');
    d.destroy();
  });
});
