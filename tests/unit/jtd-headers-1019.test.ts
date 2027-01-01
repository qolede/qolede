// @vitest-environment happy-dom
// 【追加 0.1019】一太郎の柱 (ヘッダー・フッター)。/DocumentViewStyles の 3k06・3k07 と /Header のサブ (場所 k − 1 番) を
// 小さく作って読み、用紙に描く。読み方は ezpzfile-jtd 0.5.11 (一太郎文書ファイル解析の 作業_ezpz0514 で sample と PDF を照合)
import { describe, expect, test } from 'vitest';
import { JtdX } from '../../src/office-core/jtd/jtdx';
import { renderJtd } from '../../src/office-core/jtd/layout';

const u16 = (v: number) => [v >> 8 & 255, v & 255];
const u32 = (v: number) => [v >>> 24 & 255, v >>> 16 & 255, v >>> 8 & 255, v & 255];
function viewStyles(recs: [number, number[]][]) {
  const body = recs.flatMap(([t, p]) => [...u16(t), ...u16(p.length), ...p]);
  return new Uint8Array([0, 1, 0, 2, 0x10, 0, ...u32(body.length), ...body]);
}
function textV(s: string) {
  const units = [...s].flatMap(c => u16(c.charCodeAt(0)));
  return [...Array.from('TextV.01', c => c.charCodeAt(0)), ...u32(s.length), ...units];
}
function ssmg(subs: [number, number[]][]) {
  const bs = 256, blocks: number[][] = [], dir: number[] = [];
  for (const [id, data] of subs) {
    const ids: number[] = [];
    for (let o = 0; o < data.length; o += bs) { ids.push(blocks.length); const b = data.slice(o, o + bs); while (b.length < bs) b.push(0); blocks.push(b); }
    dir.push(...u32(id), ...u32(0), ...u32(data.length), ...u32(ids.length), ...u32(ids.length), ...ids.flatMap(u32));
  }
  return new Uint8Array([...Array.from('SsmgV.01', c => c.charCodeAt(0)), ...u32(subs.length), ...u32(bs), ...u32(blocks.length), ...blocks.flat(), ...dir]);
}

