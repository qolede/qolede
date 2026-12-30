// @vitest-environment happy-dom
// 【追加 0.13211】末尾の白い用紙、表の欄の末尾の半角の空白、見開きの余白。入力はこの中で組み立てる
import { describe, expect, test } from 'vitest';
import { JtdX } from '../../src/office-core/jtd/jtdx';
import { renderJtd } from '../../src/office-core/jtd/layout';

const u16 = (v: number) => [v >> 8 & 255, v & 255];
const u32 = (v: number) => [v >>> 24 & 255, v >>> 16 & 255, v >>> 8 & 255, v & 255];
const chars = (s: string) => [...s].map(c => c.charCodeAt(0));
function ssmg(data: number[]) {
  const bs = 256, blocks: number[][] = [];
  for (let o = 0; o < data.length; o += bs) { const b = data.slice(o, o + bs); while (b.length < bs) b.push(0); blocks.push(b); }
  const dir = [...u32(0), ...u32(0), ...u32(data.length), ...u32(blocks.length), ...u32(blocks.length), ...blocks.map((_, i) => i).flatMap(u32)];
  return new Uint8Array([...chars('SsmgV.01'), ...u32(1), ...u32(bs), ...u32(blocks.length), ...blocks.flat(), ...dir]);
}
const doc = (units: number[], style: number[] = []) => ssmg([...chars('TextV.01'), ...u32(units.length), ...units.flatMap(u16), ...style]);
// レコード (001C 種類 長さ 中身 長さ 0 種類 001F)
const rec = (cls: number, p: number[]) => [0x1c, cls, p.length + 7, ...p, p.length + 7, 0, cls, 0x1f];
const page = { paperMm: [210, 297], marginsMm: [30, 30, 30, 30], charsPerLine: 40, linesPerPage: 40, fontPt: 10.5, columns: 1, colGapMm: 0, vertical: false, pageStart: 1, headers: [] };
const view = (...r: number[][]) => { const b = r.flat(); return new Uint8Array([0, 1, 0, 2, 0x10, 0, ...u32(b.length), ...b]); };
const vrec = (tag: number, ...p: number[]) => [...u16(tag), ...u16(p.length), ...p];
const draw = async (blocks: any, pg: any = page) => {
  const model: any = { formatted: { page: pg, blocks, fonts: new Map() }, blocks: [], boxes: [], images: [], vectors: [], anchors: [], snapTexts: [], warnings: [], stats: {} };
  const host = document.createElement('div');
  document.body.appendChild(host);
  await renderJtd(model, host, null, null, '');
  host.remove();
  return host;
};

describe('末尾の白い用紙', () => {
  const line = (c: string) => [...chars(c + '字'), 0x0a];
  const change = rec(0x20, [0, 0x10, 5]);
  const lineMark = new Uint8Array([...u16(0x0909), ...u32(1), ...u32(4), ...u32(0), ...u32(1), ...[3, 3, 3, -20].flatMap(v => [...u16(v & 65535), ...u16(2)])]);
  const pageMark = new Uint8Array([...Array(12).fill(0), ...u32(0), ...u16(1), ...u16(0), ...u32(0), ...u32(1)]);
  const body = [...'甲乙丙'].flatMap(line);
  const run = async (end: number[]) => {
    const blocks: any = JtdX.parseBlocks(doc([...body, ...change, ...line('丁'), 0x0c, 0x20, 0x0a, ...end]), lineMark, pageMark)!;
    return [blocks.tailKeep === true, (await draw(blocks)).querySelectorAll('section.jtd-page').length];
  };
  test('切り替えの後ろに段落の記録があるときは 1 枚残す', async () => {
    expect(await run([])).toEqual([false, 2]);
    expect(await run(rec(0x10, [0]))).toEqual([true, 3]);
  });
});

describe('表の欄の末尾の半角の空白', () => {
  const cells = async (align: string) => {
    const units = [...rec(0x10, [0, 0x8f, 11, 40, 0, 0, 0x1b, 10, 0, 1, 0x1b, 10, 0, 1]), ...rec(0x30, [0, 0, 12, 0]), 0x3042, 0x20, 0x0a, ...rec(0x30, [0, 14, 25, 0]), 0x3044, 0x0a, 0x0e];
    const blocks: any[] = JtdX.parseBlocks(doc(units))!;
    for (const c of blocks.find(b => b.type === 'table').rows[0].cells) c.align = align;
    return (await draw(blocks)).querySelector('td:not(.gap)')!.textContent;
  };
  test('右寄せと中央寄せは残し、左寄せは今までどおり落とす', async () => {
    expect([await cells('right'), await cells('center'), await cells('left')]).toEqual(['あ ', 'あ ', 'あ']);
  });
});

describe('見開きの余白', () => {
  const margins = { ...page, marginsMm: [30, 30, 20, 40] };
  test('1002 の 3 つ目の組のビット 2 の値 1 を読む', () => {
    expect(JtdX.pageSetup(view(vrec(0x1002, 0, 0, 0x04, 1)))!.mirror).toBe(true);
    expect(JtdX.pageSetup(view(vrec(0x1002, 0, 0, 0x04, 0)))!.mirror).toBeUndefined();
  });
  test('偶数ページで左右を入れ替える', async () => {
    const pads = async (mirror: boolean) => {
      const blocks: any = JtdX.parseBlocks(doc([0x7532, 0x0a, 0x0c, 0x4e59, 0x0a]))!;
      return [...(await draw(blocks, { ...margins, mirror })).querySelectorAll<HTMLElement>('section.jtd-page')].map(p => [p.style.paddingLeft, p.style.paddingRight]);
    };
    const plain = await pads(false), sw = await pads(true);
    expect(plain.length).toBe(2);
    expect(sw[0]).toEqual(plain[0]);
    expect(sw[1]).toEqual([plain[1][1], plain[1][0]]);
  });
});
