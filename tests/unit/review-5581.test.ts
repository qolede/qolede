// 【追加 0.5581】誤り・安定のレビュー 13 巡目の 7 回目 (123 回目)
//   S1 検査用に抜き出す ZIP の中の名前が Windows の機器の名前 (CON・AUX・NUL など) だと、エクスプローラーで展開できなかった
//   S2 ファイル「A」とフォルダ「a」の中のファイルを同じ ZIP に入れると、Windows で展開すると片方が入らなかった
import { describe, expect, test } from 'vitest';
import { extractEntryName, uniqueEntryNames } from '../../src/common/delivery/extract-pack';

describe('S1 Windows の機器の名前', () => {
  test('ファイルの名前 (拡張子つきも) の後ろに _ を付ける', () => {
    expect(extractEntryName('OTHRS/ORG001/CON.TXT')).toBe('OTHRS/ORG001/CON_.TXT');
    expect(extractEntryName('OTHRS/ORG001/nul')).toBe('OTHRS/ORG001/nul_');
    expect(extractEntryName('OTHRS/ORG001/com1.tar.gz')).toBe('OTHRS/ORG001/com1_.tar.gz');
    expect(extractEntryName('OTHRS/ORG001/LPT9.dat')).toBe('OTHRS/ORG001/LPT9_.dat');
  });
  test('フォルダの名前も同じ', () => {
    expect(extractEntryName('OTHRS/aux/a.pdf')).toBe('OTHRS/aux_/a.pdf');
  });
  test('機器の名前で始まるだけの名前・COM0 は変えない', () => {
    expect(extractEntryName('DRAWINGF/CONTROL.P21')).toBe('DRAWINGF/CONTROL.P21');
    expect(extractEntryName('A/NULL.txt')).toBe('A/NULL.txt');
    expect(extractEntryName('A/COM0.txt')).toBe('A/COM0.txt');
    expect(extractEntryName('A/xCON.txt')).toBe('A/xCON.txt');
  });
  test('末尾の点を削った後の名前も見る (「CON.」は CON と同じ)', () => {
    expect(extractEntryName('A/CON.')).toBe('A/CON_');
  });
});

describe('S2 ファイルとフォルダの名前を重ねない', () => {
  test('ファイル A とフォルダ a の中のファイル', () => {
    expect(uniqueEntryNames(['OTHRS/A', 'OTHRS/a/b.txt'])).toEqual(['OTHRS/A (2)', 'OTHRS/a/b.txt']);
  });
  test('フォルダが先に並んでいても、ファイルの方を分ける', () => {
    expect(uniqueEntryNames(['X/data/1.csv', 'X/DATA'])).toEqual(['X/data/1.csv', 'X/DATA (2)']);
  });
  test('付けた名前がさらにフォルダと重なれば次の番号', () => {
    expect(uniqueEntryNames(['A', 'a/x', 'A (2)/y'])).toEqual(['A (3)', 'a/x', 'A (2)/y']);
  });
  test('今までどおりの同じ名前の分け方は変わらない', () => {
    expect(uniqueEntryNames(['a/b.pdf', 'A/B.PDF', 'a/b (2).pdf'], ['一覧.csv'])).toEqual(['a/b.pdf', 'A/B (2).PDF', 'a/b (2) (2).pdf']);
    expect(uniqueEntryNames(['一覧.csv'], ['一覧.csv'])).toEqual(['一覧 (2).csv']);
  });
});
