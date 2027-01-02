// 【追加 0.18231】つながった文字枠の流し方と、番号による文章と枠の対応
import { expect, test } from 'vitest';
import { flowTextBoxes } from '../../src/office-core/jtd/box-flow';
import { JtdX } from '../../src/office-core/jtd/jtdx';
import { bigTickShift } from '../../src/office-core/jtd/layout';

const para = (text: string) => ({ type: 'paragraph', runs: [{ text, style: {}, ruby: null, inline: true }] });
const box = (id: number, blocks: object[], next?: number) => ({ layout: id, blocks, pad: [200, 200, 100, 100], vertical: false, sizePt: 10.5, lineGap: null, halfChars: 8, textColor: null, border: null,
  frame: { id, w: 2200, h: 700 }, ...(next === undefined ? {} : { next }) });
const text = (b: any) => b.blocks.map((p: any) => p.runs.map((r: any) => r.text).join(''));

test('1 行の枠がつながる時は、段落と長い行を順に次の枠へ送り、残りは最後の枠に入れる', () => {
  const out = flowTextBoxes([box(1, [para('あいうえおか'), para(''), para('き')], 2), box(2, [], 3), box(3, [], 4), box(4, [])] as any, 10.5, 5);
  expect(out.map(text)).toEqual([['あいうえ'], ['おか'], [''], ['き']]);
  expect(out[0]!.chain).toEqual([2, 3, 4]);
  expect(text({ blocks: out[0]!.whole })).toEqual(['あいうえおか', '', 'き']);
});

test('つながりの無い枠はそのまま', () => {
  const a = [box(1, [para('あいうえおか')])] as any;
  expect(flowTextBoxes(a, 10.5, 5)).toBe(a);
});

const u16 = (v: number) => [v >> 8 & 255, v & 255];
const u32 = (v: number) => [v >>> 24 & 255, v >>> 16 & 255, v >>> 8 & 255, v & 255];
const rec = (t: number, p: number[]) => [...u16(t), ...u16(p.length), ...p];
const textV = (s: string) => [...Array.from('TextV.01', c => c.charCodeAt(0)), ...u32(s.length), ...[...s].flatMap(c => u16(c.charCodeAt(0)))];
function ssmg(subs: [number, number[]][]) {
  const bs = 256, blocks: number[][] = [], dir: number[] = [];
  for (const [id, data] of subs) {
    const ids = [blocks.length], b = data.slice(); while (b.length < bs) b.push(0); blocks.push(b);
    dir.push(...u32(id), ...u32(0), ...u32(data.length), ...u32(1), ...u32(1), ...ids.flatMap(u32));
  }
  return new Uint8Array([...Array.from('SsmgV.01', c => c.charCodeAt(0)), ...u32(subs.length), ...u32(bs), ...u32(blocks.length), ...blocks.flat(), ...dir]);
}
function frameRec(id: number) {
  const words = new Array(26).fill(0); words[1] = id; words[2] = 2; words[6] = 1; words[7] = 1;
  const p = words.flatMap(u16); p.splice(22, 16, ...u32(0), ...u32(id * 1000), ...u32(3000), ...u32(700));
  return rec(0x0102, p);
}
const link = (prev: number, next: number) => rec(0x0201, [...u32(prev), ...u32(next)]);

test('文章は番号が同じ枠に入れ、つながった先の枠も置く', () => {
  const tb = JtdX.textBoxes(ssmg([[9, textV('後の枠')], [5, textV('先の枠')]]),
    new Uint8Array([0, 0, 0, 0, 0, 0, 0, 0, ...link(0xffffffff, 7), ...link(5, 0xffffffff), ...link(0xffffffff, 0xffffffff)]),
    new Uint8Array([0, 1, 0, 4, 0, 2, 0, 1, ...frameRec(5), ...frameRec(7), ...frameRec(9)]));
  expect(tb.map(b => [b.layout, b.frame!.id, b.next, b.blocks.length])).toEqual([[9, 9, undefined, 1], [5, 5, 7, 1], [7, 7, undefined, 0]]);
});

test('大きい字 1 つだけの欄は、字の大きさ ÷ 4 の目盛りで右へ送る', () => {
  const p = (t: string, sizePt: number) => ({ type: 'paragraph', runs: [{ text: t, style: { sizePt }, ruby: null, inline: true }] }) as any;
  const unit = 10.5 / 4 * 96 / 72;
  expect(bigTickShift(p('題', 30), { left: 8, right: 12 }, 10.5, unit)).toBeCloseTo(8 * (30 - 10.5) / 4 * 96 / 72, 3);
  expect(bigTickShift(p('題', 12), { left: 8, right: 12 }, 10.5, unit)).toBe(0);
  expect(bigTickShift(p('題名', 30), { left: 8, right: 12 }, 10.5, unit)).toBe(0);
  expect(bigTickShift(p('28', 30), { left: 8, right: 12 }, 10.5, unit)).toBeGreaterThan(0);
  expect(bigTickShift(p('題', 30), { left: 8, right: 24 }, 10.5, unit)).toBe(0);
});
