// @vitest-environment happy-dom
// 【追加 0.3142】一太郎の目次のリーダー。レコードの形は見本の文書 (背表紙.jtd・H23検査結果.jtd・
// 企業局人材育成プログラム) と同じものを小さく作って確かめる
import { describe, expect, test } from 'vitest';
import { JtdX } from '../../src/office-core/jtd/jtdx';
import { renderJtd } from '../../src/office-core/jtd/layout';

const u16 = (v: number) => [v >> 8 & 255, v & 255];
const u32 = (v: number) => [v >>> 24 & 255, v >>> 16 & 255, v >>> 8 & 255, v & 255];
const chars = (s: string) => [...s].map(c => c.charCodeAt(0));
const inline = (a: number, b: number, s: number[]) => [0x1c, 1, 7, 0, a, b, 0x1d, ...s, 0x1e, 5, 0, 1, 0x1f];
const leaderRec = (k: number) => [0x1c, 0, 0x12, 0, 0x15, 0, 0x17, 0x90, k, 2, 0xbf0c, 0, 0, 0, 0x12, 0, 0, 0x1f];
function docText(units: number[]) {
  const data = [...chars('TextV.01'), ...u32(units.length), ...units.flatMap(u16)];
  const bs = 256, blocks: number[][] = [];
  for (let o = 0; o < data.length; o += bs) { const b = data.slice(o, o + bs); while (b.length < bs) b.push(0); blocks.push(b); }
  const dir = [...u32(0), ...u32(0), ...u32(data.length), ...u32(blocks.length), ...u32(blocks.length), ...blocks.map((_, i) => i).flatMap(u32)];
  return new Uint8Array([...chars('SsmgV.01'), ...u32(1), ...u32(bs), ...u32(blocks.length), ...blocks.flat(), ...dir]);
}
const runsOf = (units: number[]) => {
  const bl = JtdX.parseBlocks(docText(units))!;
  return bl.flatMap(b => b.type === 'paragraph' ? b.runs : []);
};

describe('一太郎の目次のリーダー', () => {
  test('リーダーのレコードの種類を印にし、後ろがページ番号', () => {
    for (const k of [100, 101, 1]) {
      const rs = runsOf([...chars('１　趣旨'), ...leaderRec(k), ...inline(0, 1, [3]), ...chars('12　　'), 0x0a]);
      const i = rs.findIndex(r => r.leader !== undefined);
      expect(rs[i].leader).toBe(k);
      expect(rs.slice(i + 1).map(r => r.text).join('')).toBe('12　　');
    }
    // 【変更 0.3144】ほかの種類も印を付ける (ページ番号は右端へ、線は引かない)
    expect(runsOf([...chars('見出し'), ...leaderRec(102), ...inline(0, 1, [3]), ...chars('3'), 0x0a]).find(r => r.leader !== undefined)!.leader).toBe(102);
  });
  test('目次の行は見出し・リーダー・ページ番号の箱に分ける (ページ番号の後ろの空白は描かない)', async () => {
    const page = { paperMm: [210, 297], marginsMm: [30, 30, 30, 30], charsPerLine: 40, linesPerPage: 40, fontPt: 10.5, columns: 1, colGapMm: 0, vertical: false, pageStart: 1, headers: [] };
    const blocks = Object.assign([{ type: 'paragraph', runs: [{ text: '１　趣旨', style: {} }, { text: '', style: {}, inline: true, leader: 101 }, { text: '12　　', style: {} }] }], { tabMm: null });
    const model: any = { formatted: { page, blocks, fonts: new Map(), footnotes: [] }, blocks: [], boxes: [], images: [], vectors: [], anchors: [], snapTexts: [], warnings: [], stats: {} };
    const host = document.createElement('div');
    document.body.appendChild(host);
    await renderJtd(model, host, null, null, '');
    const p = host.querySelector('.jtd-toc')!;
    expect(p.querySelector('.jtd-toc-t')!.textContent).toBe('１　趣旨');
    expect(p.querySelector('.jtd-ldr.jtd-ldr-101')!.textContent).toBe('');
    expect(p.querySelector('.jtd-toc-n')!.textContent).toBe('12');
    host.remove();
  });
});