describe('一太郎の柱', () => {
  test('3k06 の出す・距離と 3k07 の揃えを読む。出さない柱 (bit0 が 1 でない・bit2) は入れない', () => {
    const ps = JtdX.pageSetup(viewStyles([
      [0x3106, [3, 0, 9, 1, ...u16(1800)]], [0x3107, [0, 0x20, 1, 0]],
      [0x3206, [3, 0, 9, 1, ...u16(2000)]], [0x3207, [0, 0x20, 2, 0]],
      [0x3606, [3, 0, 9, 0, ...u16(900)]],   // 出さない
      [0x3706, [3, 0, 0x0d, 1, ...u16(900)]],   // bit2 が立つ
    ]))!;
    expect(ps.headers).toEqual([{ place: 1, align: 1, distMm: 18 }, { place: 2, align: 2, distMm: 20 }]);
    expect(ps.pageStart).toBe(1);
  });
  test('/Header のサブを番号ごとに段落に分ける (空のサブは入れない)', () => {
    const t = JtdX.headerTexts(ssmg([[0, textV('- ? -')], [1, textV('科学者と芸術家')], [2, textV('　')]]));
    expect([...t.keys()]).toEqual([0, 1]);
    expect(t.get(1)!.map(p => p.type === 'paragraph' ? p.runs.map(r => r.text).join('') : '')).toEqual(['科学者と芸術家']);
  });
  test('用紙に柱を描く: 下の中央にページ番号、上の右に文字。開始番号が 1 に満たない用紙には番号を出さない', async () => {
    const page = { paperMm: [210, 297], marginsMm: [30, 30, 25, 20], charsPerLine: 40, linesPerPage: 40, fontPt: 10.5, columns: 1, colGapMm: 0, vertical: false, pageStart: 0,
      headers: [{ place: 1, align: 1, distMm: 18 }, { place: 2, align: 2, distMm: 20 }] as any[] };
    const texts = JtdX.headerTexts(ssmg([[0, textV('- ? -')], [1, textV('見出し')]]));
    for (const hd of page.headers) hd.blocks = texts.get(hd.place - 1);
    const blocks = Object.assign([
      { type: 'paragraph', runs: [{ text: '1 枚目' }] }, { type: 'paragraph', pageBreakBefore: true, runs: [{ text: '2 枚目' }] },
    ], { tabMm: null });
    const model: any = { formatted: { page, blocks, fonts: new Map() }, blocks: [], boxes: [], images: [], vectors: [], anchors: [], snapTexts: [], warnings: [], stats: {} };
    const host = document.createElement('div');
    document.body.appendChild(host);
    await renderJtd(model, host, null, null, '');
    const pages = [...host.querySelectorAll('.jtd-page')];
    expect(pages.length).toBe(2);
    const hs = (pg: Element) => [...pg.querySelectorAll<HTMLElement>('.jtd-header')];
    expect(hs(pages[0]).map(d => d.textContent)).toEqual(['見出し']);   // 1 枚目の番号は 0 なので出さない
    expect(hs(pages[1]).map(d => d.textContent)).toEqual(['- 1 -', '見出し']);
    const [num, top] = hs(pages[1]);
    expect(num.style.bottom).toBe('18mm');
    expect((num.firstElementChild as HTMLElement).style.textAlign).toBe('center');
    expect(top.style.top).toBe('20mm');
    expect((top.firstElementChild as HTMLElement).style.textAlign).toBe('right');
    expect(top.style.left).toBe(Math.round(25 * 96 / 25.4) + 'px');
    host.remove();
  });
  test('柱の「?/*」の「*」は最後のページの番号', async () => {
    const page = { paperMm: [210, 297], marginsMm: [30, 30, 30, 30], charsPerLine: 40, linesPerPage: 40, fontPt: 10.5, columns: 1, colGapMm: 0, vertical: false, pageStart: 1,
      headers: [{ place: 1, align: 1, distMm: 18 }] as any[] };
    page.headers[0].blocks = JtdX.headerTexts(ssmg([[0, textV('- ?/* -')]])).get(0);
    const blocks = Object.assign([1, 2, 3].map(k => ({ type: 'paragraph', pageBreakBefore: k > 1, runs: [{ text: k + ' 枚目 *' }] })), { tabMm: null });
    const model: any = { formatted: { page, blocks, fonts: new Map() }, blocks: [], boxes: [], images: [], vectors: [], anchors: [], snapTexts: [], warnings: [], stats: {} };
    const host = document.createElement('div');
    document.body.appendChild(host);
    await renderJtd(model, host, null, null, '');
    expect([...host.querySelectorAll('.jtd-header')].map(d => d.textContent)).toEqual(['- 1/3 -', '- 2/3 -', '- 3/3 -']);
    expect(host.textContent).toContain('1 枚目 *');
    host.remove();
  });
  test('2 と 3 がそろうと 2 は奇数ページ、3 は偶数ページ', async () => {
    const page = { paperMm: [210, 297], marginsMm: [30, 30, 30, 30], charsPerLine: 40, linesPerPage: 40, fontPt: 10.5, columns: 1, colGapMm: 0, vertical: false, pageStart: 1,
      headers: [{ place: 2, align: 0, distMm: 10 }, { place: 3, align: 2, distMm: 10 }] as any[] };
    const texts = JtdX.headerTexts(ssmg([[1, textV('奇数')], [2, textV('偶数')]]));
    for (const hd of page.headers) hd.blocks = texts.get(hd.place - 1);
    const blocks = Object.assign([1, 2, 3].map(k => ({ type: 'paragraph', pageBreakBefore: k > 1, runs: [{ text: k + ' 枚目' }] })), { tabMm: null });
    const model: any = { formatted: { page, blocks, fonts: new Map() }, blocks: [], boxes: [], images: [], vectors: [], anchors: [], snapTexts: [], warnings: [], stats: {} };
    const host = document.createElement('div');
    document.body.appendChild(host);
    await renderJtd(model, host, null, null, '');
    expect([...host.querySelectorAll('.jtd-page')].map(pg => [...pg.querySelectorAll('.jtd-header')].map(d => d.textContent).join())).toEqual(['奇数', '偶数', '奇数']);
    host.remove();
  });
});
