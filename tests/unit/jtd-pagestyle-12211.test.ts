// @vitest-environment happy-dom
// 【追加 0.12211】一太郎文書の用紙のスタイル (/PageLayoutStyle)、字数で決める字送り、均等割付の幅、幅の違う書体の全角の空白
import { describe, expect, test } from 'vitest';
import { JtdX } from '../../src/office-core/jtdx';
import type { JtdxPageSetup, JtdxPara } from '../../src/office-core/jtdx';
import { renderJtd } from '../../src/office-core/jtd-layout';

const u16 = (v: number) => [v >> 8 & 255, v & 255];
const u32 = (v: number) => [v >>> 24 & 255, v >>> 16 & 255, v >>> 8 & 255, v & 255];
const chars = (s: string) => [...s].map(c => c.charCodeAt(0));
// 番号つきのサブの並び (SsmgV.01)
function ssmg(subs: [number, number[]][]) {
  const bs = 64, blocks: number[][] = [], dir: number[] = [];
  for (const [id, data] of subs) {
    const at = blocks.length;
    for (let o = 0; o < data.length; o += bs) { const b = data.slice(o, o + bs); while (b.length < bs) b.push(0); blocks.push(b); }
    const n = blocks.length - at;
    dir.push(...u32(id), ...u32(0), ...u32(data.length), ...u32(n), ...u32(n), ...Array.from({ length: n }, (_, i) => u32(at + i)).flat());
  }
  return new Uint8Array([...chars('SsmgV.01'), ...u32(subs.length), ...u32(bs), ...u32(blocks.length), ...blocks.flat(), ...dir]);
}
const text = (s: string) => { const u = [...chars(s), 0x0a]; return [...chars('TextV.01'), ...u32(u.length), ...u.flatMap(u16)]; };
const rec = (tag: number, ...p: number[]) => [...u16(tag), ...u16(p.length), ...p];
const view = (...r: number[][]) => { const b = r.flat(); return new Uint8Array([0, 1, 0, 2, 0x10, 0, ...u32(b.length), ...b]); };
const name = (s: string) => [...u16(s.length + 1), ...chars(s).flatMap(u16), 0, 0];

describe('用紙のスタイル', () => {
  const base = view(rec(0x100b, 0x80, ...u16(80)), rec(0x100d, 2, ...u16(40)), rec(0x1006, 1, ...u32(370)));
  // 区画 3: 横向きの用紙、余白 20・10・22・24 mm、12 pt・字間 50/1024、半角 72 字、36 行、柱 (場所 1、下から 17 mm)
  const region = [...u16(0x4444), ...u16(0), ...name('横'),
    ...rec(0x4001, 0x07, 0, 0, ...u32(29700), ...u32(21000)),
    ...rec(0x4002, 0x7c, 0, ...u16(2000), ...u16(1000), ...u16(2200), ...u16(2400)),
    ...rec(0x4006, 0, 0, 1, ...u32(423), 0x3f, 0, ...u16(50)),
    ...rec(0x400a, 0x81, 0, ...u16(72)), ...rec(0x4008, 3, 1, ...u16(36)),
    ...rec(0x3106, 3, 0, 9, 1, ...u16(1700)), ...u16(0xffff)];
  const style = ssmg([[1, [...u16(1), ...name('横'), ...u32(3)]], [2, [...u16(1), ...name('横'), ...u16(5)]], [3, region]]);

  test('名前で区画とスタイルの番号を結び、用紙・余白・字・行数・柱を読む', () => {
    const m = JtdX.pageStyles(base, style, ssmg([[27, text('柱の字')], [28, text('別の場所')]]));
    expect([...m.keys()]).toEqual([5]);
    const p = m.get(5)!;
    expect([p.paperMm, p.marginsMm, p.fontPt, p.charsPerLine, p.linesPerPage]).toEqual([[297, 210], [20, 10, 22, 24], 12, 36, 36]);
    expect(p.charPitch).toBeCloseTo(50 / 1024, 6);
    expect(p.headers.map(h => [h.place, h.distMm, (h.blocks?.[0] as JtdxPara).runs[0].text])).toEqual([[1, 17, '柱の字']]);
  });
  test('余白の記録のビット 0 の値は 2 バイトで読む', () => {
    const ff = [...u16(0x4444), ...u16(0), ...name('横'),
      ...rec(0x4002, 0xff, 0, 0, 0, 0, ...u16(2000), ...u16(2000), ...u16(2389), ...u16(2387), ...u16(1000)), ...u16(0xffff)];
    const m = JtdX.pageStyles(base, ssmg([[1, [...u16(1), ...name('横'), ...u32(3)]], [2, [...u16(1), ...name('横'), ...u16(5)]], [3, ff]]), null);
    expect([m.get(5)!.marginsMm, m.get(5)!.colGapMm]).toEqual([[20, 20, 23.89, 23.87], 10]);
  });
  test('壊れた記録では空の表を返す', () => {
    expect(JtdX.pageStyles(base, new Uint8Array(40), null).size).toBe(0);
    expect(JtdX.pageStyles(null, null, null).size).toBe(0);
  });
  test('字数の印の値が 1 なら、字数が省かれていても標準の字間を使わない。マスクの 40 の値も 1 なら、字間を 5% 刻みに切り捨てる', () => {
    const f = rec(0x1006, 1, ...u32(370), 0, 0, 2, ...u16(28));
    expect(JtdX.pageSetup(view(f, rec(0x100b, 0x03, 1, 0, 0xda)))?.charPitch).toBeUndefined();
    const pitch = (half: number) => JtdX.pageSetup(view(f, rec(0x1002, 0, 0x78, ...u16(2000), ...u16(2000), ...u16(2000), ...u16(2000)), rec(0x100b, 0xc3, 1, 0, 0xda, 1, ...u16(half))))?.charPitch;
    expect([91, 86, 80].map(pitch)).toEqual([0, 0.05, 0.1]);   // 170 mm・10.5 pt で、字間は 0.9%・6.8%・14.7%
    expect(JtdX.pageSetup(view(f, rec(0x100b, 0x02, 0, 0xda)))?.charPitch).toBeCloseTo(28 / 1024, 6);
  });
});

