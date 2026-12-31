// @vitest-environment happy-dom
// 【追加 0.14351】本文より広い表は、本文の幅にちょうど収める。入力はこの中で組み立てる
import { describe, expect, test } from 'vitest';
import { renderJtd } from '../../src/office-core/jtd/layout';
import { JtdX } from '../../src/office-core/jtd/jtdx';

const page = { paperMm: [210, 297], marginsMm: [30, 30, 30, 30], charsPerLine: 40, linesPerPage: 40, fontPt: 10.5, columns: 1, colGapMm: 0, vertical: false, pageStart: 1, headers: [] };
const widthOf = async (right: number) => {
  const p = { type: 'paragraph', runs: [{ text: '表', style: {}, ruby: null, inline: true }] };
  const table = { type: 'table', width: right, rows: [{ cells: [{ left: 0, right, paragraphs: [p] }] }] };
  const model: any = { formatted: { page, blocks: [table], fonts: new Map() }, blocks: [], boxes: [], images: [], vectors: [], anchors: [], snapTexts: [], warnings: [], stats: {} };
  const host = document.createElement('div');
  document.body.appendChild(host);
  await renderJtd(model, host, null, null, '');
  host.remove();
  return parseFloat((host.querySelector('.jtd-ftbl') as HTMLElement).style.width);
};
const body = 568;   // 本文の幅 150 mm (px、用紙の寸法を px に丸めた値)

describe('本文より広い表', () => {
  test('格子 1 つを本文の幅 ÷ 幅の欄にする (本文の幅 + 2 字までの表も縮める)', async () => {
    for (const right of [164, 200]) expect(await widthOf(right)).toBeCloseTo(body, 0);
  });
  test('本文に収まる表は字の 1/4 の格子のまま', async () => {
    expect(await widthOf(120)).toBeCloseTo(body * 120 / 160, 0);
  });
});

const u16 = (v: number) => [v >> 8 & 255, v & 255];
const u32 = (v: number) => [v >>> 24 & 255, v >>> 16 & 255, v >>> 8 & 255, v & 255];
const chars = (s: string) => [...s].map(c => c.charCodeAt(0));
function ssmg(data: number[]) {
  const bs = 256, blocks: number[][] = [];
  for (let o = 0; o < data.length; o += bs) { const b = data.slice(o, o + bs); while (b.length < bs) b.push(0); blocks.push(b); }
  const dir = [...u32(0), ...u32(0), ...u32(data.length), ...u32(blocks.length), ...u32(blocks.length), ...blocks.map((_, i) => i).flatMap(u32)];
  return new Uint8Array([...chars('SsmgV.01'), ...u32(1), ...u32(bs), ...u32(blocks.length), ...blocks.flat(), ...dir]);
}
const rec = (cls: number, p: number[]) => [0x1c, cls, p.length + 7, ...p, p.length + 7, 0, cls, 0x1f];
const tableOf = (values: number[]) => {
  const units = [...rec(0x10, [0, 0x90, values.length, ...values]), ...rec(0x30, [0, 0, 3, 0]), 0x3042, 0x0a, ...rec(0x30, [0, 4, 7, 0]), 0x3044, 0x0a, 0x0e];
  return JtdX.parseBlocks(ssmg([...chars('TextV.01'), ...u32(units.length), ...units.flatMap(u16)]))!.find(b => b.type === 'table') as any;
};

describe('一太郎 7 の行の書式 0x90', () => {
  test('目盛りごとの 4 ビットを縦線・中央の横線・下の横線にする', () => {
    const t = tableOf([0x27, 0x24, 0x24, 0x20, 0x23, 0x28, 0x28, 0x21]);
    expect(t.width).toBe(8);
    const l = t.rows[0].lines;
    expect(l.verticals.map((v: any[]) => v.slice(0, 3))).toEqual([[0, true, true], [4, true, true], [7, true, false]]);
    expect(l.middle.map((v: any[]) => v.slice(0, 2))).toEqual([[0, 3]]);
    expect(l.below.map((v: any[]) => v.slice(0, 2))).toEqual([[5, 7]]);
  });
});

describe('上付き (id 20 のビット 10〜11 が 3)', () => {
  // 字に倍率 50×50 と、旗のビット 10〜11 を付ける
  const shiftOf = (bits: number) => {
    const style = [0xfe, 20, 4, ...u32((0x80000000 | (bits << 10)) >>> 0), 4, 1, 50, 5, 1, 50, 0xff, 0x00];
    const units = [0x32, 0x0a];
    const blocks = JtdX.parseBlocks(ssmg([...chars('TextV.01'), ...u32(units.length), ...units.flatMap(u16), ...style]))! as any[];
    return blocks[0].runs[0].style.shiftPct;
  };
  test('3 は上げ、1 は基準線のまま', () => {
    expect([shiftOf(3), shiftOf(1)]).toEqual([-45, undefined]);
  });
});

