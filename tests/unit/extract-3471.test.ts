// 【追加 0.3471】検査用の書類を抜き出す (common/zip-write・common/extract-pack)
import { describe, expect, test } from 'vitest';
import { dosDateTime, zipCrcOf, zipFits, zipParts, zipStored, ZIP_WRITE_MAX_BYTES } from '../../src/common/archive/write';
import { crc32, crc32Next } from '../../src/common/archive/crc32';
import { ZipReader } from '../../src/common/archive/zip';
import { extractEntryName, extractReadme, extractZipName, searchResultCsv, uniqueEntryNames } from '../../src/common/delivery/extract-pack';
import { partsToZip } from '../../src/office-core/ooxml/flat-opc';
import { zipStored3470 } from './ref/parts-to-zip-3470';

const enc = new TextEncoder();

describe('ZIP を書く', () => {
  test('中身がすべて手元にあるときは 0.3470 までの partsToZip と同じバイト', () => {
    const files = [{ name: '[Content_Types].xml', data: enc.encode('<Types/>') }, { name: 'word/document.xml', data: enc.encode('<w:document>日本語</w:document>') }, { name: '空', data: new Uint8Array(0) }];
    expect(zipStored(files)).toEqual(zipStored3470(files));
    const z = partsToZip([{ name: 'word/document.xml', type: 'application/xml', data: enc.encode('<a/>') }]);
    expect(ZipReader.listEntries(z.buffer as ArrayBuffer).map(e => e.name)).toEqual(['[Content_Types].xml', 'word/document.xml']);
  });
  test('Blob の部品でつないでも読める (名前は UTF-8、日時も入る)', async () => {
    const a = enc.encode('写真'.repeat(1000)), b = new Blob([enc.encode('PDF の中身')]);
    const when = new Date(2026, 11, 12, 14, 30, 20).getTime();
    const parts = zipParts([
      { name: '抜き出しについて.txt', data: a, crc: crc32(a), mtime: when },
      { name: 'MYDATA/PHOTO/PIC/P0000001.JPG', data: b, crc: (await zipCrcOf(b))!, mtime: when }
    ]);
    const blob = new Blob(parts as BlobPart[]);
    const u8 = new Uint8Array(await blob.arrayBuffer());
    const list = ZipReader.listEntries(u8.buffer as ArrayBuffer);
    expect(list.map(e => e.name)).toEqual(['抜き出しについて.txt', 'MYDATA/PHOTO/PIC/P0000001.JPG']);
    expect(list[1].method).toBe(0);
    expect(list[1].uSize).toBe(b.size);
    expect(list[1].crc).toBe(crc32(enc.encode('PDF の中身')));
    const dv = new DataView(u8.buffer);
    expect(dv.getUint16(6, true) & 0x0800).toBe(0x0800);
    const [tm, dt] = dosDateTime(when);
    expect(dv.getUint16(10, true)).toBe(tm);
    expect(dv.getUint16(12, true)).toBe(dt);
    expect(dt >> 9).toBe(46); expect((dt >> 5) & 15).toBe(12); expect(dt & 31).toBe(12);
    expect(tm >> 11).toBe(14); expect((tm >> 5) & 63).toBe(30); expect((tm & 31) * 2).toBe(20);
  });
  test('CRC を少しずつ計算しても同じ。止めると null', async () => {
    const big = new Uint8Array(3 * 1024 * 1024 + 17).map((_, i) => (i * 31) & 255);
    expect(crc32Next(crc32Next(0, big.subarray(0, 1000)), big.subarray(1000))).toBe(crc32(big));
    let n = 0;
    expect(await zipCrcOf(new Blob([big]), k => { n += k; })).toBe(crc32(big));
    expect(n).toBe(big.length);
    expect(await zipCrcOf(new Blob([big]), undefined, () => true)).toBeNull();
  });
  test('ZIP64 にしない範囲・1980 年より前の日時', () => {
    expect(zipFits(100, 1e9)).toBe(true);
    expect(zipFits(65536, 10)).toBe(false);
    expect(zipFits(10, ZIP_WRITE_MAX_BYTES + 1)).toBe(false);
    expect(dosDateTime(0)).toEqual([0, 0]);
    expect(dosDateTime(new Date(1970, 0, 2).getTime())).toEqual([0, 0]);
  });
});

describe('ZIP の中の名前', () => {
  test('成果品の格納パスのまま。Windows で使えない字・.. は直す', () => {
    expect(extractEntryName('MYDATA/DRAWINGF/D0PL001Z.P21')).toBe('MYDATA/DRAWINGF/D0PL001Z.P21');
    expect(extractEntryName('/a\\b/../c:d?.pdf')).toBe('a/b/c_d_.pdf');
    expect(extractEntryName('a/ b. /c')).toBe('a/ b/c');
    expect(extractEntryName('../..')).toBe('file');
    expect(extractEntryName('ｶﾞ/が.pdf'.normalize('NFD'))).toBe('ｶﾞ/が.pdf');
  });
  test('同じ名前 (大文字・小文字も) に (2) を付ける。先に使った名前ともぶつけない', () => {
    expect(uniqueEntryNames(['A/x.pdf', 'a/X.PDF', 'A/x.pdf', 'b/y'], ['b/y'])).toEqual(['A/x.pdf', 'a/X (2).PDF', 'A/x (3).pdf', 'b/y (2)']);
  });
  test('ZIP のファイル名', () => {
    expect(extractZipName('検査用', 'MY:DATA')).toBe('検査用_MY_DATA.zip');
    expect(extractZipName('検査用', '')).toBe('検査用_成果品.zip');
  });
});

describe('一覧と説明', () => {
  test('本文で探した結果の CSV は BOM 付き、式に読まれる値は頭に \'', () => {
    const csv = searchResultCsv('=SUM', [{ path: 'M/DOC/a.pdf', place: '3 ページ', text: '…前【=SUM】後…', title: '報告書' }]);
    expect(csv.startsWith('﻿"探した文字","\'=SUM"\r\n"ファイル","場所","前後の文字","表題"\r\n')).toBe(true);
    expect(csv).toContain('"M/DOC/a.pdf","3 ページ","…前【=SUM】後…","報告書"\r\n');
  });
  test('説明に読めなかったファイルを書く', () => {
    const t = extractReadme({ what: '検査の印', project: '○○工事', folder: 'MYDATA', when: '2026-12-12 14:30', app: 'Qolédé 0.3471', count: 2, missing: ['MYDATA/PHOTO/x.jpg'] });
    expect(t).toContain('ファイルの数: 2\r\n');
    expect(t).toContain('読めずに入れなかったファイル (1 件):\r\n  MYDATA/PHOTO/x.jpg\r\n');
  });
});
