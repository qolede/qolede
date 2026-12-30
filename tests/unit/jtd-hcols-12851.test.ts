// @vitest-environment happy-dom
// 【追加 0.12851】一太郎の横書きで、本文の段組の始まりと終わりの記録 (001C 0020) で区切った区間を段組にする
import { describe, expect, test } from 'vitest';
import { JtdX } from '../../src/office-core/jtd/jtdx';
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
const lineMark = (lines: number[][]) => {
  const d = lines.map((l, i) => l.length + (i === lines.length - 1 ? 1 : 0)), done = lines.length - 1;
  return new Uint8Array([...u16(0x0909), ...u32(1), ...u32(done + 3), ...u32(0), ...u32(done), ...d.flatMap(v => [...u16(v), ...u16(2)])]);
};
// ページ割り: [用紙, 種類 (1 = 用紙の初め、3 = 同じ用紙の次の段), 最初の行, 最後の行]
const pageMark = (...r: number[][]) => new Uint8Array([...Array(12).fill(0), ...r.flatMap(([i, k, a, z]) => [...u32(i), ...u16(k), ...u16(0), ...u32(a), ...u32(z)])]);
const rec = (kind: number, value: number) => [0x1c, 0x20, 12, 0, kind, value, 0, 0, 12, 0, 0x20, 0x1f, 0x0a];
const line = (s: string) => [...chars(s), 0x0a];
// 「前」 / 2 段の始まり / 左の段「あい」 / 右の段「うえ」 / 段組の終わり / 「お」
const lines = [line('前'), rec(0, 1), line('あい'), line('うえ'), rec(1, 0), line('お')];
const parse = (marks: Uint8Array) => JtdX.parseBlocks(docText(lines.flat()), lineMark(lines), marks)!;
const draw = async (bl: ReturnType<typeof parse>) => {
  const page = { paperMm: [210, 297], marginsMm: [20, 20, 20, 20], charsPerLine: 40, linesPerPage: 40, fontPt: 10.5, columns: 1, colGapMm: 0, colGapRawMm: 10, vertical: false };
  const model: any = { formatted: { page, blocks: bl, fonts: new Map() }, blocks: [], boxes: [], images: [], vectors: [], anchors: [], warnings: [], stats: {} };
  const host = document.createElement('div');
  document.body.appendChild(host);
  await renderJtd(model, host, null, null, '');
  host.remove();
  return host;
};
const clean = (e: Element) => (e.textContent || '').replaceAll('\u200b', '');

describe('一太郎の横書きの段組の区間', () => {
  const twoCols = pageMark([0, 1, 0, 2], [0, 3, 3, 5]);
  test('始まりと終わりの間だけ左右 2 段にし、後ろは本文の幅に戻す', async () => {
    const bl = parse(twoCols);
    expect(bl.secCols?.map(s => s[1])).toEqual([2, 1]);
    const host = await draw(bl);
    expect(host.querySelectorAll('.jtd-page').length).toBe(1);
    expect([...host.querySelectorAll('.jtd-col')].map(clean)).toEqual(['あい', 'うえ']);
    const body = host.querySelector('.ofd-body')!;
    expect(clean(body.firstElementChild!)).toBe('前');
    expect(clean(body.lastElementChild!)).toBe('お');
  });
  test('ページ割りに段の記録が無ければ、段組にしない', async () => {
    const host = await draw(parse(pageMark([0, 1, 0, 5])));
    expect(host.querySelectorAll('.jtd-col').length).toBe(0);
  });
});
