// @vitest-environment happy-dom
// 【追加 0.12201】一太郎文書のページ割り (/PageMark)、途中までの行の記録 (/LineMark)、行の高さ、段落の前後のあき、段組の印だけの段落
import { describe, expect, test } from 'vitest';
import { JtdX } from '../../src/office-core/jtd/jtdx';
import type { JtdxPara } from '../../src/office-core/jtd/jtdx';
import { renderJtd } from '../../src/office-core/jtd/layout';

const u16 = (v: number) => [v >> 8 & 255, v & 255];
const u32 = (v: number) => [v >>> 24 & 255, v >>> 16 & 255, v >>> 8 & 255, v & 255];
const chars = (s: string) => [...s].map(c => c.charCodeAt(0));
function docText(units: number[]) {
  const data = [...chars('TextV.01'), ...u32(units.length), ...units.flatMap(u16)];
  const bs = 256, blocks: number[][] = [];
  for (let o = 0; o < data.length; o += bs) { const b = data.slice(o, o + bs); while (b.length < bs) b.push(0); blocks.push(b); }
  const dir = [...u32(0), ...u32(0), ...u32(data.length), ...u32(blocks.length), ...u32(blocks.length), ...blocks.map((_, i) => i).flatMap(u32)];
  return new Uint8Array([...chars('SsmgV.01'), ...u32(1), ...u32(bs), ...u32(blocks.length), ...blocks.flat(), ...dir]);
}
// 行の印: 頭 18 バイト (版、1、行の数の上限、0、組み終えた最後の行) と、行ごとの増分・印
const lineMark = (done: number, ...d: number[]) => new Uint8Array([...u16(0x0909), ...u32(1), ...u32(done + 3), ...u32(0), ...u32(done), ...d.flatMap(v => [...u16(v & 65535), ...u16(2)])]);
const pageRec = (i: number, first: number, last: number, ...w: number[]) => [...u32(i), ...u16(1), ...u16(0), ...u32(first), ...u32(last), ...w.flatMap(u16)];
const pageMark = (...r: number[][]) => new Uint8Array([...Array(12).fill(0), ...r.flat()]);
const lines = [...'甲乙丙丁'].flatMap(c => [...chars(c + '字'), 0x0a]);   // 4 行 (1 行 3 単位)
const pagesOf = (bl: ReturnType<typeof JtdX.parseBlocks>) => bl?.map(b => b.page || 0);

describe('一太郎のページ割り', () => {
  test('用紙の最初の行の段落に、用紙の替わり目を付ける。標準の行送りは字の高さ + 行間', () => {
    const item = [0, 0, 0, 0, 0, 370, 201, 0, 0, 0, 0, 370, 255, 571];
    const bl = JtdX.parseBlocks(docText(lines), lineMark(3, 3, 3, 3, 4), pageMark(pageRec(0, 0, 1, ...item), pageRec(1, 2, 3)));
    expect(pagesOf(bl)).toEqual([0, 0, 1, 0]);
    expect(bl?.pageMark).toBe(-1);
    expect(bl?.pitches).toEqual([[370, 571]]);
  });
  test('途中までしか組んでいない文書は、組み終えた所まで使う', () => {
    const bl = JtdX.parseBlocks(docText(lines), lineMark(1, 3, 3, 3, -20), pageMark(pageRec(0, 0, 1), pageRec(1, 2, 2)));
    expect(bl?.lineMark).toBe(true);
    expect(pagesOf(bl)).toEqual([0, 0, 1, 0]);
    expect(bl?.pageMark).toBe(1);
  });
  test('終わりの空の行から始まる用紙は、白い用紙として残す', () => {
    const bl = JtdX.parseBlocks(docText([...chars('甲字'), 0x0a, ...chars('乙字'), 0x0a, 0x0a, 0x0a]), lineMark(3, 3, 3, 1, 2), pageMark(pageRec(0, 0, 1), pageRec(1, 2, 3)));
    expect(bl?.length).toBe(3);
    expect(pagesOf(bl)).toEqual([0, 0, 1]);
  });
  test('最後の改行の後ろの、何も無い行だけの用紙は出さない', () => {
    const bl = JtdX.parseBlocks(docText([...chars('甲字'), 0x0a, ...chars('乙字'), 0x0a]), lineMark(2, 3, 3, 1), pageMark(pageRec(0, 0, 1), pageRec(1, 2, 2)));
    expect(pagesOf(bl)).toEqual([0, 0]);
  });
});

