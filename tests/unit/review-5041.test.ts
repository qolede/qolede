// @vitest-environment happy-dom
// 【追加 0.5041】速さのレビュー 9 巡目 2 回目 (92 回目): 本文で探すの先読み (R1)、ZIP の表題を表で引く (R2)、形式の一覧の行を表で引く (R3)
import { afterEach, describe, expect, test } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { FormatId } from '../../src/app/delivery/format-id';
import { FULLTEXT_READ_AHEAD, FULLTEXT_READ_AHEAD_BYTES } from '../../src/common/limits';

const ROOT = resolve(__dirname, '../..');
const js = readFileSync(resolve(ROOT, 'src/scripts/format-catalog.ts'), 'utf8');
const catalog = JSON.parse((/const QD_FORMATS = (\[[\s\S]*?\]);\n/.exec(js) as RegExpExecArray)[1]) as { rows: { ext: string[]; name: string }[] }[];
const G = globalThis as { QD_FORMATS?: unknown };

describe('R3 FormatId.row: 拡張子 → 行の表', () => {
  afterEach(() => { delete G.QD_FORMATS; });
  test('どの拡張子でも、一覧を先頭から探したときと同じ行', () => {
    G.QD_FORMATS = catalog;
    const linear = (ext: string) => { for (const g of catalog) for (const r of g.rows) if (r.ext.includes(ext)) return r; return null; };
    const exts = [...new Set(catalog.flatMap(g => g.rows.flatMap(r => r.ext)))].concat(['', 'zzz', 'constructor', 'toString']);
    expect(exts.length).toBeGreaterThan(100);
    for (const e of exts) expect(FormatId.row(e), e).toBe(linear(e));
  });
  test('一覧が替われば作り直す。一覧が無ければ null', () => {
    G.QD_FORMATS = [{ rows: [{ ext: ['abc'], name: 'A' }] }];
    expect(FormatId.row('abc')?.name).toBe('A');
    G.QD_FORMATS = [{ rows: [{ ext: ['abc'], name: 'B' }, { ext: ['abc'], name: 'C' }] }];
    expect(FormatId.row('abc')?.name).toBe('B');   // 同じ拡張子は先の行
    delete G.QD_FORMATS;
    expect(FormatId.row('abc')).toBe(null);
  });
});

describe('R1・R2 本文で探す', () => {
  const src = readFileSync(resolve(ROOT, 'src/app/delivery/fulltext-search.ts'), 'utf8');
  test('先に読むのは文字のファイルで、台帳の大きさまで・覚えていないものだけ', () => {
    expect(FULLTEXT_READ_AHEAD).toBe(8);
    expect(FULLTEXT_READ_AHEAD_BYTES).toBe(1024 * 1024);
    expect(src).toMatch(/t\.kind !== 'text' \|\| FullText\.cache\.has\(t\.path\) \|\| !\(t\.file\.size <= FULLTEXT_READ_AHEAD_BYTES\)/);
  });
  test('先に読んだバイト列からの本文は、今までの読み方 (detectEncodingAndReadText) と同じ', async () => {
    const { FullText } = await import('../../src/app/delivery/fulltext-search');
    const sjis = new Uint8Array([0x8d, 0x48, 0x8e, 0x96, 0x0a, 0x8e, 0xca, 0x90, 0x5e]);   // 工事\n写真 (Shift_JIS)
    const f = new File([sjis as BlobPart], 'memo.txt');
    FullText.cache.clear();
    const a = await FullText.read({ path: 'a/memo.txt', file: f, kind: 'text' });
    FullText.cache.clear();
    const b = await FullText.read({ path: 'a/memo.txt', file: f, kind: 'text' }, f.arrayBuffer());
    expect(b).toEqual(a);
    expect(a![0].text).toBe('工事\n写真');
    FullText.cache.clear();
    const bad = Promise.reject(new Error('読めない'));
    bad.catch(() => {});
    expect(await FullText.read({ path: 'a/x.txt', file: f, kind: 'text' }, bad)).toBe(null);   // 読めないものは今までどおり null (「読めなかった」と数える)
  });
  test('ZIP の表題は全ファイルを 1 度だけ見た表から引く', () => {
    expect(src).not.toMatch(/const title = \(path: string\) => \{ const fd = AppState\.files\.find/);
    expect(src).toMatch(/const titles = new Map<string, string>\(\);/);
  });
});
