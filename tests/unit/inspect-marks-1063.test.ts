// 【追加 0.1063】検査の印とひとこと: CSV の書き出し・読み戻し・重ね方
import { describe, expect, test } from 'vitest';
import { inspectCsv, inspectKey, isEmptyMark, mergeMarks, parseCsvRows, parseInspectCsv } from '../../src/common/delivery/inspect-marks';
import type { InspectMark } from '../../src/common/delivery/inspect-marks';

describe('A1 検査の印', () => {
  const at = new Date(2026, 11, 5, 9, 30, 15).getTime();
  const marks: InspectMark[] = [
    { path: 'R/PHOTO/PIC/P0000001.JPG', state: 'done', note: '', at },
    { path: 'R/MEET/MEET0001.PDF', state: 'issue', note: '押印の欄が空。\n「再提出」を求める, 2 か所', at },
    { path: 'R/DRAWINGF/D0001.P21', state: '', note: '=SUM(A1) のような値', at }
  ];
  test('CSV は BOM 付き、見出し・印の名前・日時・式よけ', () => {
    const csv = inspectCsv(marks, p => p.endsWith('.JPG') ? '掘削状況' : '');
    expect(csv.startsWith('﻿"ファイル","印","ひとこと","更新日時","表題"\r\n')).toBe(true);
    expect(csv).toContain('"R/PHOTO/PIC/P0000001.JPG","検査済","","2026-12-05 09:30:15","掘削状況"');
    expect(csv).toContain('"指摘あり","押印の欄が空。\n「再提出」を求める, 2 か所"');
    expect(csv).toContain('"未","\'=SUM(A1) のような値"');
  });
  test('書いた CSV を読み戻すと同じ印になる', () => {
    expect(parseInspectCsv(inspectCsv(marks))).toEqual(marks);
  });
  test('列の並びが違っても、Excel で保存し直した (引用符なし) CSV も読む。印の無い行は飛ばす', () => {
    const t = '印,ファイル,ひとこと\r\n検査済,A/B.PDF,\r\n未,A/C.PDF,\r\n指摘あり,A/D.PDF,"x,y"\r\n';
    expect(parseInspectCsv(t)).toEqual([
      { path: 'A/B.PDF', state: 'done', note: '', at: 0 },
      { path: 'A/D.PDF', state: 'issue', note: 'x,y', at: 0 }]);
    expect(parseInspectCsv('No.,ファイル,信憑性確認\r\n1,a,OK')).toBeNull();
    expect(parseCsvRows('a,"b""c"\n\nd')).toEqual([['a', 'b"c'], ['d']]);
  });
  test('重ねるときは新しい方を残す', () => {
    const cur = new Map<string, InspectMark>([['a', { path: 'a', state: 'done', note: '', at: 200 }], ['b', { path: 'b', state: 'issue', note: 'x', at: 100 }]]);
    const r = mergeMarks(cur, [{ path: 'a', state: 'issue', note: '古い', at: 100 }, { path: 'b', state: 'done', note: '', at: 300 }, { path: 'c', state: 'done', note: '', at: 1 }]);
    expect(r).toEqual({ added: 1, updated: 1, kept: 1 });
    expect(cur.get('a')!.state).toBe('done');
    expect(cur.get('b')!.state).toBe('done');
  });
  test('鍵と空の印', () => {
    expect(inspectKey('CD01', ' 〇〇 工事 ')).toBe('qolede-inspect:CD01|〇〇 工事');
    expect(isEmptyMark({ state: '', note: '  ' })).toBe(true);
    expect(isEmptyMark({ state: '', note: 'a' })).toBe(false);
  });
});
