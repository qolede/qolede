// @vitest-environment happy-dom
// 【追加 0.12681】字間 (id 18) と上下の位置 (id 19) の単位。id 20 のビット 8〜9 が字間の単位 (1 = 字の大きさの 1/1024、2 = 1/100 mm)、
// ビット 12〜13 が上下の位置の単位 (1 = 字の大きさの %、2 = 1/100 mm。正の値が下)。0 は指定なし
import { describe, expect, test } from 'vitest';
import { JtdX } from '../../src/office-core/jtd/jtdx';
import { renderJtd } from '../../src/office-core/jtd/layout';

const be16 = (v: number) => [v >> 8 & 255, v & 255];
const be32 = (v: number) => [v >>> 24 & 255, v >>> 16 & 255, v >>> 8 & 255, v & 255];
const chars = (s: string) => [...s].map(c => c.charCodeAt(0));
function ssmg(data: number[]) {
  const bs = 256, blocks: number[][] = [];
  for (let o = 0; o < data.length; o += bs) { const b = data.slice(o, o + bs); while (b.length < bs) b.push(0); blocks.push(b); }
  return new Uint8Array([...chars('SsmgV.01'), ...be32(1), ...be32(bs), ...be32(blocks.length), ...blocks.flat(), ...be32(0), ...be32(0), ...be32(data.length), ...be32(blocks.length), ...be32(blocks.length), ...blocks.flatMap((_, i) => be32(i))]);
}
/* 「あいう」の「い」だけに id (18 か 19) の値 v を付け、id 20 の旗を flags にする */
const style = (id: number, v: number, flags: number) => {
  const u = [...chars('あいう'), 0x0a];
  const table = [0, ...be32(1), 0xfe, id, 2, ...be16(v), 20, 4, ...be32(flags), 0xff, 0, 0xfe, id, 2, 0xff, 0xff, 0xff, 0, 0, ...be32(2)];
  const blocks = JtdX.parseBlocks(ssmg([...chars('TextV.01'), ...be32(u.length), ...u.flatMap(be16), ...table])) ?? [];
  const b = blocks[0];
  return b.type === 'paragraph' ? b.runs.find(r => r.text === 'い')?.style : undefined;
};

describe('字間と上下の位置の単位', () => {
  test('字間: 単位 2 は 1/100 mm', () => {
    expect(style(18, 0x10000 - 24, 0x80000200)).toMatchObject({ spacing: -24 });
  });
  test('字間: 単位 1 は字の大きさの 1/1024 (半字詰めは -512)', () => {
    const s = style(18, 0x10000 - 512, 0x80000100);
    expect(s?.spacing).toBeUndefined();
    expect(s?.spacingRel).toBe(-512);
  });
  test('字間: 単位 0 は読まない', () => {
    expect(style(18, 54, 0x80000000)?.spacing).toBeUndefined();
  });
  test('上下の位置: 単位 1 は %、単位 2 は 1/100 mm', () => {
    expect(style(19, 60, 0x80001000)?.shiftPct).toBe(60);
    expect(style(19, 0x10000 - 30, 0x80002000)?.shiftMm).toBe(-30);
  });
});

describe('表示', () => {
  test('1/1024 の字間を字の大きさで mm にし、上下の位置をずらす (正が下)', async () => {
    const page = { paperMm: [210, 297], marginsMm: [30, 30, 30, 30], charsPerLine: 40, linesPerPage: 40, fontPt: 10.5, columns: 1, colGapMm: 0, vertical: false, pageStart: 1, headers: [] };
    const blocks = Object.assign([{ type: 'paragraph', runs: [{ text: '詰', style: { sizePt: 72, spacingRel: -512 } }, { text: '下', style: { sizePt: 72, shiftPct: 50 } }, { text: '上', style: { shiftMm: -100 } }] }], { tabMm: null });
    const model: any = { formatted: { page, blocks, fonts: new Map(), textBoxes: [], fixedFrames: [] }, blocks: [], boxes: [], images: [], vectors: [], anchors: [], snapTexts: [], warnings: [], stats: {} };
    const host = document.createElement('div');
    document.body.appendChild(host);
    await renderJtd(model, host, null, null, '');
    const cs = [...host.querySelectorAll<HTMLElement>('.jtd-cs')];
    expect(cs.map(e => [e.textContent, e.style.getPropertyValue('--jtd-cs')])).toEqual([['詰', '-12.7mm']]);
    const sh = [...host.querySelectorAll<HTMLElement>('span')].filter(e => e.style.position === 'relative').map(e => [e.textContent, e.style.insetBlockStart]);
    expect(sh).toEqual([['下', '12.7mm'], ['上', '-1mm']]);
    host.remove();
  });
});
