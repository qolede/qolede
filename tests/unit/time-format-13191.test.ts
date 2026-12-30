import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { expect, test } from 'vitest';
import { TIME_FORMAT, applyDateFormat, applyTimeFormat } from '../../src/common/lib-patches.mjs';
import { NumFmt } from '../../src/office-core/common/numfmt';
import { decodePackBytes } from '../../tools/pack-codec.mjs';

// 【追加 0.13191】時刻の書式の m は、前の日時の記号が h か後の記号が s なら分 (間の字は数えない)

async function libFormat(): Promise<((v: number, c: string) => string) & { id(v: number, n: number): string }> {
  const u = decodePackBytes(Buffer.from(fs.readFileSync('src/vendor/packs/qd-ooxml-pack.b64', 'utf8'), 'base64'));
  const hl = u.readUInt32LE(0);
  const head = JSON.parse(u.subarray(4, 4 + hl).toString()) as Record<string, { t: string; o: number; n: number }>;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qd-tf-'));
  fs.writeFileSync(path.join(dir, 'package.json'), '{"type":"module"}');
  for (const [name, e] of Object.entries(head)) if (e.t === 'js') {
    const src = applyDateFormat(applyTimeFormat(u.subarray(4 + hl + e.o, 4 + hl + e.o + e.n).toString(), name), name);
    fs.writeFileSync(path.join(dir, path.basename(name)), src.replace(/@@QD:([^@]*)@@/g, './$1'));
  }
  const mod = await import(/* @vite-ignore */ pathToFileURL(path.join(dir, TIME_FORMAT.part)).href);
  return Object.assign((v: number, c: string) => mod.g(v, c, false, 'ja-JP') as string, { id: (v: number, n: number) => mod.s(n, v, false, 'ja-JP') as string });   // 部品の書式の関数 (値, 書式記号) と内蔵の番号 14・22
}

const CASES: [string, string][] = [
  ['h"時"mm"分"', '13時36分'],
  ['h"時"mm"分"ss"秒"', '13時36分29秒'],
  ['mm"分"ss"秒"', '36分29秒'],
  ['h:mm', '13:36'],
  ['AM/PM h"時"mm"分"', 'PM 1時36分'],
  ['[h]"時間"mm"分"', '1080013時間36分'],
  ['[h]:mm', '1080013:36'],
  ['h:mm AM/PM', '1:36 PM'],
  ['m"月"d"日"', '3月15日'],
  ['yyyy"年"m"月"', '2023年3月'],
  ['yyyy"年"m"月"d"日" h"時"mm"分"', '2023年3月15日 13時36分'],
];

test('表示用の部品', async () => {
  const f = await libFormat();
  for (const [c, want] of CASES) expect([c, f(45000.567, c)]).toEqual([c, want]);
  expect(f(45000.567, '[m]')).toBe('64800816');
});

test('内蔵の表示', () => {
  for (const [c, want] of CASES) expect([c, NumFmt.format(45000.567, c).text]).toEqual([c, want]);
});

test('対象の部品に各所が 1 か所だけある', () => {
  expect(() => applyTimeFormat('const a = 1;', TIME_FORMAT.part)).toThrow(/0 か所/);
});

// 【追加 0.13231】1900 年起点の 1 未満の値は 1900/1/0。地域の指定の無い mmm・mmmm は英語の月名 (画面の言語が日本語でも)
const DATES: [number, string, string][] = [
  [0.5, 'yyyy/m/d', '1900/1/0'],
  [0, 'yyyy/m/d', '1900/1/0'],
  [1, 'yyyy/m/d', '1900/1/1'],
  [45000, 'mmm-yy', 'Mar-23'],
  [45000, 'd-mmm', '15-Mar'],
  [45000, 'mmmm d, yyyy', 'March 15, 2023'],
  [45000, '[$-409]mmm d', 'Mar 15'],
];

test('1900/1/0 と月名', async () => {
  const f = await libFormat();
  for (const [v, c, want] of DATES) {
    expect([v, c, f(v, c)]).toEqual([v, c, want]);
    expect([v, c, NumFmt.format(v, c).text]).toEqual([v, c, want]);
  }
});

// 【追加 0.13251】地域の指定の無い曜日は英語。和暦・長い日付・内蔵の番号 14・22 の 1900/1/0
test('曜日と 1900/1/0 の残り', async () => {
  const f = await libFormat();
  expect([f(45000, 'ddd'), f(45000, 'dddd')]).toEqual(['Wed', 'Wednesday']);
  expect([f(45000, 'aaa'), f(45000, 'aaaa')]).toEqual(['水', '水曜日']);
  expect(f(0.5, '[$-411]ggge"年"m"月"d"日"')).toBe('明治33年1月0日');
  expect(f(1, '[$-411]ggge"年"m"月"d"日"')).toBe('明治33年1月1日');
  expect(f(0.5, '[$-F800]dddd, mmmm dd, yyyy')).toBe('1900年1月0日土曜日');
  expect([f.id(0.5, 14), f.id(0.5, 22), f.id(1, 14), f.id(45000, 14)]).toEqual(['1900/1/0', '1900/1/0 12:00', '1900/1/1', '2023/3/15']);
});

// 【追加 0.13261】日本語の地域の指定がある曜日、r・rr の和暦、値 1〜60 の曜日
test('曜日の地域の指定・r と rr・1〜60 の曜日', async () => {
  const f = await libFormat();
  expect([f(45000, '[$-411]dddd'), f(45000, '[$-411]ddd'), f(45000, '[$-ja-JP]dddd'), f(45000, '[$-ja-JP-x-gannen]dddd'), f(45000, '[$-409]dddd')]).toEqual(['水曜日', '水', '水曜日', '水曜日', 'Wednesday']);
  for (const g of [f, (v: number, c: string) => NumFmt.format(v, c).text]) {
    expect([g(45000, 'r'), g(45000, 'rr'), g(45000, '[$-411]rr'), g(1, 'r')]).toEqual(['05', '令和05', '令和05', '33']);
    expect([1, 7, 59, 61].map(v => g(v, 'dddd'))).toEqual(['Sunday', 'Saturday', 'Tuesday', 'Thursday']);
    expect(g(1, 'aaa')).toBe('日');
  }
  expect(f(1, '[$-F800]dddd')).toBe('1900年1月1日日曜日');
});