describe('段落の記録', () => {
  test('段組の印 (0020) だけの段落は落とす。改ページのすぐ後ろの改行は 1 行', () => {
    const sect = [0x1c, 0x20, 12, 0, 0, 0, 0, 0, 12, 0, 0x20, 0x1f];
    const n = (u: number[]) => JtdX.parseBlocks(docText(u))?.length;
    expect(n([...lines, ...sect, 0x0a, ...lines])).toBe(8);
    expect(n([...lines, 0x0c, 0x0a, ...lines])).toBe(9);
  });
  test('段落の前と後のあき (0022・0023)', () => {
    const bl = JtdX.parseBlocks(docText([0x1c, 0x10, 0x12, 0, 0x22, 2, 0x8000, 0, 0x23, 2, 0x8000, 250, 0xffff, 0, 0x12, 0, 0x10, 0x1f, ...lines]));
    expect((bl?.[0] as JtdxPara).sp).toEqual([0, 250]);
    expect((bl?.[1] as JtdxPara).sp).toBeUndefined();
  });
});

describe('行の高さ', () => {
  const draw = async (paras: Partial<JtdxPara>[], extra = {}) => {
    const page = { paperMm: [210, 297], marginsMm: [30, 30, 30, 30], charsPerLine: 40, linesPerPage: 40, fontPt: 12, columns: 1, colGapMm: 0, vertical: false };
    const blocks = Object.assign(paras.map(p => ({ type: 'paragraph', align: 'left', ...p })), { tabMm: null, lineMark: true, pitches: [[423, 846]], ...extra });
    const model: any = { formatted: { page, blocks, fonts: new Map() }, blocks: [], boxes: [], images: [], vectors: [], anchors: [], warnings: [], stats: {} };
    const host = document.createElement('div');
    document.body.appendChild(host);
    await renderJtd(model, host, null, null, '');
    host.remove();
    return host;
  };
  const run = (text: string, sizePt?: number) => ({ text, style: sizePt ? { sizePt } : {} }) as unknown as JtdxPara['runs'][number];
  test('行のいちばん大きい字と、改行の印の大きいほうに、行間を足す', async () => {
    const host = await draw([{ runs: [run('小さい字', 9)], brPt: 9 }, { runs: [run('小さい字', 9)], brPt: 0 }, { runs: [run('大', 24), run('中')], brPt: 0 }]);
    const ps = [...host.querySelectorAll<HTMLElement>('.jtd-fp')], mm = ps.map(p => parseFloat(p.style.lineHeight) || 0);
    expect(mm[0]).toBeCloseTo(8.46 - 3 * 25.4 / 72, 1);
    expect(mm[1]).toBe(0);   // 標準の行の高さのまま
    expect(mm[2]).toBeCloseTo(8.46 + 12 * 25.4 / 72, 1);
    expect([...ps[2].querySelectorAll<HTMLElement>('span')].map(s => s.style.fontSize).filter(Boolean)).toEqual(['24pt', '12pt']);
  });
  test('行送りは 1/100 mm で切り捨てる', async () => {
    const host = await draw([{ runs: [run('行')], feed: { kind: 5, value: 0 } as JtdxPara['feed'] }], { pitches: undefined });   // (297 − 60) ÷ 40 = 5.925 → 5.92、その 2/3 = 3.946 → 3.94
    expect(host.querySelector<HTMLElement>('.jtd-fp')!.style.lineHeight).toBe('3.94mm');
  });
  test('用紙の替わり目で次の用紙へ送る', async () => {
    const host = await draw([{ runs: [run('一枚目')] }, { runs: [run('二枚目')], page: 1 }], { pageMark: -1 });
    expect(host.querySelectorAll('.jtd-page').length).toBe(2);
  });
});
