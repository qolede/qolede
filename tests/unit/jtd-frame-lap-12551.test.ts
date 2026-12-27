// @vitest-environment happy-dom
// 【追加 0.12551】字がよけない枠 (/Frame の語 21 = 4)。【追加 0.12541】罫線の箱 (セルが 1 つの行) の字を、セルの左のぶん右へ寄せる
import { describe, expect, test } from 'vitest';
import { readJtd } from '../../src/office-core/jtd-read';
import { renderJtd } from '../../src/office-core/jtd-layout';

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

describe('字がよけない枠', () => {
  test('回り込みの印があっても、語 21 = 4 の枠は回り込みの一覧に入れない', () => {
    const fr = frameBytes(frame(1, 2, { 21: 4, 25: 0xb80 }), frame(2, 2, { 21: 1, 25: 0xb80 }), frame(3, 1, { 21: 4, 25: 0x300 }), frame(4, 1, { 21: 3, 25: 0x300 }));
    const f = (readJtd as any)(docText([0x3042, 0x0a]), false, null, [], { info: null, frame: fr, box: null, figs: [], bg: null, note: null }, [], null, null, null, null).formatted;
    expect(f.wrapFrames).toEqual([2, 4]);
  });
});

const page = { paperMm: [210, 297], marginsMm: [30, 30, 30, 30], charsPerLine: 40, linesPerPage: 40, fontPt: 10.5, columns: 1, colGapMm: 0, vertical: false, pageStart: 1, headers: [] };
async function renderRuled(left: number) {
  const rule = { cells: [{ left, right: 160, paragraphs: [] }], x0: 0, rules: [], width: 160, feed: null, ruled: true, lines: { verticals: [], below: [], middle: [] } };
  const blocks = Object.assign([{ type: 'paragraph', boxed: true, rule, runs: [{ text: '箱の中', style: {} }] }], { tabMm: null });
  const model: any = { formatted: { page, blocks, fonts: new Map(), textBoxes: [], fixedFrames: [] }, blocks: [], boxes: [], images: [], vectors: [], anchors: [], snapTexts: [], warnings: [], stats: {} };
  const host = document.createElement('div');
  document.body.appendChild(host);
  await renderJtd(model, host, null, null, '');
  host.remove();
  return host.querySelector<HTMLElement>('.jtd-ruled');
}
describe('罫線の箱の中の字の左', () => {
  test('セルの左が 0 でなければ、そのぶん字を右へ寄せる', async () => {
    const p = await renderRuled(2);
    expect(p).not.toBeNull();
    expect(parseFloat(p?.style.paddingInlineStart || '0')).toBeGreaterThan(0);
  });
  test('セルの左が 0 なら寄せない', async () => {
    expect((await renderRuled(0))?.style.paddingInlineStart || '').toBe('');
  });
});
