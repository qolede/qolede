// 【追加 0.965】工事写真台帳の印刷 (第 1 段、common/photo-album)
import { describe, expect, test } from 'vitest';
import { albumDate, albumFrame, albumLines, albumParts, albumPeriod, albumPixels, albumPlan, eraYear, parseYmd } from '../../src/common/delivery/photo-album';

describe('日付 (和暦西暦併記)', () => {
  test('作者の例: 2026(R8).12.4', () => {
    expect(albumDate('2026-12-04')).toBe('2026(R8).12.4');
    expect(albumDate('2026/12/4')).toBe('2026(R8).12.4');
    expect(albumDate('2026:12:04 09:15:00')).toBe('2026(R8).12.4');
    expect(albumDate('20261204')).toBe('2026(R8).12.4');
  });
  test('元号の変わり目', () => {
    expect(eraYear(2019, 4, 30)).toBe('H31');
    expect(eraYear(2019, 5, 1)).toBe('R1');
    expect(eraYear(1989, 1, 7)).toBe('S64');
    expect(eraYear(1989, 1, 8)).toBe('H1');
    expect(albumDate('1999-03-31')).toBe('1999(H11).3.31');
  });
  test('読めない日付はそのまま', () => {
    expect(parseYmd('2026-02-30')).toBeNull();
    expect(albumDate('令和8年')).toBe('令和8年');
    expect(albumDate('')).toBe('');
  });
  test('工期', () => {
    expect(albumPeriod('2026-04-21', '2026-12-19')).toBe('2026(R8).4.21 〜 2026(R8).12.19');
    expect(albumPeriod('', '')).toBe('');
  });
});

describe('説明欄', () => {
  const f: [string, string][] = [['写真-大分類', '工事'], ['写真区分', '出来形管理写真'], ['工種', '道路土工'], ['種別', '掘削工'], ['細別', '掘削工'],
    ['写真タイトル', '掘削 No.3'], ['撮影箇所', 'No.3+10'], ['撮影年月日', '2026-04-02'], ['施工管理値', '幅 3.02 m'], ['施工管理値(2)', '高さ 1.51 m'],
    ['代表写真', '1'], ['提出頻度写真', '1'], ['参考図ファイル名', 'D0000001.JPG'], ['参考図タイトル', '掘削の位置図'], ['受注者説明文', '']];
  test('標準', () => {
    const l = albumLines(7, f, { file: 'P0000003.JPG' });
    expect(l.map(x => x.k + '=' + x.v)).toEqual([
      'No.=7', '工種=道路土工 / 掘削工', '写真タイトル=掘削 No.3', '撮影箇所=No.3+10', '撮影年月日=2026(R8).4.2',
      '施工管理値=幅 3.02 m', '施工管理値=高さ 1.51 m', '区分=代表写真']);
  });
  test('詳しく: 写真区分・提出頻度・参考図・ファイル名', () => {
    const l = albumLines(7, f, { file: 'P0000003.JPG', detail: true }).map(x => x.k + '=' + x.v);
    expect(l).toContain('写真区分=工事 / 出来形管理写真');
    expect(l).toContain('区分=代表写真・提出頻度写真');
    expect(l).toContain('参考図=掘削の位置図');
    expect(l).toContain('ファイル名=P0000003.JPG');
  });
  test('撮影年月日が無ければ Exif (印付き)。題が無ければファイル名', () => {
    const l = albumLines(1, [], { file: 'X.JPG', exifDate: '2026:04:01 10:00:00' }).map(x => x.k + '=' + x.v);
    expect(l).toEqual(['No.=1', '写真タイトル=X.JPG', '撮影年月日=2026(R8).4.1 (Exif)']);
  });
});

describe('部に分ける', () => {
  const heads = (sizes: number[]) => sizes.flatMap((n, k) => Array.from({ length: n }, () => ['分類' + k]));
  test('200 枚以下は 1 部', () => {
    expect(albumParts(heads([200]), 200)).toEqual([[0, 200]]);
  });
  test('分類の切れ目で切る', () => {
    expect(albumParts(heads([120, 60, 100]), 200)).toEqual([[0, 180], [180, 280]]);
  });
  test('目安の 3/4 より前に切れ目が無ければ目安の枚数で', () => {
    expect(albumParts(heads([100, 400]), 200)).toEqual([[0, 200], [200, 400], [400, 500]]);
    expect(albumParts(heads([150, 51]), 200)).toEqual([[0, 150], [150, 201]]);   // ちょうど 3/4 の切れ目
    expect(albumParts(heads([149, 52]), 200)).toEqual([[0, 200], [200, 201]]);
  });
});

describe('ページの組み方', () => {
  const h = (k: string) => [k];
  test('見出し・枚数・表紙', () => {
    const p = albumPlan([h('A'), h('A'), h('A'), h('A'), h('B')], 3, 'head', true);
    expect(p.length).toBe(3);
    expect(p[0].cover).toBe(true);
    expect(p[1].slots.map(s => s.head)).toEqual(['A', null, null]);
    expect(p[2].slots.map(s => [s.i, s.head])).toEqual([[3, null], [4, 'B']]);
  });
  test('分類ごとに改ページ・見出しなし・通しの番号', () => {
    const p = albumPlan([h('A'), h('B'), h('B')], 3, 'break', false, 10);
    expect(p.map(x => x.slots.map(s => s.i))).toEqual([[10], [11, 12]]);
    expect(albumPlan([h('A'), h('B')], 3, 'none', false)[0].slots.map(s => s.head)).toEqual([null, null]);
  });
  test('枠の大きさ (本文 185 × 271 mm に収まる)', () => {
    expect(albumFrame(3, 0)).toEqual({ w: 112, h: 84, desc: 69 });
    expect(albumFrame(2, 0)).toEqual({ w: 136, h: 102, desc: 45 });
    const f = albumFrame(3, 3);
    expect(3 * f.h + 2 * 4 + 3 * 6).toBeLessThanOrEqual(271.01);
    expect(f.w + 4 + f.desc).toBeCloseTo(185, 1);
  });
  test('縮める画素: 枠に収め、元より大きくしない', () => {
    expect(albumPixels(4000, 3000, 112, 84, 200)).toEqual({ w: 882, h: 661 });
    expect(albumPixels(3000, 4000, 112, 84, 200)).toEqual({ w: 496, h: 661 });
    expect(albumPixels(640, 480, 112, 84, 200)).toEqual({ w: 640, h: 480 });
  });
});

// 【追加 0.990】
import { albumFirstKey } from '../../src/common/delivery/photo-album';
describe('着手前及び完成写真を先頭に (0.990)', () => {
  test('見出しのどれかが着手前及び完成写真 (および の書き方も) なら 0', () => {
    expect(albumFirstKey(['写真', '着手前及び完成写真'])).toBe(0);
    expect(albumFirstKey(['着手前および完成写真', '道路改良'])).toBe(0);
    expect(albumFirstKey(['施工状況写真'])).toBe(1);
    expect(albumFirstKey([])).toBe(1);
  });
});
