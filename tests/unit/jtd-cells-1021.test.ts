// @vitest-environment happy-dom
// 【追加 0.1021】一太郎のセルの網掛け・文字揃え、罫線の色、均等割付。読み方は ezpzfile-jtd 0.5.12 の doc.rs (cell_shade・Cell::align・
// rule_kinds の色・0000 のレコードの fit)。見本 415 文書で網掛けのセルの数が ezpzfile-jtd と同じ (58) になるのを確かめた
import { describe, expect, test } from 'vitest';
import { JtdX } from '../../src/office-core/jtd/jtdx';
import { renderJtd } from '../../src/office-core/jtd/layout';

const u16 = (v: number) => [v >> 8 & 255, v & 255];
const u32 = (v: number) => [v >>> 24 & 255, v >>> 16 & 255, v >>> 8 & 255, v & 255];
const REC = 0x1c, TS = 0x1f;
const record = (cls: number, payload: number[]) => { const len = 3 + payload.length + 4; return [REC, cls, len, ...payload, len, 0, cls, TS]; };
const inline = (s: string) => [REC, 1, 7, 0, 0, 0, 0x1d, ...[...s].map(c => c.charCodeAt(0)), 0x1e, 3, TS];
const text = (s: string) => [...s].map(c => c.charCodeAt(0));
// 文字枠の中身 (TextV.01) として読ませる (本文と同じ buildBlocks を通る)
function blocksOf(units: number[]) {
  const data = [...Array.from('TextV.01', c => c.charCodeAt(0)), ...u32(units.length), ...units.flatMap(u16)];
  const bs = 256, blocks: number[][] = [];
  for (let o = 0; o < data.length; o += bs) { const b = data.slice(o, o + bs); while (b.length < bs) b.push(0); blocks.push(b); }
  const ids = blocks.map((_, k) => k);
  const dir = [...u32(0), ...u32(0), ...u32(data.length), ...u32(ids.length), ...u32(ids.length), ...ids.flatMap(u32)];
  const ssmg = new Uint8Array([...Array.from('SsmgV.01', c => c.charCodeAt(0)), ...u32(1), ...u32(bs), ...u32(blocks.length), ...blocks.flat(), ...dir]);
  return JtdX.textBoxes(ssmg, null, null)[0].blocks;
}

describe('一太郎のセルと均等割付', () => {
  test('0000 のレコード (0, 7, 幅) の後ろの書式の区切りに均等割付の幅を付ける (次の 1 つだけ)', () => {
    const bs = blocksOf([...record(0, [0, 7, 200, 0x20d]), ...inline('長さ'), ...text('：'), ...inline('勾配'), 0x0a]);
    const runs = bs[0].type === 'paragraph' ? bs[0].runs : [];
    expect(runs.map(r => [r.text, r.fit])).toEqual([['長さ', 200], ['：', undefined], ['勾配', undefined]]);
  });
  test('セルのレコードの 4 語目が文字揃え (0 左、1 中央、2 右、3 均等割付、ほかは無し)', () => {
    const bs = blocksOf([...record(0x30, [0, 0, 10, 1]), ...text('中'), 0x0a, ...record(0x30, [0, 10, 20, 3]), ...text('均'), 0x0a, ...record(0x30, [0, 20, 30, 0xff]), ...text('無'), 0x0a, 0x0e]);
    const t = bs.find(b => b.type === 'table');
    expect(t && t.type === 'table' && t.rows[0].cells.map(c => c.align)).toEqual(['center', 'distribute', null]);
  });
  test('描く: 網掛けとセルの揃え、均等割付の幅、罫線の色', async () => {
    const page = { paperMm: [210, 297], marginsMm: [30, 30, 30, 30], charsPerLine: 40, linesPerPage: 40, fontPt: 10.5, columns: 1, colGapMm: 0, vertical: false, pageStart: 1, headers: [] };
    const para = (s: string, extra: any = {}) => ({ type: 'paragraph', align: 'left', runs: [Object.assign({ text: s, style: {} }, extra)] });
    const lines = { verticals: [[0, true, true, 0, 0, '#ff0000', '#ff0000'], [20, true, true, 0, 0, null, null]], below: [[0, 20, 0, '#0000ff']], middle: [] };
    const blocks = Object.assign([
      para('長さ', { fit: 200 }),
      { type: 'table', width: 20, rows: [{ x0: 0, rules: [], width: 20, feed: null, ruled: true, lines, cells: [{ left: 0, right: 20, paragraphs: [para('見出し')], shade: '#ccffff', align: 'center' }] }] },
    ], { tabMm: null });
    const model: any = { formatted: { page, blocks, fonts: new Map() }, blocks: [], boxes: [], images: [], vectors: [], anchors: [], snapTexts: [], warnings: [], stats: {} };
    const host = document.createElement('div');
    document.body.appendChild(host);
    await renderJtd(model, host, null, null, '');
    const fit = host.querySelector<HTMLElement>('.jtd-fit')!;
    expect(fit.textContent).toBe('長さ');
    expect(fit.style.width).toBe('37.5mm');
    const td = host.querySelector<HTMLElement>('.jtd-ftbl td')!;
    // 【変更 0.18091】表の行の欄の塗りは、罫線から罫線までの四角にして、用紙の先頭の SVG に描く
    expect(td.style.backgroundColor).toBe('');
    expect([...host.querySelectorAll('.jtd-fills rect')].map(r => r.getAttribute('fill'))).toEqual(['#ccffff']);
    expect(td.querySelector<HTMLElement>('p')!.style.textAlign).toBe('center');
    const strokes = [...host.querySelectorAll('.jtd-rules path')].map(p => p.getAttribute('stroke'));
    expect(strokes).toEqual(['#ff0000', null, '#0000ff']);
    host.remove();
  });
});
