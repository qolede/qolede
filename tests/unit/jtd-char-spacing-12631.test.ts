// @vitest-environment happy-dom
// 【追加 0.12631】字ごとの字間: 文字の書式の id 18 (符号付き 16 ビット、1/100 mm)。有効の印 (id 20 の最上位ビット) があるときだけ。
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
/* 「あいう」の「い」だけに字間 v を付ける (flag は id 20 の先頭の 1 バイト、unit は id 20 のビット 8〜9 = 字間の単位。【変更 0.12681】) */
const spacing = (v: number, flag: number, unit = 2) => {
  const u = [...chars('あいう'), 0x0a];
  const table = [0, ...be32(1), 0xfe, 18, 2, ...be16(v), 20, 4, flag, 0, unit, 0, 0xff, 0, 0xfe, 18, 2, 0xff, 0xff, 0xff, 0, 0, ...be32(2)];
  const blocks = JtdX.parseBlocks(ssmg([...chars('TextV.01'), ...be32(u.length), ...u.flatMap(be16), ...table])) ?? [];
  const b = blocks[0];
  return b.type === 'paragraph' ? b.runs.map(r => [r.text, r.style.spacing]) : [];
};

describe('字ごとの字間', () => {
  test('正の字間', () => {
    expect(spacing(54, 0x80)).toEqual([['あ', undefined], ['い', 54], ['う', undefined]]);
  });
  test('負の字間', () => {
    expect(spacing(0x10000 - 24, 0x80)).toEqual([['あ', undefined], ['い', -24], ['う', undefined]]);
  });
  test('有効の印が無ければ読まない', () => {
    expect(spacing(54, 0)).toEqual([['あいう', undefined]]);
  });
});

describe('字ごとの字間の表示', () => {
  test('負の字間だけを反映する (正の字間は一太郎が使わない所があるので反映しない)', async () => {
    const page = { paperMm: [210, 297], marginsMm: [30, 30, 30, 30], charsPerLine: 40, linesPerPage: 40, fontPt: 10.5, columns: 1, colGapMm: 0, vertical: false, pageStart: 1, headers: [] };
    const blocks = Object.assign([{ type: 'paragraph', runs: [{ text: '詰', style: { spacing: -24 } }, { text: '広', style: { spacing: 54 } }] }], { tabMm: null });
    const model: any = { formatted: { page, blocks, fonts: new Map(), textBoxes: [], fixedFrames: [] }, blocks: [], boxes: [], images: [], vectors: [], anchors: [], snapTexts: [], warnings: [], stats: {} };
    const host = document.createElement('div');
    document.body.appendChild(host);
    await renderJtd(model, host, null, null, '');
    const cs = [...host.querySelectorAll<HTMLElement>('.jtd-cs')];
    expect(cs.map(e => [e.textContent, e.style.getPropertyValue('--jtd-cs')])).toEqual([['詰', '-0.24mm']]);
    host.remove();
  });
});
