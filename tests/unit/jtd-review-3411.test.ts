// @vitest-environment happy-dom
// 【追加 0.3411】一太郎文書関係のコードレビュー (0.2905) の直し。
//   H-1: LineMark で 1 行ずつに分けた段落も、最後の行でない行は行送りの前の組 (折返しの行送り) で進み、最後の行だけ後ろの組で次の段落へ進む
//   M-1: 図形の組 (0x600b) の子を何度も次の組へ向けても、呼び出しが描画の数の上限で止まる
//   N-4: 圧縮した一太郎文書の展開後の大きさが 0 なら、そう伝える
import { describe, expect, test } from 'vitest';
import { JtdFig } from '../../src/office-core/jtd-figure';
import { renderJtd } from '../../src/office-core/jtd-layout';
import { unwrapJtdc } from '../../src/office-core/jtd-lh5';

const be16 = (v: number) => [v >> 8 & 255, v & 255];
const le16 = (v: number) => [v & 255, v >> 8 & 255];
const be32 = (v: number) => [v >>> 24 & 255, v >>> 16 & 255, v >>> 8 & 255, v & 255];

async function render(feed: any) {
  const page = { paperMm: [210, 297], marginsMm: [30, 30, 30, 30], charsPerLine: 40, linesPerPage: 40, fontPt: 10.5, columns: 1, colGapMm: 0, vertical: false, pageStart: 1, headers: [] };
  const run = (text: string) => ({ text, style: {}, ruby: null, inline: false });
  const br = { text: null, style: {}, ruby: null, inline: false, lineBreak: true };
  const blocks = Object.assign([
    { type: 'paragraph', align: 'left', indent: null, feed, runs: [run('一行目'), br, run('二行目'), br, run('三行目')] },
    { type: 'paragraph', align: 'left', indent: null, feed: null, runs: [run('次の段落')] },
  ], { tabMm: null, lineMark: true });
  const model: any = { formatted: { page, blocks, fonts: new Map() }, blocks: [], boxes: [], images: [], vectors: [], anchors: [], snapTexts: [], warnings: [], stats: {} };
  const host = document.createElement('div');
  document.body.appendChild(host);
  await renderJtd(model, host, null, null, null);
  const ps = [...host.querySelectorAll<HTMLElement>('.jtd-fp')];
  host.remove();
  const mm = (v: string) => (v ? Math.round(parseFloat(v) * 100) / 100 : null);   // happy-dom は 6.00mm を 6mm と書く
  return ps.map(p => [p.textContent, mm(p.style.lineHeight), mm(p.style.marginBottom)]);
}

describe('LineMark の段落の行送り (H-1)', () => {
  test('前の組 12 mm・後ろの組 4 mm: 1・2 行目は 12 mm で進み、3 行目だけ 4 mm で次の段落へ', async () => {
    expect(await render({ kind: 8, value: 400, raw: [8, 1200, 8, 400], wrap: { kind: 8, value: 1200 } })).toEqual([
      ['一行目', 12, null], ['二行目', 12, null], ['三行目', 12, -8], ['次の段落', null, null],
    ]);
  });
  test('前の組 4 mm・後ろの組 12 mm', async () => {
    expect(await render({ kind: 8, value: 1200, raw: [8, 400, 8, 1200], wrap: { kind: 8, value: 400 } })).toEqual([
      ['一行目', 4, null], ['二行目', 4, null], ['三行目', 4, 8], ['次の段落', null, null],
    ]);
  });
  test('前の組が標準 (null): 1・2 行目は行送りを付けない (用紙の標準の行送り)', async () => {
    const r = await render({ kind: 8, value: 1200, raw: [0, 0, 8, 1200], wrap: null });
    expect(r.slice(0, 2)).toEqual([['一行目', null, null], ['二行目', null, null]]);
    expect(r[2][1]).toBeCloseTo(5.925, 1);   // 最後の行: 標準の行送り (237 mm ÷ 40 行 = 5.925 mm) を行の高さに、後ろの組 (12 mm) との差を下の余白に
    expect(r[2][2]).toBeCloseTo(6.075, 1);
  });
  test('値が 2 つの行送り (wrap なし) は今までどおり、どの行も同じ', async () => {
    expect(await render({ kind: 8, value: 600, raw: [8, 600] })).toEqual([
      ['一行目', 6, null], ['二行目', 6, null], ['三行目', 6, null], ['次の段落', null, null],
    ]);
  });
});

describe('図形の組の呼び出しの上限 (M-1)', () => {
  test('子を 4 つずつ次の組へ向けた組を 17 段重ねても、すぐ終わる', () => {
    const G = 60, levels = 17, total = G * levels + 8;
    const b: number[] = [];
    for (let i = 0; i < levels; i++) {
      const rec = [1, 0, ...le16(0x600b), ...be16(total - G * i), ...be16(4)];
      while (rec.length < 20) rec.push(0);
      rec.push(...be32(0), ...be32(0), ...be32(100), ...be32(100));   // 外形 (+20)
      while (rec.length < 52) rec.push(0);
      for (let k = 0; k < 4; k++) rec.push(...be16(G));   // 4 つの子がどれも次の組
      b.push(...rec);
    }
    b.push(1, 0, ...le16(0x7777), ...be16(8), 0, 0);   // 何も描かない記録
    const t0 = Date.now();
    const figs = JtdFig.figures(new Uint8Array(b));
    expect(Date.now() - t0).toBeLessThan(5000);
    expect(figs.length).toBeGreaterThan(0);
  });
});

describe('圧縮した一太郎文書 (N-4)', () => {
  test('展開後の大きさが 0 なら、そう伝える', () => {
    const name: number[] = [];
    const h = 27 + name.length;
    const a = [h - 2, 0, ...Array.from('-lh5-', c => c.charCodeAt(0)), 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0x20, 1, name.length, 0, 0, 0x4d, 0, 0, 0, 0];
    a[1] = a.slice(2, h).reduce((s, v) => (s + v) & 255, 0);
    const b = new Uint8Array([38, 0, ...Array.from('JustCompressedDocument', c => c.charCodeAt(0)), ...new Array(14).fill(0), ...a.slice(0, h)]);
    expect(() => unwrapJtdc(b)).toThrow('展開後の大きさが 0');
  });
});
