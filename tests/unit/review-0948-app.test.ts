// @vitest-environment happy-dom
// 【追加 0.948】コード全体のレビュー (0.946 が対象) の直しのうち、本体 (src/app) の分を確かめる。
import { describe, expect, test } from 'vitest';
import { PointRead } from '../../src/app/formats/points/point-read';
import { readSoil } from '../../src/app/formats/geotech/soil-table';
// 【変更 0.11341】単位は rust/kernels の soil.rs が付ける (一覧表を読んで列の単位を見る)
const soilUnit = (name: string, ver: number) => { const r = readSoil('<SOILTESTLIST DTD_version="' + ver + '"><試験情報><一般><' + name + '>1</' + name + '></一般></試験情報></SOILTESTLIST>'); return r && r.kind === 'list' ? r.cols[0].unit : null; };
import { DataRead } from '../../src/app/formats/data/data-read';
import { PdfFacts } from '../../src/app/formats/pdf/pdf-facts';
import { printCssStr } from '../../src/app/shell/print';

describe('A3-01 PCD (binary): 途中で切れたファイルも、残っている点を読む', () => {
  test('見出しは 10 点、中身は 2 点', async () => {
    const hdr = 'VERSION .7\nFIELDS x y z\nSIZE 4 4 4\nTYPE F F F\nCOUNT 1 1 1\nWIDTH 10\nHEIGHT 1\nPOINTS 10\nDATA binary\n';
    const f = new File([hdr, new Float32Array([1, 2, 3, 4, 5, 6])], 'a.pcd');
    const ps = await PointRead.read(f);   // 0.946 までは RangeError
    expect(ps && ps.n).toBe(2);
    expect(JSON.stringify(ps)).toContain('途中で切れています');
  });
});

describe('A3-02 ファイルの中の名前で表を引くとき、constructor などを拾わない', () => {
  test('土質の単位・拡張子の表', () => {
    expect(soilUnit('constructor', 5)).toBe('');
    expect(soilUnit('toString', 5)).toBe('');
    expect(DataRead.formatOf('constructor')).toBeNull();
    expect(DataRead.formatName('toString')).toBe('');
    expect(PointRead.fmtOf('x.constructor')).toBeNull();
    expect(PointRead.fmtOf('x.las')).toBe('las');
  });
});

describe('A2-02 PDF のページの大きさ: 長い数字の並びでも止まらない', () => {
  test('/MediaBox [ の後ろに 20 万字の数字', () => {
    const t = Date.now();
    expect(PdfFacts.pageSizeOf('<< /Type /Page /MediaBox [' + '1'.repeat(200000) + 'x] >>')).toBeNull();
    expect(Date.now() - t).toBeLessThan(1000);   // 0.946 までは数十秒
    expect(PdfFacts.pageSizeOf('<< /Type /Page /MediaBox [0 0 595.3 841.9] >>')).toEqual({ w: 595.3, h: 841.9 });
  });
});

describe('A2-03 印刷の @page の文字列: 制御文字で CSS の文字列が終わらない', () => {
  test('\\f も空白にする', () => {
    const s = printCssStr('X\f}} tr{display:none} "a\\b');
    expect(s).not.toMatch(/[\u0000-\u001f]/);
    expect(s).toBe('"X }} tr{display:none} \\"a\\\\b"');
  });
});
