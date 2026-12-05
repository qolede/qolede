// @vitest-environment happy-dom
// 【追加 0.900】0.877 のレビュー (観点 robust-input) の R1〜R9 の直しの試験
import fs from 'node:fs';
import { describe, expect, test } from 'vitest';
import { CHART_DRAW_POINTS, CHART_POINTS, CHART_SERIES, DOC_TABLE_CELLS, RTF_ROW_CELLS, SHEET_BIG_MERGES, SHEET_COVERED_CELLS } from '../../src/common/limits';
import { FormatError, failText } from '../../src/common/errors';
import { OfficeError, XML_BROKEN_NOTE, parseXml } from '../../src/office-core/00-prelude';
import { readRtf } from '../../src/office-core/15-rtf';
import { readDoc } from '../../src/office-core/09-doc';
import { chartSvg, readOdfChart } from '../../src/office-core/23-chart';
import { SheetView } from '../../src/office-core/06-sheet-view';
import { defaultXf } from '../../src/office-core/03-xlsx';
import { cleanMath, mathString } from '../../src/office-core/24-math';
import { openFlatOds } from '../../src/office-core/20-ods';
import { DataParse } from '../../src/app/formats/data/data-parse';
import { PointRead, lazFail } from '../../src/app/formats/points/point-read';

const enc = (s: string) => new TextEncoder().encode(s);
const urls = () => { const u: any = []; u.closed = false; return u; };

describe('R1 RTF: セルの定義 × 行の数', () => {
  test('1 行のセルの定義は RTF_ROW_CELLS 個まで', () => {
    const r = readRtf(enc('{\\rtf1\\trowd' + '\\cellx1'.repeat(3000) + '\\row}'), urls());
    expect(r.blocks[0].tap!.cells!.length).toBe(RTF_ROW_CELLS);
  });
  test('文書全体のセルが上限を超えたら、利用者向けの文で断る (33 KB で 900 万セルを作らない)', () => {
    const u8 = enc('{\\rtf1\\trowd' + '\\cellx1'.repeat(3000) + '\\row'.repeat(3000) + '}');
    expect(u8.length).toBeLessThan(40000);
    expect(() => readRtf(u8, urls())).toThrow(/表のセルが多すぎるため表示できません \(20 万個まで\)/);
    expect(readRtf(enc('{\\rtf1\\trowd' + '\\cellx1'.repeat(100) + '\\row'.repeat(2000) + '}'), urls()).blocks.length).toBe(2000);   // 上限ちょうどは開く
    const big = enc('{\\rtf1\\trowd' + '\\cellx1'.repeat(300) + '\\row'.repeat(Math.ceil(DOC_TABLE_CELLS / RTF_ROW_CELLS) + 1) + '}');
    expect(() => readRtf(big, urls())).toThrow(OfficeError);
    expect(() => readRtf(big, urls())).toThrow(/表のセルが多すぎる/);
  });
  test('ふつうの表はそのまま', () => {
    const r = readRtf(enc('{\\rtf1\\trowd\\cellx1000\\cellx2000\\intbl a\\cell b\\cell\\row\\intbl c\\cell d\\cell\\row}'), urls());
    expect(r.blocks.filter(b => b.row).map(b => b.tap!.cells!.length)).toEqual([2, 2]);
  });
});

