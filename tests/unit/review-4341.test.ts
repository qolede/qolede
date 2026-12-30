// @vitest-environment happy-dom
// 【追加 0.4341】64 回目のコード全体レビュー (速さ 2/2)。R1 大きな RTF の縮小画像は頭だけを読む
import { describe, expect, test } from 'vitest';
import { OfficeThumb } from '../../src/app/shell/thumbnails';
import { readRtf } from '../../src/office-core/word/rtf';
import { RTF_THUMB_BYTES } from '../../src/common/limits';

const bytes = (s: string) => { const u = new TextEncoder().encode(s); return u.buffer.slice(u.byteOffset, u.byteOffset + u.byteLength) as ArrayBuffer; };
/** 段落 n 個の RTF (頭に書体と色の表) */
function rtf(n: number, pictAt = -1) {
  const head = '{\\rtf1\\ansi\\deff0{\\fonttbl{\\f0 MS Mincho;}}{\\colortbl;\\red255\\green0\\blue0;}\\paperw11905\\paperh16837\\margl1700\\margr1700\n';
  const parts = [head];
  for (let i = 0; i < n; i++) {
    if (i === pictAt) parts.push('{\\pict\\pngblip ' + '00'.repeat(64) + '}\n');
    parts.push('\\pard\\cf1 第' + i + '条 段落の本文はここに書く。\\par\n');
  }
  parts.push('}');
  return parts.join('');
}

describe('R1 OfficeThumb.rtfHead', () => {
  const n = Math.ceil(RTF_THUMB_BYTES / 40) + 2000;
  test('RTF_THUMB_BYTES 以下はそのまま', () => {
    const b = bytes(rtf(10));
    expect(OfficeThumb.rtfHead(b)).toBe(b);
  });
  test('大きな RTF は頭の RTF_THUMB_BYTES 以内 (改行か } で切る) だけを読み、頭の段落・書式・用紙は全部読んだときと同じ', () => {
    const b = bytes(rtf(n));
    expect(b.byteLength).toBeGreaterThan(RTF_THUMB_BYTES);
    const h = OfficeThumb.rtfHead(b);
    expect(h.byteLength).toBeLessThanOrEqual(RTF_THUMB_BYTES);
    expect([10, 125].includes(new Uint8Array(h)[h.byteLength - 1])).toBe(true);
    const a: any = readRtf(new Uint8Array(b), []), c: any = readRtf(new Uint8Array(h), []);
    expect(c.blocks.length).toBeLessThan(a.blocks.length);
    expect(JSON.stringify(c.blocks.slice(0, 200))).toBe(JSON.stringify(a.blocks.slice(0, 200)));
    expect({ ...c.sects[0], cpEnd: 0 }).toEqual({ ...a.sects[0], cpEnd: 0 });
  });
  test('頭に図 (\\pict) がある・RTF でないものは全部読む', () => {
    const p = bytes(rtf(n, 5));
    expect(OfficeThumb.rtfHead(p)).toBe(p);
    const x = bytes('x'.repeat(RTF_THUMB_BYTES + 10));
    expect(OfficeThumb.rtfHead(x)).toBe(x);
  });
});