describe('行のタブ位置 (0x2A)', () => {
  const sizes = async (tabs: number[] | undefined, text = 'a\tb\tc', indent?: object) => {
    const blocks: any = [{ type: 'paragraph', tabs, indent, runs: [{ text, style: {}, ruby: null, inline: true }] }];
    blocks.tabMm = 40;
    const model: any = { formatted: { page, blocks, fonts: new Map() }, blocks: [], boxes: [], images: [], vectors: [], anchors: [], snapTexts: [], warnings: [], stats: {} };
    const host = document.createElement('div');
    document.body.appendChild(host);
    await renderJtd(model, host, null, null, '');
    host.remove();
    return [...host.querySelectorAll<HTMLElement>('.jtd-tab')].map(t => parseFloat(t.style.inlineSize));
  };
  const half = 150 / 40 * 0.99 / 2;   // 半角の 1 桁 (mm)
  test('指定の位置へ順に送り、使い切ったら 4 字ごと', async () => {
    const [a, b] = await sizes([3000]);
    expect(half + a).toBeCloseTo(30, 0);
    expect(30 + half + b).toBeCloseTo(half * 24, 0);
  });
  test('【0.14391】指定のある行は、字下げを mm のまま、中黒を 1 桁に数えてタブの幅を決める', async () => {
    const [a] = await sizes([1587], '\u00B7\tb', { mm: true, firstLeft: 953 });
    expect(9.53 + half + a).toBeCloseTo(15.87, 1);
  });
  test('指定の無い行は文書の指定でなく 4 字ごと', async () => {
    const [a] = await sizes(undefined);
    expect(half + a).toBeCloseTo(half * 8, 0);
  });
});

describe('行の字が標準より小さい、割合の改行幅の表の行', () => {
  const heightOf = async (grid: [number, number] | undefined, pageMark: number | undefined) => {
    const p = { type: 'paragraph', grid, runs: [{ text: '表', style: { sizePt: 10 }, ruby: null, inline: true }] };
    const row = { cells: [{ left: 0, right: 40, paragraphs: [p] }], x0: 0, rules: [], ruled: false, lines: null, feed: { kind: 6, value: 0 } };
    const blocks: any = [{ type: 'table', width: 40, rows: [row] }];
    blocks.pageMark = pageMark;
    const model: any = { formatted: { page, blocks, fonts: new Map() }, blocks: [], boxes: [], images: [], vectors: [], anchors: [], snapTexts: [], warnings: [], stats: {} };
    const host = document.createElement('div');
    document.body.appendChild(host);
    await renderJtd(model, host, null, null, '');
    host.remove();
    return parseFloat((host.querySelector('.jtd-ftbl tr') as HTMLElement).style.height);
  };
  test('/PageMark のある文書は、標準との大きさの差を引く', async () => {
    const std = await heightOf(undefined, -1);
    expect(await heightOf([10, 0], -1)).toBeCloseTo(std - 0.5 * 25.4 / 72, 1);
    expect(await heightOf([10, 0], undefined)).toBe(std);
  });
});

describe('行末の句読点の追い込み', () => {
  // 本文の幅 150 mm・10.5 pt は、全角で 40 字と少し
  const squeezed = async (text: string) => {
    const run = (t: string) => ({ text: t, style: {}, ruby: null, inline: true });
    const blocks: any = [{ type: 'paragraph', runs: [run(text), { ...run(''), lineBreak: true }, run('次の行')] }];
    blocks.lineMark = true;
    const model: any = { formatted: { page: { ...page, fontPt: 10.5 }, blocks, fonts: new Map() }, blocks: [], boxes: [], images: [], vectors: [], anchors: [], snapTexts: [], warnings: [], stats: {} };
    const host = document.createElement('div');
    document.body.appendChild(host);
    await renderJtd(model, host, null, null, '');
    host.remove();
    return [...host.querySelectorAll('.jtd-sq')].map(e => e.textContent);
  };
  const fit = Math.floor(150 / (10.5 * 25.4 / 72));   // 1 行に入る全角の字数
  test('行末の「。」が右端を超える行は、中の「、」と合わせて詰める', async () => {
    expect(await squeezed('あ'.repeat(10) + '、' + 'い'.repeat(fit - 11) + '。')).toEqual(['、', '。']);
  });
  test('超えない行は変えない', async () => {
    expect(await squeezed('あ'.repeat(10) + '、' + 'い'.repeat(fit - 13) + '。')).toEqual([]);
  });
});
