// 【追加 0.5631】速さのレビュー 14 巡目の 1 回目 (127 回目)
//   R1 短いバイト列を読む TextDecoder を使い回す (書庫の名前・DGN・DWF の文字)
//   R2 CSV の区切り・改行を文字の番号で探す
import { describe, expect, test } from 'vitest';
import { textDecoder, sjisStrict, decodeShortText } from '../../src/common/text/encoding';
import { ZipReader } from '../../src/common/archive/zip';
import { parseDelimited } from '../../src/office-core/office-open';

/** 名前のバイト列をそのまま書いた、格納 (無圧縮) の ZIP。flags の 0x800 (UTF-8 の印) は付けない */
function rawZip(names: Uint8Array[]): ArrayBuffer {
  const parts: number[] = [], cen: number[] = [];
  const u16 = (a: number[], v: number) => a.push(v & 255, v >> 8 & 255);
  const u32 = (a: number[], v: number) => a.push(v & 255, v >> 8 & 255, v >> 16 & 255, v >>> 24 & 255);
  for (const nm of names) {
    const off = parts.length;
    u32(parts, 0x04034b50); u16(parts, 10); u16(parts, 0); u16(parts, 0); u16(parts, 0); u16(parts, 0x21);
    u32(parts, 0); u32(parts, 0); u32(parts, 0); u16(parts, nm.length); u16(parts, 0); parts.push(...nm);
    u32(cen, 0x02014b50); u16(cen, 20); u16(cen, 10); u16(cen, 0); u16(cen, 0); u16(cen, 0); u16(cen, 0x21);
    u32(cen, 0); u32(cen, 0); u32(cen, 0); u16(cen, nm.length); u16(cen, 0); u16(cen, 0); u16(cen, 0); u16(cen, 0); u32(cen, 0); u32(cen, off); cen.push(...nm);
  }
  const end: number[] = [];
  u32(end, 0x06054b50); u16(end, 0); u16(end, 0); u16(end, names.length); u16(end, names.length); u32(end, cen.length); u32(end, parts.length); u16(end, 0);
  return new Uint8Array([...parts, ...cen, ...end]).buffer;
}
const SJIS_SHASHIN = [0x8e, 0xca, 0x90, 0x5e];   // 「写真」
const ascii = (s: string) => [...s].map(c => c.charCodeAt(0));

describe('R1 TextDecoder の使い回し', () => {
  test('同じ文字コード・fatal なら同じ読み手。fatal の有無は別', () => {
    expect(textDecoder('utf-8', true)).toBe(textDecoder('utf-8', true));
    expect(textDecoder('utf-8')).not.toBe(textDecoder('utf-8', true));
  });
  test('fatal の読み手は、読めずに例外を出した後も正しく読む', () => {
    const d = textDecoder('utf-8', true);
    expect(() => d.decode(new Uint8Array([0xe3, 0x81]))).toThrow();   // 途中で切れた UTF-8
    expect(d.decode(new Uint8Array([0xe3, 0x81, 0x82]))).toBe('あ');
    expect(sjisStrict(new Uint8Array([0x82]))).toBeNull();
    expect(sjisStrict(new Uint8Array(SJIS_SHASHIN))).toBe('写真');
    expect(decodeShortText(new Uint8Array([0xe5, 0x86, 0x99]))).toBe('写');
  });
  test('Shift_JIS の名前の書庫 (2,000 件) を名前ごとに正しく読む', () => {
    const names = Array.from({ length: 2000 }, (_, i) => new Uint8Array([...ascii('PHOTO/'), ...SJIS_SHASHIN, ...ascii(String(i).padStart(4, '0') + '.JPG')]));
    const list = ZipReader.listEntries(rawZip(names));
    expect(list).toHaveLength(2000);
    expect(list[0].name).toBe('PHOTO/写真0000.JPG');
    expect(list[1999].name).toBe('PHOTO/写真1999.JPG');
  });
  test('印の無い UTF-8 の名前 (macOS の圧縮) は UTF-8 で読む', () => {
    const enc = new TextEncoder();
    const list = ZipReader.listEntries(rawZip([enc.encode('写真/a.jpg'), enc.encode('図面/b.dxf')]));
    expect(list.map(e => e.name)).toEqual(['写真/a.jpg', '図面/b.dxf']);
  });
});

/** 0.5621 までの parseDelimited (区切りを text[e] で比べる)。新しいものと同じ結果になるかを比べる */
function oldParse(text: string, delim: string, maxCells: number) {
  const rows: string[][] = [];
  const n = text.length;
  let row: string[] = [], i = 0, cells = 0, unclosed = 0;
  const add = (v: string) => { if (cells + row.length >= maxCells) return false; row.push(v); return true; };
  while (i < n) {
    let v;
    if (text.charCodeAt(i) === 34) {
      let j = i + 1, s = '';
      for (;;) {
        const k = text.indexOf('"', j);
        if (k < 0) { s += text.slice(j); j = n; unclosed = rows.length + 1; break; }
        s += text.slice(j, k);
        if (text.charCodeAt(k + 1) === 34) { s += '"'; j = k + 2; continue; }
        j = k + 1;
        break;
      }
      let e = j;
      while (e < n && text[e] !== delim && text[e] !== '\n' && text[e] !== '\r') e++;
      v = s + text.slice(j, e);
      i = e;
    } else {
      let e = i;
      while (e < n && text[e] !== delim && text[e] !== '\n' && text[e] !== '\r') e++;
      v = text.slice(i, e);
      i = e;
    }
    if (!add(v)) return { rows, cut: true, unclosed: unclosed || undefined };
    if (i >= n) break;
    if (text[i] === delim) { i++; if (i >= n && !add('')) return { rows, cut: true, unclosed: unclosed || undefined }; continue; }
    if (text[i] === '\r' && text[i + 1] === '\n') i++;
    i++;
    rows.push(row);
    cells += row.length;
    row = [];
  }
  if (row.length) rows.push(row);
  return { rows, cut: false, unclosed: unclosed || undefined };
}

describe('R2 CSV の区切りを文字の番号で探す', () => {
  test('引用符・改行 (CRLF・LF・CR)・区切りの違い・上限で、前の読み方と同じ', () => {
    let seed = 7;
    const rnd = (n: number) => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed % n; };
    const pieces = ['a', '測点', '12.5', ',', '\t', ';', '"', '""', '\r\n', '\n', '\r', ' ', '', 'x"y', '\u{20BB7}'];
    for (let t = 0; t < 400; t++) {
      let s = '';
      const len = rnd(60);
      for (let k = 0; k < len; k++) s += pieces[rnd(pieces.length)];
      for (const d of [',', '\t', ';', '\n', '||', '\u{20BB7}']) {
        const max = [3, 10, 1e6][t % 3];
        expect(parseDelimited(s, d, max)).toEqual(oldParse(s, d, max));
      }
    }
  });
  test('ふつうの CSV', () => {
    expect(parseDelimited('a,b\r\n"c,d",e\n', ',', 100).rows).toEqual([['a', 'b'], ['c,d', 'e']]);
    expect(parseDelimited('a,', ',', 100).rows).toEqual([['a', '']]);
  });
});