describe('組み方', () => {
  const setup = (o: Partial<JtdxPageSetup> = {}): JtdxPageSetup => ({ paperMm: [210, 297], marginsMm: [30, 30, 30, 30], charsPerLine: 40, linesPerPage: 40, fontPt: 12, columns: 1, colGapMm: 0, vertical: false, headers: [], pageStart: 1, ...o });
  const run = (t: string, o = {}) => ({ text: t, style: {}, ...o });
  const para = (t: string, o = {}, r = {}) => ({ type: 'paragraph', align: 'left', runs: [run(t, r)], ...o });
  const draw = async (list: unknown[], extra = {}, formatted = {}) => {
    const blocks = Object.assign([...list], { tabMm: null, lineMark: true, ...extra });
    const model: any = { formatted: { page: setup(), blocks, fonts: new Map([[1, 'ＭＳ Ｐ明朝']]), ...formatted }, blocks: [], boxes: [], images: [], vectors: [], anchors: [], warnings: [], stats: {} };
    const host = document.createElement('div');
    document.body.appendChild(host);
    await renderJtd(model, host, null, null, '');
    host.remove();
    return host;
  };
  const wide = setup({ paperMm: [297, 210], fontPt: 9, linesPerPage: 20 });
  const sheets = new Map([[0, setup()], [1, wide]]);
  const look = (h: HTMLElement) => [...h.querySelectorAll<HTMLElement>('.jtd-page')].map(p => [p.style.width, p.style.fontSize, p.style.getPropertyValue('--jtd-lh')]);

  test('用紙ごとに、大きさ・字・行送りを替える。改ページで作った空の用紙は作り直す', async () => {
    const h = await draw([para('縦'), para('横', { page: 1, pageBreakBefore: true }), para('縦', { page: 1 })], { pageMark: -1, pageStyles: [0, 1, 0] }, { sheets });
    expect(look(h)).toEqual([['794px', '12pt', '5.92mm'], ['1123px', '9pt', '7.50mm'], ['794px', '12pt', '5.92mm']]);
  });
  test('行送りの記録は、同じスタイルの用紙のものだけを使う', async () => {
    const h = await draw([para('縦'), para('横', { page: 1 })], { pageMark: -1, pageStyles: [0, 1], pitches: [[423, 800], [317, 600, 1]] }, { sheets });
    expect(look(h).map(x => x[2])).toEqual(['8.00mm', '6.00mm']);
  });
  test('スタイルの替わる行で表を分ける。改ページの後の表の頭の替わり目も数える', async () => {
    const row = (page = 0) => ({ cells: [{ left: 0, right: 20, paragraphs: [para('字')], shade: null, align: null }], x0: 0, rules: [], width: 20, feed: null, page });
    const h = await draw([para('頭'), { type: 'table', width: 20, pageBreakBefore: true, rows: [row(1), row(1)] }], { pageMark: -1, pageStyles: [0, 0, 1] }, { sheets });
    expect(look(h).map(x => x[0])).toEqual(['794px', '794px', '1123px']);
    expect(h.querySelectorAll('table').length).toBe(2);
  });
  test('均等割付の幅に標準の字間を加える', async () => {
    const h = await draw([para('下越', {}, { fit: 220 })], {}, { page: setup({ charPitch: 50 / 1024 }) });
    expect(h.querySelector<HTMLElement>('.jtd-fit')!.style.width).toBe('48.84mm');   // 11 字ぶん (220 ÷ 20) × 12 pt × (1 + 50/1024)
    const g = parseFloat(h.querySelector<HTMLElement>('.jtd-fit')!.style.getPropertyValue('--jtd-fx'));
    expect(g).toBeCloseTo(48.84 - 2 * 12 * 25.4 / 72 * (1 + 50 / 1024), 1);   // 余りは字の間 (2 字なら 1 か所) に足す
  });
  test('幅の違う書体の全角の空白は、幅を決めた箱に入れる', async () => {
    const h = await draw([para('　字　字', {}, { style: { font: 1 } }), para('　字')]);
    expect(h.querySelectorAll('.jtd-sf').length).toBe(2);
    expect(h.querySelector('.jtd-fp')!.textContent).toBe('　字　字');
  });
});
