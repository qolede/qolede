// 【追加 0.9814】CSV・TSV を表にする所 (rust/kernels/src/csv.rs の csv_parse) を、0.9813 までの TypeScript
// (tests/unit/ref/csv-ts.ts。parseDelimited・guessDelimiter・textTable) と比べる。乱した CSV (引用・「""」・閉じない引用・閉じた後ろの字・
// \r\n・\r・空の欄・数の形・全角・サロゲート・対になっていないサロゲート・BOM・セミコロン・タブ) で、行・cut・unclosed と、シートの行・セル・
// 列の幅・区切りが同じかを見る。回数は KERNELS_FUZZ (既定 2000)、種は KERNELS_SEED。KERNELS_CSV=フォルダー で本物の CSV も比べる。
import { describe, expect, test } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { parseDelimited, textTable } from '../../src/office-core/office-open';
import * as Ref from './ref/csv-ts';

const FUZZ = Number(process.env.KERNELS_FUZZ || 2000);
let seed = Number(process.env.KERNELS_SEED || 9814) >>> 0;
const rnd = (n: number) => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return n <= 0 ? 0 : Math.floor((seed / 4294967296) * n); };
const pick = <T>(a: T[]): T => a[rnd(a.length)]!;
const PARTS = ['a', 'abc', '写真', '"', '""', ',', ';', '\t', '\r\n', '\n', '\r', ' ', '12', '-3.5', '1,234', '+1e5', '45%', ' 7 ', '1,23', '0x1F',
  '😀', '\uD800', '\uDC00', '\uFEFF', '\u3000', '１２', 'é', '.5', '1.', '1e', '1,234,567.8', '1,2345', '\u00A0', 'x'.repeat(90), '全角'.repeat(30)];
function csv(): string {
  let s = rnd(5) === 0 ? '\uFEFF' : '';
  const n = rnd(40);
  for (let i = 0; i < n; i++) s += pick(PARTS);
  return s;
}
interface Doc { rowCount?: number; cut?: boolean; unclosed?: number; delimiter?: string; sheets: { load?: () => Promise<unknown> }[] }
async function sheetOf(d: Doc) {
  const sh = await d.sheets[0]!.load!() as { rows: Map<number, unknown>; cols: unknown[] };
  return { rowCount: d.rowCount, cut: d.cut, unclosed: d.unclosed, delimiter: d.delimiter, rows: [...sh.rows].map(([k, r]) => [k, { ...(r as object), cells: [...(r as { cells: Map<number, unknown> }).cells] }]), cols: sh.cols };
}
async function same(text: string, delim: string | null, maxCells = 3_000_000) {
  expect(parseDelimited(text, delim || ',', maxCells), JSON.stringify(text.slice(0, 200))).toEqual(Ref.parseDelimited(text, delim || ',', maxCells));
  expect(await sheetOf(textTable(text, { delimiter: delim }) as Doc), JSON.stringify(text.slice(0, 200))).toEqual(await sheetOf(Ref.textTable(text, { delimiter: delim }) as Doc));
}

describe('0.9814 CSV (Rust と前の TypeScript)', () => {
  test('乱した CSV', async () => {
    for (let i = 0; i < FUZZ; i++) {
      const t = csv();
      await same(t, pick([null, ',', '\t', ';', '|', 'ab']));
      const m = rnd(12);
      expect(parseDelimited(t, ',', m)).toEqual(Ref.parseDelimited(t, ',', m));
    }
  });
  test('決まった形', async () => {
    for (const t of ['', '\uFEFF', 'a', 'a,', ',', '"', '""', '"a"b,c', '"a""b"', '"a\r\nb",1\r\n2,"x\ry"', 'a\r', '"abc', '1,234,567', '"1,234",5',
      'a;b;c\nd;e;f', 'a\tb\nc\td', '"a\n'.repeat(250) + '"']) await same(t, null);
  });
  test('2,000 行より後ろ・長い行・上限', async () => {
    const rows: string[] = [];
    for (let i = 0; i < 2600; i++) rows.push([i, '"a\nb"', 'x'.repeat(i % 100), i % 7 ? '' : '全角'.repeat(i % 50)].join(','));
    const t = rows.join('\r\n');
    await same(t, null);
    await same(t, ',', 5000);
    expect(parseDelimited(',,,,,,', ',', 3)).toEqual(Ref.parseDelimited(',,,,,,', ',', 3));
    // 頭の方だけを渡す所 (縮小画像の 4,000 セル): 境目の閉じない引用・\r\n・サロゲート
    const big = (t + '\r\n').repeat(4);
    for (const m of [1, 100, 1025, 4000, 20000]) expect(parseDelimited(big, ',', m)).toEqual(Ref.parseDelimited(big, ',', m));
    for (const tail of ['"' + 'q'.repeat(300000) + '",1\n2', 'a\r\n'.repeat(70000), '😀,'.repeat(200000), '"x' + 'y,'.repeat(100000)]) {
      for (const m of [10, 4000, 200000]) expect(parseDelimited('h,"g"\n' + tail, ',', m)).toEqual(Ref.parseDelimited('h,"g"\n' + tail, ',', m));
    }
  });
  const dir = process.env.KERNELS_CSV;
  test.skipIf(!dir)('本物の CSV (KERNELS_CSV)', async () => {
    const files: string[] = [];
    const walk = (d: string) => { for (const f of readdirSync(d)) { const p = join(d, f); if (statSync(p).isDirectory()) walk(p); else if (/\.(csv|tsv|txt|sim|dm)$/i.test(f)) files.push(p); } };
    walk(dir!);
    for (const p of files) {
      const b = readFileSync(p);
      const t = new TextDecoder(b[0] === 0xEF || !/[\x80-\xFF]/.test(b.subarray(0, 65536).toString('latin1')) ? 'utf-8' : 'shift_jis').decode(b);
      await same(t, null);
      const t0 = performance.now(); Ref.parseDelimited(t, ',', 3_000_000); const t1 = performance.now(); parseDelimited(t, ',', 3_000_000); const t2 = performance.now();
      console.log(p.slice(dir!.length), b.length, 'T', (t1 - t0).toFixed(1), 'N', (t2 - t1).toFixed(1));
    }
    console.log('files', files.length);
  });
});
