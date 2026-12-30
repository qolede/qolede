// @vitest-environment happy-dom
// 【追加 0.5551】誤り・安定のレビュー 13 巡目の 4 回目 (120 回目)
//   S1 XML スプレッドシート 2003 の行の繰り返し (ss:Span) で、セルの無い行を 1 行ずつ作っていた
//   S2 XML スプレッドシート 2003・ODS の大きすぎる結合を 10 万行・2,000 列に縮めて残し、表が広がった
//   S3 AVI の見出しの strl の入れ子をたどり、深いと Maximum call stack size exceeded
import { describe, expect, test } from 'vitest';
import { readSpreadsheetMl } from '../../src/office-core/ooxml/xmlss';
import { SheetView } from '../../src/office-core/common/sheet-view';
import { parseAvi } from '../../src/app/formats/media/avi';
import { FormatError } from '../../src/common/errors';

const book = (table: string) => '<?xml version="1.0"?><?mso-application progid="Excel.Sheet"?>' +
  '<Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet" xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet">' +
  '<Worksheet ss:Name="A"><Table>' + table + '</Table></Worksheet></Workbook>';
const sheetOf = async (table: string) => { const { wb } = readSpreadsheetMl(book(table)); return { wb, sh: await wb.sheets[0].load!() as any }; };

describe('S1 行の繰り返し', () => {
  test('高さだけの行の繰り返しは 1,024 行まで並べ、残りは続いた行にする', async () => {
    const t0 = performance.now();
    const { sh } = await sheetOf('<Row ss:Span="1048575" ss:Height="20"/><Row ss:Index="5"><Cell><Data ss:Type="String">x</Data></Cell></Row>');
    expect(performance.now() - t0).toBeLessThan(2000);
    expect(sh.rows.size).toBeLessThanOrEqual(1024);
    expect(sh.rowRuns).toEqual([{ r1: 1025, r2: 1048576, ht: 20, hidden: false }]);
    expect(sh.rows.get(1).ht).toBe(20);
  });
  test('セルのある行の繰り返しは、今までどおり行ごとに写す', async () => {
    const { sh } = await sheetOf('<Row ss:Span="2"><Cell><Data ss:Type="Number">7</Data></Cell></Row><Row><Cell><Data ss:Type="Number">8</Data></Cell></Row>');
    expect([1, 2, 3, 4].map(r => sh.rows.get(r)?.cells.get(1)?.v)).toEqual([7, 7, 7, 8]);
    expect(sh.rowRuns).toBeUndefined();
  });
  test('隠した行の繰り返しも続いた行に残る', async () => {
    const { sh } = await sheetOf('<Row ss:Span="5000" ss:Hidden="1"/>');
    expect(sh.rows.size).toBe(1024);
    expect(sh.rowRuns[0]).toMatchObject({ r1: 1025, r2: 5001, hidden: true });
  });
});

describe('S2 大きすぎる結合', () => {
  test('列全体の結合では表を広げない (xlsx と同じ)', async () => {
    const { wb, sh } = await sheetOf('<Row><Cell ss:MergeDown="1048575"><Data ss:Type="String">見出し</Data></Cell><Cell><Data ss:Type="String">y</Data></Cell></Row><Row><Cell ss:Index="2"><Data ss:Type="String">z</Data></Cell></Row>');
    expect(sh.merges[0]).toEqual({ r1: 1, c1: 1, r2: 1048576, c2: 1 });
    const v: any = new SheetView(wb as any, sh, document.createElement('div'));
    await v.build();
    expect(v.maxR).toBe(2);
  });
  test('ふつうの結合はそのまま', async () => {
    const { sh } = await sheetOf('<Row><Cell ss:MergeAcross="2" ss:MergeDown="1"><Data ss:Type="String">a</Data></Cell></Row>');
    expect(sh.merges[0]).toEqual({ r1: 1, c1: 1, r2: 2, c2: 3 });
  });
});

describe('S3 AVI の strl の入れ子', () => {
  const le32 = (v: number) => [v & 255, (v >> 8) & 255, (v >> 16) & 255, (v >>> 24) & 255];
  const s = (x: string) => [...x].map(c => c.charCodeAt(0));
  test('strl を 20 万段重ねた見出しでも、スタックがあふれず FormatError', async () => {
    const n = 200000, inner = [...s('strh'), ...le32(56), ...s('vids'), ...new Array(52).fill(0)];
    const hd = new Uint8Array(n * 12 + inner.length);
    for (let i = 0; i < n; i++) hd.set([...s('LIST'), ...le32((n - i) * 12 - 4 + inner.length), ...s('strl')], i * 12);
    hd.set(inner, n * 12);
    const head = [...s('RIFF'), ...le32(hd.length + 16), ...s('AVI '), ...s('LIST'), ...le32(hd.length + 4), ...s('hdrl')];
    const all = new Uint8Array(head.length + hd.length);
    all.set(head); all.set(hd, head.length);
    await expect(parseAvi(new Blob([all]))).rejects.toBeInstanceOf(FormatError);
  });
  test('ふつうの strl は読む', async () => {
    const strl = [...s('LIST'), ...le32(4 + 64), ...s('strl'), ...s('strh'), ...le32(56), ...s('vids'), ...s('MJPG'), ...new Array(48).fill(0)];
    const hdrl = [...s('LIST'), ...le32(4 + strl.length), ...s('hdrl'), ...strl];
    const all = new Uint8Array([...s('RIFF'), ...le32(4 + hdrl.length), ...s('AVI '), ...hdrl]);
    const info = await parseAvi(new Blob([all]));
    expect(info.streams.map(x => x.type)).toEqual(['vids']);
  });
});