// 最小の .doc (段落の書式 1 つが本文の全部を覆う)。text は本文のバイト、N は表の定義のセルの数
function fakeDoc(text: Uint8Array, N: number, extraSprm: number[] = [0x16, 0x24, 1, 0x17, 0x24, 1]) {
  const textAt = 1024;
  const wd = new Uint8Array(textAt + text.length);
  const dv = new DataView(wd.buffer);
  dv.setUint16(0, 0xA5EC, true); dv.setUint16(2, 0xC1, true); dv.setUint16(32, 14, true); dv.setUint16(62, 22, true);
  dv.setInt32(76, text.length, true);
  const fl = 154;
  const pair = (i: number, fc: number, lcb: number) => { dv.setUint32(fl + i * 8, fc, true); dv.setUint32(fl + i * 8 + 4, lcb, true); };
  pair(33, 0, 21); pair(13, 32, 12);
  const base = 512;
  wd[base + 511] = 1;
  dv.setUint32(base, 0, true); dv.setUint32(base + 4, 0xFFFFFFF0, true);
  const b = 24; wd[base + 8] = b / 2;
  const sprm: number[] = [...extraSprm];
  if (N) { const len = 1 + (N + 1) * 2; sprm.push(0x08, 0xD6, (len + 1) & 255, (len + 1) >> 8, N); for (let i = 0; i <= N; i++) sprm.push((i * 10) & 255, (i * 10) >> 8); }
  const cb = 2 + sprm.length + (sprm.length & 1);
  wd[base + b] = 0; wd[base + b + 1] = cb / 2;
  wd.set(sprm, base + b + 4);
  wd.set(text, textAt);
  const tbl = new Uint8Array(64); const tdv = new DataView(tbl.buffer);
  tbl[0] = 2; tdv.setUint32(1, 16, true); tdv.setUint32(5, 0, true); tdv.setUint32(9, text.length, true);
  tdv.setUint32(13 + 2, (textAt * 2) | 0x40000000, true);
  tdv.setUint32(32, 0, true); tdv.setUint32(36, 0xFFFFFFF0, true); tdv.setUint32(40, 1, true);
  return { stream: (n: string) => n === 'WordDocument' ? wd : n === '0Table' ? tbl : null, has: () => false } as any;
}

describe('R5 .doc: 行の終わりの印 × セルの数', () => {
  test('上限の中の行は今までどおり', () => {
    const r = readDoc(fakeDoc(new Uint8Array(1000).fill(7), 200));
    expect(r.blocks.length).toBe(1000);
    expect(r.blocks[0].tap!.cells!.length).toBe(200);
  });
  test('文書全体のセルが上限を超えたら断る', () => {
    const M = Math.ceil(DOC_TABLE_CELLS / 200) + 1;
    expect(() => readDoc(fakeDoc(new Uint8Array(M).fill(7), 200))).toThrow(/表のセルが多すぎる/);
  });
});

describe('R7 .doc: フィールドの印の組 × 文字', () => {
  const fld = (bytes: number[]) => {
    const r = readDoc(fakeDoc(new Uint8Array([...bytes, 0x0D]), 0, []));
    return r.blocks.map(b => (b.para ? b.para.items : []).map(i => i.text || '').join('')).join('|');
  };
  test('命令の部分は出さず、結果の部分は出す (入れ子・閉じていない印も今までと同じ)', () => {
    const A = 0x41, B = 0x42, C = 0x43;
    expect(fld([A, 0x13, B, 0x14, C, 0x15, A])).toBe('ACA');
    expect(fld([0x13, B, 0x13, B, 0x14, C, 0x15, B, 0x14, C, 0x15, A])).toBe('CA');   // 外の命令の中の結果は出さない
    expect(fld([0x13, 0x14, 0x13, 0x14, A])).toBe('A');                                // 閉じていない結果の後ろは出す
    expect(fld([0x13, B, 0x15, A])).toBe('A');                                          // 結果の無いフィールド
    expect(fld([0x14, 0x15, 0x15, A, 0x13, B])).toBe('A');                              // 相手の無い印
  });
  test('8 万組 + 8 万文字が、組の数 × 文字の数の時間にならない', () => {
    const N = 80000;
    const t = new Uint8Array(N * 3);
    for (let i = 0; i < N; i++) { t[i * 2] = 0x13; t[i * 2 + 1] = 0x14; }
    t.fill(0x41, N * 2); t[t.length - 1] = 0x0D;
    const t0 = performance.now();
    const r = readDoc(fakeDoc(t, 0, []));
    expect(r.blocks[0].para!.items[0].text!.length).toBe(N - 1);
    expect(performance.now() - t0).toBeLessThan(3000);   // 0.887 までは 5〜6 秒
  });
});

