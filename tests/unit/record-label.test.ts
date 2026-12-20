// @vitest-environment happy-dom
// 【追加 0.557】1 つの記録に複数のファイルがあるとき、それぞれ自分の題名になること。見本は tests/fixtures/MEET.XML
import fs from 'node:fs';
import { describe, expect, test } from 'vitest';
import { namesDeliveredFile } from '../../src/app/delivery/file-kinds';
import { extractRecordItems } from './ref/folder-scan-ts/records';
import { extractSmartLabel } from './ref/folder-scan-ts/smart';

const doc = new DOMParser().parseFromString(fs.readFileSync('tests/fixtures/MEET.XML', 'utf8'), 'application/xml');
const rec = doc.documentElement.children[0];

describe('複数ファイルの記録の題名', () => {
  test('1 つ目は鏡、2 つ目は自分の内容', () => {
    expect(extractSmartLabel(rec, 'M0001_01.PDF')!.title).toBe('休工届の提出：鏡');
    expect(extractSmartLabel(rec, 'M0001_02.PDF')!.title).toBe('休工届の提出：休工の届出書');
    expect(extractSmartLabel(rec, 'M0001_02.PDF')!.type).toBe('提出');
  });
  test('塊が 1 つだけの記録は今までどおり', () => {
    const d = new DOMParser().parseFromString('<a><写真情報><写真ファイル情報><写真ファイル名>P1.JPG</写真ファイル名></写真ファイル情報><写真タイトル>掘削</写真タイトル></写真情報></a>', 'application/xml');
    expect(extractSmartLabel(d.documentElement.children[0], 'P1.JPG')!.title).toBe('掘削');
  });
  test('属性の欄は記録の全部のまま', () => {
    expect(extractRecordItems(rec, 'M0001_02.PDF').some(i => i.value === '鏡')).toBe(true);
  });
});

describe('実体を数える管理ファイルの項目', () => {
  test.each([
    ['図面ファイル名', 'C0PL001Z.SFC', true], ['写真ファイル名', 'P1.JPG', true], ['打合せ簿オリジナルファイル名', 'M1.PDF', true],
    ['オリジナルファイル名', 'file_example.tiff', true], ['打合せ簿オリジナルファイル日本語名', '届.PDF', false], ['参考図ファイル名', 'D1.JPG', false],
    ['図面名', 'a.b', false], ['図面ファイル名', '', false], ['SAFファイル名', '0', false],
  ])('%s %s', (tag, v, want) => { expect(namesDeliveredFile(tag, v)).toBe(want); });
});
