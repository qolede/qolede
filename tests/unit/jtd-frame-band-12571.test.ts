// @vitest-environment happy-dom
// 【追加 0.12571】語 25 に 4 のある回り込みの枠 (/Frame)。0.12561 までは文字がよけないと読んでいた
import { describe, expect, test } from 'vitest';
import { readJtd } from '../../src/office-core/jtd/read';
import { renderJtd } from '../../src/office-core/jtd/layout';

const u16 = (v: number) => [v >> 8 & 255, v & 255];
const u32 = (v: number) => [v >>> 24 & 255, v >>> 16 & 255, v >>> 8 & 255, v & 255];
const chars = (s: string) => [...s].map(c => c.charCodeAt(0));
const zero = (n: number) => Array<number>(n).fill(0);
const rec = (t: number, p: number[]) => [...u16(t), ...u16(p.length), ...p];
function ssmg(subs: [number, number[]][]) {
  const bs = 256, blocks: number[][] = [], dir: number[] = [];
  for (const [id, data] of subs) {
    const ids: number[] = [];
    for (let o = 0; o < data.length; o += bs) { ids.push(blocks.length); const b = data.slice(o, o + bs); while (b.length < bs) b.push(0); blocks.push(b); }
    dir.push(...u32(id), ...u32(0), ...u32(data.length), ...u32(ids.length), ...u32(ids.length), ...ids.flatMap(u32));
  }
  return new Uint8Array([...chars('SsmgV.01'), ...u32(subs.length), ...u32(bs), ...u32(blocks.length), ...blocks.flat(), ...dir]);
}
const textV = (units: number[]) => [...chars('TextV.01'), ...u32(units.length), ...units.flatMap(u16)];
const docText = (units: number[]) => ssmg([[0, textV(units)]]);

// /Frame の枠 1 つ。w: 語の番号 → 値
const frame = (id: number, kind: number, w: Record<number, number>, x = 0, y = 0, wd = 5000, h = 3000) => {
  const words = zero(26);
  words[1] = id; words[2] = kind; words[6] = 1; words[7] = 1;
  for (const k in w) words[k] = w[k];
  const p = words.flatMap(u16);
  p.splice(22, 16, ...u32(x), ...u32(y), ...u32(wd), ...u32(h));
  return rec(0x0102, p);
};
const frameBytes = (...rs: number[][]) => new Uint8Array([0, 1, 0, 4, 0, 2, 0, rs.length, ...rs.flat()]);

describe('語 25 に 4 のある回り込みの枠', () => {
  test('回り込みの一覧に入り、別の一覧 (bandFrames) にも入る。語 21 = 4 ならどちらにも入れない', () => {
    const fr = frameBytes(frame(1, 1, { 21: 1, 25: 0x304 }), frame(2, 1, { 21: 1, 25: 0x300 }), frame(3, 1, { 21: 4, 25: 0x304 }), frame(4, 1, { 21: 1, 25: 0x104 }), frame(5, 4, { 21: 1, 25: 0x4004 }));
    const f = (readJtd as any)(docText([0x3042, 0x0a]), false, null, [], { info: null, frame: fr, box: null, figs: [], bg: null, note: null }, [], null, null, null, null).formatted;
    expect(f.wrapFrames).toEqual([1, 2, 4]);
    expect(f.bandFrames).toEqual([1, 4]);
  });
});

const page = { paperMm: [210, 297], marginsMm: [30, 30, 30, 30], charsPerLine: 40, linesPerPage: 40, fontPt: 10.5, columns: 1, colGapMm: 0, vertical: false, pageStart: 1, headers: [] };
const box = (id: number, w: number) => ({ layout: id, blocks: [{ type: 'paragraph', runs: [{ text: '枠', style: {} }] }], pad: [0, 0, 0, 0], vertical: false, sizePt: null, lineGap: null, halfChars: null, textColor: null, border: null,
  frame: { id, kind: 2, item: 0, x: 0, y: 4000, w, h: 2000, fixed: false, onText: false, wrap: 0x380 } });
async function render(extra: Record<string, unknown>, textBoxes: any[]) {
  const anchors = textBoxes.map((b, k) => ({ kind: 'imageAnchor', frameRef: b.frame.id, byteStart: k * 2 }));
  const blocks = Object.assign([{ type: 'paragraph', runs: [{ text: '前', style: {} }, ...anchors.map((_, k) => ({ text: '', style: {}, anchor: k })), { text: '本文', style: {} }] }], { tabMm: null });
  const model: any = { formatted: { page, blocks, fonts: new Map(), textBoxes, fixedFrames: [], ...extra }, blocks: [], boxes: [], images: [], vectors: [], anchors, snapTexts: [], warnings: [], stats: {} };
  const host = document.createElement('div');
  document.body.appendChild(host);
  await renderJtd(model, host, null, null, '');
  host.remove();
  return host;
}
describe('語 25 に 4 のある枠の回り込み', () => {
  test('横が広く空いていなければ浮きを入れない。本文の幅の 96% 以上なら入れる', async () => {
    expect((await render({ wrapFrames: [3] }, [box(3, 14000)])).querySelectorAll('.jtd-wrap').length).toBe(1);
    expect((await render({ wrapFrames: [3], bandFrames: [3] }, [box(3, 14000)])).querySelectorAll('.jtd-wrap').length).toBe(0);
    expect((await render({ wrapFrames: [3], bandFrames: [3] }, [box(3, 14500)])).querySelectorAll('.jtd-wrap').length).toBe(1);
  });
});