const CH_NS = 'xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:style="urn:oasis:names:tc:opendocument:xmlns:style:1.0" xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0" xmlns:table="urn:oasis:names:tc:opendocument:xmlns:table:1.0" xmlns:chart="urn:oasis:names:tc:opendocument:xmlns:chart:1.0"';
const chartXml = (S: number, rows: number, cls = 'chart:line', ranged = true) => '<?xml version="1.0"?><office:document-content ' + CH_NS + '><office:body><office:chart><chart:chart chart:class="' + cls + '"><chart:plot-area>' +
  (ranged ? '<chart:series chart:values-cell-range-address="local-table.B1:B10000"/>'.repeat(S) : '') +
  '</chart:plot-area><table:table table:name="local-table">' +
  ('<table:table-row table:number-rows-repeated="' + rows / 10 + '"><table:table-cell office:value-type="float" office:value="1" table:number-columns-repeated="' + (ranged ? 3 : S + 1) + '"/></table:table-row>').repeat(10) +
  '</table:table></chart:chart></office:chart></office:body></office:document-content>';
const chartOf = (x: string) => readOdfChart(new DOMParser().parseFromString(x, 'application/xml'), null)!;

describe('R2 グラフ: 系列の数 × 控えの表の行の数', () => {
  test('値の合計が上限に届いたら、後ろの系列は読まず、絵に知らせを書く', () => {
    const c = chartOf(chartXml(400, 10000));
    const total = c.series.reduce((a, s) => a + s.values.length, 0);
    expect(total).toBeLessThanOrEqual(CHART_POINTS + 10000);
    expect(c.series.length).toBe(CHART_POINTS / 10000);
    expect(c.seriesAll).toBe(400);
    const svg = chartSvg(c, 640, 400);
    expect(svg.length).toBeLessThan(5e6);   // 0.887 までは 278 MB
    expect(svg).toContain('系列が多いため、400 個のうち先頭の 20 個だけを描いています');
    expect(svg).toContain('点が多いため、');
    expect((svg.match(/<rect /g) || []).length).toBeLessThanOrEqual(CHART_DRAW_POINTS + 100);
  });
  test('系列の数は CHART_SERIES 個まで (範囲の書き込みが無い、控えの表の並びで読むグラフも)', () => {
    expect(chartOf(chartXml(1000, 10)).series.length).toBe(CHART_SERIES);
    const c = chartOf(chartXml(900, 1000, 'chart:bar', false));
    expect(c.series.length).toBeLessThanOrEqual(CHART_SERIES);
    expect(c.series.reduce((a, s) => a + s.values.length, 0)).toBeLessThanOrEqual(CHART_POINTS + 1000);
    expect(c.seriesAll).toBe(900);
    expect(chartSvg(c, 640, 400).length).toBeLessThan(5e6);
  });
  test('小さいグラフは切らず、間引かず、知らせも書かない', () => {
    const c = chartOf(chartXml(3, 100));
    expect(c.series.length).toBe(3);
    expect(c.seriesAll).toBeUndefined();
    const svg = chartSvg(c, 640, 400);
    expect(svg).not.toContain('ため、');
    expect((svg.match(/width="6" height="6"/g) || []).length).toBe(300);
  });
});

