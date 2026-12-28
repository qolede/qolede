import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { expect, test } from 'vitest';
import { TIME_FORMAT, applyDateFormat, applyTimeFormat } from '../../src/common/lib-patches.mjs';
import { NumFmt } from '../../src/office-core/numfmt';
import { decodePackBytes } from '../../tools/pack-codec.mjs';

// 【追加 0.13191】時刻の書式の m は、前の日時の記号が h か後の記号が s なら分 (間の字は数えない)

async function libFormat(): Promise<(v: number, c: string) => string> {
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
  return (v, c) => mod.g(v, c, false, 'ja-JP');   // 部品の書式の関数 (値, 書式記号)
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
