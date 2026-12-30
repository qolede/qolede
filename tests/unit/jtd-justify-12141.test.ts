// @vitest-environment happy-dom
// 【追加 0.12141】一太郎文書の行の右端: 右の余白の標準、右端をそろえない文書の印、次の行へ続くセルの行を広げる条件
import { describe, expect, test } from 'vitest';
import { JtdX } from '../../src/office-core/jtd/jtdx';
import type { JtdxPara, JtdxTable } from '../../src/office-core/jtd/jtdx';
import { renderJtd } from '../../src/office-core/jtd/layout';

const be16 = (v: number) => [v >> 8 & 255, v & 255], be32 = (v: number) => [...be16(v >>> 16), ...be16(v & 65535)];
const rec = (t: number, d: number[]) => [...be16(t), ...be16(d.length), ...d];
const view = (...rs: number[][]) => { const b = rs.flat(); return JtdX.pageSetup(new Uint8Array([0, 1, 0, 2, 0x10, 0, ...be32(b.length + 10), ...b])); };
const b100 = (...d: number[]) => view(rec(0x100b, d))?.justify;

describe('用紙の設定', () => {
  test('右の余白が省かれた文書は 25 mm、上は 32 mm、ほかの余白は 30 mm', () => {
    expect(view(rec(0x100b, [2, 0, 1]))?.marginsMm).toEqual([32, 30, 30, 25]);
    expect(view(rec(0x1002, [0, 0xb8, ...be16(2000), ...be16(2000), ...be16(2000), ...be16(3000)]))?.marginsMm).toEqual([20, 20, 20, 25]);
  });
  test('100b の次の印が 40・値 0 なら右端をそろえない。初めの印の 40 の値が 1 なら本文だけ', () => {
    expect(b100(0x82, 1, 0x36, 0, 0x8c, 0x40, 0, 4, 0, 0, 0, 8)).toBe(0);
    expect(b100(0x82, 1, 0x36, 0, 0x8c, 0, 4, 0, 0, 0, 8)).toBeUndefined();
    expect(b100(0xc2, 0, 0xa2, 1, 0, 0x58, 0, 4, 0, 0, 0, 8)).toBe(1);
  });
  test('1006 の印 1 の 20・40・80 は 1 バイトずつ足してから字間を読む', () => {
    const pitch = (m1: number, extra: number) => view(rec(0x1006, [m1, ...be32(388), 0, 0, 0, 0, 0, 1, 0xff, 0xfd, ...Array(extra).fill(0), 3, 0, 2, ...be16(31), 0, 0]))?.charPitch;
    expect([pitch(0x1f, 0), pitch(0x3f, 1), pitch(0x9f, 1), pitch(0xff, 3)]).toEqual(Array(4).fill(31 / 1024));
  });
});

describe('次の行へ続くセルの行', () => {
  const para = (text: string, wrap = false, style = {}): JtdxPara => ({ type: 'paragraph', align: 'left', runs: [{ text, style }], ...(wrap ? { wrap } : {}) } as unknown as JtdxPara);
  const draw = async (a: JtdxPara, b: JtdxPara, justify?: number, up = true) => {
    const row = (p: JtdxPara, up = false) => ({ cells: [{ left: 0, right: 42, paragraphs: [p], up }] });
    const table = { type: 'table', width: 80, rows: [row(a), row(b, up)] } as unknown as JtdxTable;
    const page = { paperMm: [210, 297], marginsMm: [25, 25, 25, 25], charsPerLine: 40, linesPerPage: 40, fontPt: 11, columns: 1, colGapMm: 0, vertical: false, ...(justify !== undefined ? { justify } : {}) };
    const model: any = { formatted: { page, blocks: Object.assign([table], { tabMm: null }), fonts: new Map() }, blocks: [], boxes: [], images: [], vectors: [], anchors: [], warnings: [], stats: {} };
    const host = document.createElement('div');
    document.body.appendChild(host);
    await renderJtd(model, host, null, null, '');
    const el = [...host.querySelectorAll<HTMLElement>('td *')].find(e => e.style.textAlignLast === 'justify');
    host.remove();
    return !!el;
  };
  const full = 'あ'.repeat(10), next = para('続きの字');   // セルの幅は半角 21 字
  test('余りが半角 1 字で、次の行に字があるときだけ広げる', async () => {
    expect(await draw(para(full, true), next)).toBe(true);
    expect(await draw(para(full), next)).toBe(false);
    expect(await draw(para(full + 'a', true), next)).toBe(false);
    expect(await draw(para('あ'.repeat(9) + 'a', true), next)).toBe(false);
    expect(await draw(para(full, true), para('　'))).toBe(false);
    expect(await draw(para(full, true), next, undefined, false)).toBe(false);   // 間に横線がある (別のセル)
  });
  test('空白で終わる行、大きさの違う字の行、右端をそろえない文書では広げない', async () => {
    expect(await draw(para('あ'.repeat(9) + '　', true), next)).toBe(false);
    expect(await draw(para(full, true, { sizePt: 9 }), next)).toBe(false);
    expect(await draw(para(full, true), next, 0)).toBe(false);
    expect(await draw(para(full, true), next, 1)).toBe(false);
  });
});

describe('1 行に入る字数', () => {
  const line = async (right: number, text: string) => {
    const page = { paperMm: [210, 297], marginsMm: [25, 25, 25, right], charsPerLine: 40, linesPerPage: 40, fontPt: 11, columns: 1, colGapMm: 0, vertical: false, charPitch: 31 / 1024 };
    const model: any = { formatted: { page, blocks: Object.assign([{ type: 'paragraph', runs: [{ text }] }], { tabMm: null }), fonts: new Map() }, blocks: [], boxes: [], images: [], vectors: [], anchors: [], warnings: [], stats: {} };
    const host = document.createElement('div');
    document.body.appendChild(host);
    await renderJtd(model, host, null, null, '');
    const v = parseFloat(host.querySelector<HTMLElement>('.jtd-fp')?.style.marginInlineEnd || '0');
    host.remove();
    return v;
  };
  test('字数 × 字送り (159.9 mm) と幅の差が 1 字より小さければ、その分だけ行を延ばすか縮める', async () => {
    expect(Math.abs(await line(26, '本文') + 3)).toBeLessThan(1.5);   // 幅 159 mm: 延ばす
    expect(Math.abs(await line(23, '本文') - 8)).toBeLessThan(1.5);   // 幅 162 mm: 縮める
    expect(await line(40, '本文')).toBeCloseTo(0, 5);   // 1 字より大きく違うときは、用紙と余白の幅のまま
  });
});