describe('R4 表: 広い結合', () => {
  const mk = (merges: any[]) => ({ rows: new Map(), cols: [], merges, links: new Map(), drawings: [], freeze: null, showGrid: true, showZeros: true, defRowHt: null, defColW: null, baseColW: 8, zeroHeight: false });
  const wb: any = { format: 'xlsx', date1904: false, sheets: [], active: 0, xfs: [defaultXf()], defaultFont: { name: 'x', sz: 11 } };
  const build = async (merges: any[]) => { const v: any = new SheetView(wb, mk(merges) as any, document.createElement('div')); await v.build(); return v; };
  test('10 万行 × 1,000 列の結合 1 つは、隠れるセルを並べずに矩形で引く', async () => {
    const t0 = performance.now();
    const v = await build([{ r1: 1, c1: 1, r2: 100000, c2: 1000 }]);
    expect(performance.now() - t0).toBeLessThan(3000);
    expect(v.covered.size).toBe(0);
    expect(v.bigMerges.length).toBe(1);
    expect(v.mergeAt.get(v.K(1, 1))).toMatchObject({ rs: 100000, cs: 1000 });
    expect(v.isCovered(1, 1)).toBe(false);          // 左上のセルは隠れない
    expect(v.isCovered(1, 2)).toBe(true);
    expect(v.isCovered(100000, 1000)).toBe(true);
    expect(v.isCovered(100001, 1)).toBe(false);
    expect(v.isCovered(5, 1001)).toBe(false);
  });
  test('広い結合をたくさん並べても Set があふれない (矩形の数を超えた分は結合として扱わない)', async () => {
    const n = SHEET_BIG_MERGES + 300;
    const v = await build(Array.from({ length: n }, (_, k) => ({ r1: 1 + k * 3000, c1: 1, r2: (k + 1) * 3000, c2: 1000 })));
    expect(v.bigMerges.length).toBe(SHEET_BIG_MERGES);
    expect(v.covered.size).toBeLessThanOrEqual(SHEET_COVERED_CELLS);   // 矩形に入らなかった分は、Set の上限までだけ並べる
    expect(v.mergeAt.size).toBeLessThan(n);
    expect(v.mergeAt.has(v.K(1 + 3000 * (n - 1), 1))).toBe(false);     // 最後の結合は、結合として扱わない
    expect(v.isCovered(3000 * (n - 1) + 2, 2)).toBe(false);
  });
  test('小さい結合は今までどおり covered に入る', async () => {
    const v = await build([{ r1: 1, c1: 1, r2: 2, c2: 3 }]);
    expect(v.covered.size).toBe(5);
    expect(v.bigMerges.length).toBe(0);
    expect(v.isCovered(2, 3)).toBe(true);
    expect(v.isCovered(1, 1)).toBe(false);
  });
});

// 【変更 0.910】見本はリポジトリに入れない。手元で作ってあるときだけ試す
describe.skipIf(!fs.existsSync('tests/fixtures/points/plain1.laz'))('R3 LAZ: 途中で切れたファイル', () => {
  test('Error でない値 (laz-perf が投げる文字列・数) は形式の誤りに替える', () => {
    const e = lazFail('1144112 - Exception catching is disabled, this exception cannot be caught.');
    expect(e).toBeInstanceOf(FormatError);
    expect(lazFail(1144112)).toBeInstanceOf(FormatError);
    const own = new Error('x');
    expect(lazFail(own)).toBe(own);
    expect(failText('この点群', e)).toBe('この点群を表示できません。ファイルが壊れているか、形式が違うようです (LAZ の圧縮データが壊れているか、途中で切れています)。');
  });
  test('切れた LAZ を読むと FormatError になり、その後も正しい LAZ は読める', async () => {
    (globalThis as any).window = globalThis;
    const b = new Uint8Array(fs.readFileSync('tests/fixtures/points/plain1.laz'));
    const ctx: any = {};
    for (const cut of [0.9, 0.6, 0.3]) {
      const err = await PointRead.read(new File([b.slice(0, Math.floor(b.length * cut)) as BlobPart], 'a.laz'), ctx).then(() => null, (e: unknown) => e);
      expect(err).toBeInstanceOf(FormatError);
      expect(String((err as Error).message)).not.toMatch(/Exception catching/);
    }
    const ps = await PointRead.read(new File([b as BlobPart], 'a.laz'), ctx);
    expect(ps && ps.n).toBeGreaterThan(0);
  });
});

