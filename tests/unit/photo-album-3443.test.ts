// @vitest-environment happy-dom
// 【追加 0.3443】工事写真台帳の第 2 段 (用紙・様式・巻末の参考図・説明の手直し)
import { describe, expect, test } from 'vitest';
import { albumEditLines, albumEditText, albumForm, albumForms, albumFrame, albumFrameBelow, albumFrameRight, albumNoRanges, albumPaper, albumRefList, albumRefPages, albumRefPairs, albumShortLines } from '../../src/common/delivery/photo-album';

describe('工事写真台帳の第 2 段 (0.3443)', () => {
  test('用紙と様式', () => {
    expect(albumForms('A4-port').map(f => f.per)).toEqual([3, 2, 6, 4]);
    expect(albumForms('A4-land').map(f => f.per)).toEqual([3, 6]);
    expect(albumForms('A3-land').map(f => f.per)).toEqual([6, 4, 12]);
    expect(albumForm('A4-land', 2).per).toBe(3);   // 無い枚数はその用紙の既定
    expect(albumPaper('A3-land')).toMatchObject({ W: 420, H: 297, BODY_W: 395 });
  });
  test('写真の右に説明: A4 縦は 0.965 と同じ、見開きは列の幅で', () => {
    expect(albumFrame(3, 0)).toEqual({ w: 112, h: 84, desc: 69 });
    const f = albumFrameRight(albumForm('A3-land', 6), 'A3-land', 0);
    expect(f.colW).toBeCloseTo(193.5, 1);
    expect(f.w + 4 + f.desc).toBeCloseTo(f.colW, 1);
    expect(3 * f.h + 2 * 4).toBeLessThanOrEqual(albumPaper('A3-land').BODY_H + 0.01);
  });
  test('写真の下に説明: こまが本文に収まり、低い説明は短い説明 (4 行)', () => {
    for (const [paper, per] of [['A4-port', 6], ['A4-port', 4], ['A4-land', 3], ['A4-land', 6], ['A3-land', 12], ['A3-port', 6]] as [string, number][]) {
      const form = albumForm(paper, per), B = albumPaper(paper);
      for (const head of [false, true]) {
        const f = albumFrameBelow(form, paper, head);
        expect(form.rows * (f.band + f.h + 1 + f.descH) + (form.rows - 1) * 4).toBeLessThanOrEqual(B.BODY_H + 0.05);
        expect(form.cols * f.cw + (form.cols - 1) * 4).toBeLessThanOrEqual(B.BODY_W + 0.05);
        expect(f.w).toBeLessThanOrEqual(f.cw + 0.01);
        expect(f.descH).toBeGreaterThanOrEqual(15.9);
      }
    }
    expect(albumFrameBelow(albumForm('A4-port', 6), 'A4-port', false).short).toBe(true);
    expect(albumFrameBelow(albumForm('A4-port', 4), 'A4-port', false).short).toBe(false);
    const s = albumShortLines([{ k: 'No.', v: '7' }, { k: '工種', v: '道路土工' }, { k: '写真タイトル', v: '掘削' }, { k: '撮影箇所', v: 'No.3' }, { k: '撮影年月日', v: '2026(R8).4.2' }, { k: '施工管理値', v: '幅 3 m' }], ['R-01']);
    expect(s.map(l => l.k + '=' + l.v)).toEqual(['=No.7　2026(R8).4.2　参考図 R-01', '工種=道路土工', '写真タイトル=掘削', '撮影箇所=No.3']);
  });
  test('巻末の参考図: 同じ図は 1 回、出てきた順に R-01…、関連写真の No.', () => {
    const pairs = albumRefPairs([['参考図ファイル名', 'D1.JPG'], ['参考図タイトル', '位置図'], ['参考図ファイル名(2)', 'D2.JPG'], ['参考図タイトル(2)', '断面図']]);
    expect(pairs).toEqual([{ name: 'D1.JPG', title: '位置図' }, { name: 'D2.JPG', title: '断面図' }]);
    const r = albumRefList([
      { no: 1, refs: [{ id: 'a', name: 'D1.JPG', title: '位置図' }] },
      { no: 2, refs: [{ id: 'b', name: 'D2.JPG', title: '断面図' }, { id: 'a', name: 'D1.JPG', title: '' }] },
      { no: 3, refs: [{ id: 'a', name: 'D1.JPG', title: '' }] }, { no: 5, refs: [{ id: 'a', name: 'D1.JPG', title: '' }] }]);
    expect(r.refs.map(x => [x.label, x.title, x.photos])).toEqual([['R-01', '位置図', [1, 2, 3, 5]], ['R-02', '断面図', [2]]]);
    expect(r.byNo.get(2)).toEqual(['R-01', 'R-02']);
    expect(albumNoRanges([5, 1, 2, 3, 8, 9])).toBe('1〜3、5、8、9');
    const pages = albumRefPages(45, 20);
    expect(pages.filter(p => p.refTable).map(p => p.refTable)).toEqual([[0, 20], [20, 40], [40, 45]]);
    expect(pages.filter(p => p.ref !== undefined).length).toBe(45);
    expect(albumRefPages(0, 20)).toEqual([]);
  });
  test('説明の手直し: 「項目: 値」の行と No.', () => {
    const t = albumEditText([{ k: 'No.', v: '3' }, { k: '工種', v: '道路土工' }, { k: '説明', v: '幅を測った' }]);
    expect(t).toBe('工種: 道路土工\n説明: 幅を測った');
    expect(albumEditLines(3, t + '\n\n自由な行\n撮影箇所：No.5')).toEqual([{ k: 'No.', v: '3' }, { k: '工種', v: '道路土工' }, { k: '説明', v: '幅を測った' }, { k: '', v: '自由な行' }, { k: '撮影箇所', v: 'No.5' }]);
  });
});
