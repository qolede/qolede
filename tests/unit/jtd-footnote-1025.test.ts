// @vitest-environment happy-dom
// 【追加 0.1025】一太郎の脚注 (/Footnote)。読み方は jtdlib (Apache-2.0) の RFC 0010 と document.py。
// Qolédé の見本 420 文書の /Footnote は雛形 (「Note」だけ) なので、RFC 0010 の例の形に小さく作って確かめる
import { describe, expect, test } from 'vitest';
import { JtdX } from '../../src/office-core/jtd/jtdx';
import { renderJtd } from '../../src/office-core/jtd/layout';

const u16 = (v: number) => [v >> 8 & 255, v & 255];
const u32 = (v: number) => [v >>> 24 & 255, v >>> 16 & 255, v >>> 8 & 255, v & 255];
const chars = (s: string) => [...s].map(c => c.charCodeAt(0));
// クラス 0000 の目印 (雛形にあるもの) と、選び 0001 のインライン (番号)
const ctx = (_n: number) => [0x1c, 0, 0x0d, 0, 0x0f, 0, 0x0d87, 0x30, 0xffff, 0x0d, 0, 0, 0x1f];   // 終わりから 2 語目はクラス、4 語目は長さ
const auto = (s: string) => [0x1c, 1, 7, 0, 0, 1, 0x1d, ...chars(s), 0x1e, 5, 0, 1, 0x1f];
function footnoteStream(units: number[]) {
  const data = [...chars('TextV.01'), ...u32(units.length), ...units.flatMap(u16)];
  const bs = 256, blocks: number[][] = [];
  for (let o = 0; o < data.length; o += bs) { const b = data.slice(o, o + bs); while (b.length < bs) b.push(0); blocks.push(b); }
  const dir = [...u32(0), ...u32(0), ...u32(data.length), ...u32(blocks.length), ...u32(blocks.length), ...blocks.map((_, i) => i).flatMap(u32)];
  return new Uint8Array([...chars('SsmgV.01'), ...u32(1), ...u32(bs), ...u32(blocks.length), ...blocks.flat(), ...dir]);
}

describe('一太郎の脚注', () => {
  test('脚注は「目印 → 番号 → 文字 → 000D」。000D の無い雛形の「Note」は外す', () => {
    const fn = JtdX.footnotes(footnoteStream([...ctx(0), ...auto('*1'), ...chars('用語の説明。'), 0x0a, ...chars('二つ目の段落'), 0x0d,
      ...ctx(1), ...auto('*2'), ...chars('出典'), 0x0d, ...ctx(2), ...auto('Note')]));
    expect(fn.map(f => f.marker)).toEqual(['*1', '*2']);
    const text = (f: typeof fn[number]) => f.blocks.map(b => b.type === 'paragraph' ? b.runs.map(r => r.text).join('') : '');
    expect(text(fn[0])).toEqual(['用語の説明。', '二つ目の段落']);
    expect(text(fn[1])).toEqual(['出典']);
  });
  test('雛形だけの /Footnote (見本の文書のもの) は脚注なし', () => {
    expect(JtdX.footnotes(footnoteStream([...ctx(0), ...auto('Note')]))).toEqual([]);
    expect(JtdX.footnotes(null)).toEqual([]);
  });
  const page = { paperMm: [210, 297], marginsMm: [30, 30, 30, 30], charsPerLine: 40, linesPerPage: 40, fontPt: 10.5, columns: 1, colGapMm: 0, vertical: false, pageStart: 1, headers: [] };
  const render = async (footnotes: any[]) => {
    const blocks = Object.assign([{ type: 'paragraph', runs: [{ text: '本文の語', style: {} }, { text: '*1', style: {}, inline: true, note: true }, { text: 'と続き', style: {} }] }], { tabMm: null });
    const model: any = { formatted: { page, blocks, fonts: new Map(), footnotes }, blocks: [], boxes: [], images: [], vectors: [], anchors: [], snapTexts: [], warnings: [], stats: {} };
    const host = document.createElement('div');
    document.body.appendChild(host);
    await renderJtd(model, host, null, null, '');
    return host;
  };
  test('本文の番号のある用紙の下に、番号を付けて置く。番号の当たらない脚注は本文の後ろの「脚注」に', async () => {
    const p = (t: string) => Object.assign([{ type: 'paragraph', runs: [{ text: t, style: {} }] }], { tabMm: null });
    const host = await render([{ marker: '*1', blocks: p('用語の説明') }, { marker: '*9', blocks: p('番号の無い脚注') }]);
    expect(host.querySelector('.jtd-fnref')!.textContent).toBe('*1');
    const box = host.querySelector<HTMLElement>('.jtd-page > .jtd-fnotes')!;
    expect(box.textContent).toBe('*1 用語の説明');
    expect(parseFloat(box.style.bottom)).toBeCloseTo(30 * 96 / 25.4, 0);   // 下の余白の上
    expect(host.textContent).toContain('脚注');
    expect([...host.querySelectorAll('.jtd-page .ofd-body .ofd-p')].map(e => e.textContent)).toContain('*9 番号の無い脚注');
    host.remove();
  });
  test('脚注の無い文書では番号に印を付けない', async () => {
    const host = await render([]);
    expect(host.querySelector('.jtd-fnref')).toBeNull();
    expect(host.querySelector('.jtd-fnotes')).toBeNull();
    host.remove();
  });
});