describe('R6 途中で切れた fods', () => {
  // happy-dom は壊れた XML に parsererror を足さないので、Chromium の形 (読めた所までの木の根の下に parsererror を足す) を作って渡す
  const withBrokenParser = async (fn: () => Promise<void>) => {
    const Real = globalThis.DOMParser;
    class P { parseFromString(t: string, mime: DOMParserSupportedType) {
      const d = new Real().parseFromString(t.replace('<!--切れた-->', ''), mime);
      if (t.includes('<!--切れた-->')) d.documentElement.insertBefore(d.createElementNS('http://www.w3.org/1999/xhtml', 'parsererror'), d.documentElement.firstChild);
      return d;
    } }
    (globalThis as any).DOMParser = P;
    try { await fn(); } finally { (globalThis as any).DOMParser = Real; }
  };
  const fods = (mark: string) => '<?xml version="1.0"?><office:document xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:table="urn:oasis:names:tc:opendocument:xmlns:table:1.0" xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0" office:mimetype="application/vnd.oasis.opendocument.spreadsheet">' + mark +
    '<office:body><office:spreadsheet><table:table table:name="S"><table:table-row><table:table-cell office:value-type="string"><text:p>a</text:p></table:table-cell></table:table-row></table:table></office:spreadsheet></office:body></office:document>';
  test('parsererror があれば知らせの文を足す。無ければ足さない', async () => {
    await withBrokenParser(async () => {
      const notes: string[] = [];
      const { wb } = await openFlatOds(fods('<!--切れた-->'), urls(), notes);
      expect(wb.sheets.length).toBe(1);               // 読めた所までは開く
      expect(notes).toEqual([XML_BROKEN_NOTE]);
      const ok: string[] = [];
      await openFlatOds(fods(''), urls(), ok);
      expect(ok).toEqual([]);
      expect(() => parseXml(fods('<!--切れた-->'), 'fods')).not.toThrow();   // notes を渡さない呼び方は今までどおり
    });
  });
});

describe('R8 数式の mfenced', () => {
  const out = (inner: string) => mathString(cleanMath(new DOMParser().parseFromString('<math xmlns="http://www.w3.org/1998/Math/MathML">' + inner + '</math>', 'application/xml').documentElement)!);
  const mos = (inner: string) => Array.from(out(inner).matchAll(/<mo[^>]*>([^<]*)<\/mo>/g)).map(m => m[1]);
  test('open・close・separators を読む', () => {
    expect(mos('<mfenced open="[" close="]" separators=";"><mi>a</mi><mi>b</mi></mfenced>')).toEqual(['[', ';', ']']);
    expect(mos('<mfenced open="{" close=""><mi>c</mi></mfenced>')).toEqual(['{']);
    expect(mos('<mfenced open="|" close="|" separators=""><mi>x</mi><mi>y</mi></mfenced>')).toEqual(['|', '|']);
    expect(mos('<mfenced separators=";,"><mi>x</mi><mi>y</mi><mi>z</mi><mi>w</mi></mfenced>')).toEqual(['(', ';', ',', ',', ')']);
  });
  test('書かれていなければ既定の ( ) ,', () => {
    expect(mos('<mfenced><mi>a</mi><mi>b</mi></mfenced>')).toEqual(['(', ',', ')']);
  });
  test('値は文字として逃がして入れ、長さを切る', () => {
    const s = out('<mfenced open="&lt;b&gt;" close="' + ')'.repeat(100) + '"><mi>a</mi></mfenced>');
    expect(s).toContain('<mo fence="true">&lt;b&gt;</mo>');
    expect(s).not.toContain('<b>');
    expect(s).toContain('<mo fence="true">))))))))</mo>');
  });
});

describe('R9 データの木: 深い入れ子の JSON', () => {
  test('深さ 4 万の入れ子を根から葉まで下りても、深さの 2 乗の時間にならない', () => {
    const N = 40000;
    const p = DataParse.parse('['.repeat(N) + ']'.repeat(N), 'json');
    const t0 = performance.now();
    let ks = p.top, d = 0;
    while (ks.length) { const e = ks[0]; d++; if (!DataParse.isBranch(e)) break; ks = DataParse.kids(e); }
    expect(d).toBeGreaterThan(N - 3);
    expect(performance.now() - t0).toBeLessThan(2000);   // 0.887 までは 9 秒
  });
  test('NDJSON の行の中も見張りを飛ばす', () => {
    const p = DataParse.parse('{"a":{"b":[1]}}\n', 'ndjson');
    const a = DataParse.kids(p.top[0])[0];
    expect(a.tree).toBe(true);
    expect(DataParse.kids(a)[0].tree).toBe(true);
  });
  test('YAML の別名の循環は今までどおり見つける', () => {
    const p = DataParse.parse('a: &a\n  next: *a\n', 'yaml');
    const a = p.top[0];
    const next = DataParse.kids(a)[0];
    expect(next.k).toBe('next');
    expect(next.loop).toBe(a);
    expect(next.tree).toBeUndefined();
  });
});
