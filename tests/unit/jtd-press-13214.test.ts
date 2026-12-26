// @vitest-environment happy-dom
// 【追加 0.13214】一太郎・花子に貼った図の控え (\x03EmbeddedPress) のうち、前からの読みでは白紙になる・画像が欠ける・命令が多すぎる EMF を、
// 単体の EMF の読み (0.12401 の metafile_play.rs) で描く。見本は使わず、形だけを合成して確かめる。
//   1 画像 (StretchDIBits) だけの控え: 0.12421 までは図形が 1 つも無い SVG になり、知らせも出なかった
//   2 線と画像のある控え: 線だけが出て画像が欠けていた
//   3 命令が 10,000 を超える控え: 読まなかった
//   4 前からの読みで形が描ける控えは、前と同じ SVG のまま
//   5 先頭のバイトが 10 の Contents の画像
import { describe, expect, test } from 'vitest';
import { Jtd } from '../../src/office-core/jtd';

const le32 = (v: number) => [v & 255, v >>> 8 & 255, v >>> 16 & 255, v >>> 24 & 255];
const ascii = (s: string) => [...s].map(c => c.charCodeAt(0));
// EMF (頭 108 バイト + 命令 + 終わり)。枠は 10 × 5 mm
function emf(records: number[][]) {
  const body = records.flat(), eof = [...le32(14), ...le32(20), 0, 0, 0, 0, ...le32(16), ...le32(20)];
  const total = 108 + body.length + eof.length;
  const h = [...le32(1), ...le32(108), ...le32(0), ...le32(0), ...le32(99), ...le32(49), ...le32(0), ...le32(0), ...le32(1000), ...le32(500),
    ...ascii(' EMF'), ...le32(0x10000), ...le32(total), ...le32(records.length + 2)];
  while (h.length < 108) h.push(0);
  return [...h, ...body, ...eof];
}
const rec = (type: number, ...vals: number[]) => [...le32(type), ...le32(8 + vals.length * 4), ...vals.flatMap(le32)];
// 2 × 2 画素の 24 ビットの画像を、(0,0) から 100 × 50 に広げて置く命令 (StretchDIBits)
function picture() {
  const bmi = [...le32(40), ...le32(2), ...le32(2), 1, 0, 24, 0, ...Array(24).fill(0)];
  const bits = [255, 0, 0, 0, 255, 0, 0, 0, 0, 0, 255, 255, 255, 255, 0, 0];
  const head = [...le32(0), ...le32(0), ...le32(99), ...le32(49), ...le32(0), ...le32(0), ...le32(0), ...le32(0), ...le32(2), ...le32(2),
    ...le32(80), ...le32(40), ...le32(120), ...le32(16), ...le32(0), ...le32(0xCC0020), ...le32(100), ...le32(50)];
  return [...le32(81), ...le32(80 + 40 + 16), ...head, ...bmi, ...bits];
}
const line = () => [rec(27, 10, 10, 0, 0), rec(54, 90, 40)];   // MoveToEx・LineTo
const wrap = (e: number[]) => new Uint8Array([...ascii('ENHMETA'), 0, ...Array(24).fill(0), ...e]);

describe('貼った図の控え (EMF)', () => {
  test('画像だけの控えは、画像を描く (前は白紙)', () => {
    const v = Jtd.parseEmbeddedPress(wrap(emf([picture()])));
    expect(v?.format).toBe('emf');
    expect(v?.svg).toContain('<image');
    expect(v && v.width > 0 && v.height > 0).toBe(true);
    expect(v?.unsupportedRecords).toEqual([]);
  });
  test('線と画像のある控えは、両方を描く (前は線だけ)', () => {
    const v = Jtd.parseEmbeddedPress(wrap(emf([...line(), picture()])));
    expect(v?.svg).toContain('<image');
    expect(v?.svg).toContain('<path');
  });
  test('命令が 10,000 を超える控えも描く (前は読まなかった)', () => {
    const many: number[][] = [];
    for (let i = 0; i < 5100; i++) many.push(rec(27, i % 90, 10, 0, 0), rec(54, i % 90 + 5, 40));
    const v = Jtd.parseEmbeddedPress(wrap(emf(many)));
    expect(v?.format).toBe('emf');
    expect(v?.svg).toContain('<path');
  });
  test('前からの読みで形が描ける控えは、前と同じ', () => {
    const e = emf(line());
    const v = Jtd.parseEmbeddedPress(wrap(e)), old = Jtd.emfSvg(new Uint8Array(e), 0, e.length, 10000, true);
    expect(v?.svg).toBe(old?.svg);
    expect(v?.svg).toContain('viewBox="0 0 100 50"');
  });
  test('描く物の無い控えは、前と同じ (白紙のまま)', () => {
    const e = emf([]);
    expect(Jtd.parseEmbeddedPress(wrap(e))?.svg).toBe(Jtd.emfSvg(new Uint8Array(e), 0, e.length, 10000, true)?.svg);
  });
});

describe('Contents の画像', () => {
  test('先頭のバイトが 10 でも読む', () => {
    const path = 'C:\\TEMP\\IMG1.tmp', gif = [...ascii('GIF89a'), 4, 0, 3, 0, 0, 0, 0, 0x2C, 0, 0, 0, 0, 4, 0, 3, 0, 0, 2, 2, 0x4C, 0x01, 0, 0x3B];
    const b = [10, 0, 1, 0, ...Array(12).fill(0), path.length, ...ascii(path), 0, 1, ...le32(0), 0, 1, ...le32(640), ...le32(480), ...Array(4).fill(0)];
    while (b.length < 42 + path.length - 4) b.push(0);
    b.push(...le32(gif.length), ...gif);
    const im = Jtd.embeddedImage(new Uint8Array(b));
    expect(im && [im.mime, im.width, im.height]).toEqual(['image/gif', 4, 3]);
  });
});
