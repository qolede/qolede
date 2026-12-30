// @vitest-environment happy-dom
// 【追加 0.1023】一太郎の図形 (/FigureData の FDMVector) を小さく作って SVG にし、/Frame の種類 4 の枠に結び、用紙と文字枠の上に置く。
// 読み方は ezpzfile-jtd 0.5.14 の figure.rs・frames.rs (見本 420 文書で、結んだ図形 174 個の SVG が ezpzfile-jtd と同じになるのを確かめた)
import { describe, expect, test } from 'vitest';
import { JtdFig } from '../../src/office-core/jtd/figure';
import { renderJtd } from '../../src/office-core/jtd/layout';
import type { JtdxFrame } from '../../src/office-core/jtd/jtdx';
import { JtdX } from '../../src/office-core/jtd/jtdx';

const be16 = (v: number) => [v >> 8 & 255, v & 255];
const le16 = (v: number) => [v & 255, v >> 8 & 255];
const be32 = (v: number) => [v >>> 24 & 255, v >>> 16 & 255, v >>> 8 & 255, v & 255];
const le32 = (v: number) => [v & 255, v >>> 8 & 255, v >>> 16 & 255, v >>> 24 & 255];
// レコード: u8 印、u8、u16 種類 (LE)、u16 長さ (BE)、u16 数 (BE)、中身
const rec = (ty: number, count: number, body: number[]) => [1, 0, ...le16(ty), ...be16(8 + body.length), ...be16(count), ...body];
// 輪郭: 印 2 バイト、種類 (LE)、長さ (BE)、…
function polygon(pts: [number, number][]) {
  const body = [0, 0, 0, 0, 0, 0, 0, 0, ...be32(pts.length), ...pts.flatMap(([x, y]) => [...be32(x), ...be32(y)])];   // 点の数は種類の語から +12
  return [0, 0, ...le16(0x6006), ...be16(4 + body.length), ...body];
}
function ellipse(cx: number, cy: number, rx: number, ry: number) {
  const body = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, ...be32(cx), ...be32(cy), ...be16(rx), ...be16(ry)];   // 中心は +14、半径は +22
  return [0, 0, ...le16(0x6004), ...be16(4 + body.length), ...body];
}
// 形 600a: u32、u32 塗りの模様 (LE)、u16 線の太さ (LE)、2 バイト、外形 (BE)、塗りの色、線の色 (00 BB GG RR)、輪郭の位置 u16
function shape(box: number[], fill: number, line: number, outline: number[], noLine = false) {
  const head = [0, 0, 0, 0, ...le32(0), ...le16(20), 0, 0, ...box.flatMap(be32), ...be32(fill), ...be32(line)];
  const off = 8 + head.length + 2;
  // 輪郭の頭 (印 2 バイト + 種類 + 長さ) の後: +6 線の印、+8 線の太さ、+10 線の色
  const ol = [...outline.slice(0, 6), ...be16(0), ...be16(0), ...be32(line), ...outline.slice(14)];
  return rec(0x600a, noLine ? 0x8001 : 1, [...head, ...be16(off), ...ol]);
}

describe('一太郎の図形 (FDMVector)', () => {
  test('形 (600a) の多角形を塗りと線の色で SVG にし、外形 × 2.5 を大きさ (1/100 mm) にする', () => {
    const f = JtdFig.figures(new Uint8Array(shape([0, 0, 400, 200], 0x00ffcc00, 0x000000ff, polygon([[0, 0], [400, 0], [400, 200], [0, 200]]))));
    expect(f.length).toBe(1);
    expect([f[0].w, f[0].h]).toEqual([1000, 500]);
    expect(f[0].svg).toContain('viewBox="-20 -20 440 240"');
    expect(f[0].svg).toContain('fill="#00ccff"');
    expect(f[0].svg).toMatch(/<path d="M0 0L400 0L400 200L0 200"/);
  });
  test('線なし (数の語の最上位ビット) の形は線を引かない。楕円は円弧 2 つ', () => {
    const f = JtdFig.figures(new Uint8Array(shape([0, 0, 200, 100], 0x00ffffff, 0x000000ff, ellipse(100, 50, 100, 50), true)));
    expect(f[0].svg).toContain('stroke="none"');
    expect(f[0].svg).toContain('M0 50a100 50 0 1 0 200 0a100 50 0 1 0 -200 0Z');
  });
  test('線 (6001) は 2 点を結ぶ。組 (600b) は子を描く', () => {
    const line = rec(0x6001, 0, [...be16(10), ...be32(0x0000ff00), 0, 0, ...[0, 0, 80, 40].flatMap(be32)]);   // +8 太さ、+10 色、+16 から 2 点
    const kids = line;
    const group = rec(0x600b, 1, [...new Array(12).fill(0), ...[0, 0, 80, 40].flatMap(be32), ...new Array(16).fill(0), ...be16(8 + 44 + 2), ...kids]);
    const f = JtdFig.figures(new Uint8Array([...line, ...group]));
    expect(f.length).toBe(2);
    expect(f[0].svg).toContain('<path d="M0 0L80 40" fill="none" stroke="#00ff00" stroke-width="10"');
    expect([f[1].w, f[1].h]).toEqual([200, 100]);
    expect(f[1].svg).toContain('M0 0L80 40');
  });
  const fr = (id: number, item: number, w: number, h: number, kind = 4): JtdxFrame => ({ id, kind, item, x: 0, y: 0, w, h, fixed: false, onText: false, wrap: 0 });
  const store = (...sizes: [number, number][]) => new Uint8Array(sizes.flatMap(([w, h]) => shape([0, 0, w, h], 0, 0, polygon([[0, 0], [w, h]]))));
  test('枠は (item, id) の順に、前の枠が取った図形の次から同じ大きさの図形を取る。大きさの合わない枠は前後の間の図形', () => {
    // 図形: 400×200、40×40、100×100、400×200 (1/40 mm)。枠: 1000×500、250×250、(大きさの合わない枠)、1000×500
    const out = JtdFig.frameFigures([fr(7, 4, 1000, 500), fr(2, 1, 1000, 500), fr(5, 3, 250, 250), fr(9, 2, 999999, 1)],
      [[null, store([400, 200], [40, 40], [100, 100], [400, 200]), null]], []);
    const by = new Map(out.map(o => [o.frame.id, o.svg]));
    expect(out.length).toBe(4);
    expect(by.get(2)).toContain('L400 200');   // item 1 → 1 番目の図形
    expect(by.get(5)).toContain('L100 100');   // 250×250 → 100×100 (40×40 を飛ばす)
    expect(by.get(9)).toContain('L40 40');     // 合う図形の無い枠: 前後の枠の取った図形の間に残った 40×40
    expect(by.get(7)).toContain('L400 200');
  });
  test('文字枠の文字に目印のある枠は、その文字枠の layout_data の図形から取る', () => {
    const out = JtdFig.frameFigures([fr(1, 0, 1000, 500), fr(2, 0, 1000, 500)],
      [[null, store([400, 200]), null], [3, store([400, 200]), null]], [[3, [2]]]);
    expect(out.map(o => [o.frame.id, o.layout])).toEqual([[2, 3], [1, null]]);
  });
  test('文字枠の文字の中の目印 (クラス 0000 のレコード) から枠の番号を拾う', () => {
    // 【変更 0.9861】拾うのは rust/kernels (jtdx.rs)。文字枠の並び (textBoxes) の anchors で確かめる
    const u = [0x3042, 28, 0, 14, 0, 0x30, 0xffff, 0x507, 0x12, 41, 0, 31, 28, 0, 14, 0, 0x30, 0xffff, 0x507, 0x12, 7, 0, 0];
    const be = (n: number) => [n >>> 24 & 255, n >>> 16 & 255, n >>> 8 & 255, n & 255];
    const sub = new Uint8Array([...Array.from('TextV.01', c => c.charCodeAt(0)), ...be(u.length), ...u.flatMap(w => [w >> 8, w & 255])]);
    const ssmg = new Uint8Array([...Array.from('SsmgV.01', c => c.charCodeAt(0)), ...be(1), ...be(256), ...be(1), ...sub, ...new Array(256 - sub.length).fill(0), ...be(0), ...be(0), ...be(sub.length), ...be(1), ...be(1), ...be(0)]);
    expect(JtdX.textBoxes(ssmg, null, null)[0].anchors).toEqual([41, 7]);
  });
  test('用紙に置く: 本文の目印の図形と、文字枠の文字の目印の図形・文字枠', async () => {
    const page = { paperMm: [210, 297], marginsMm: [30, 30, 30, 30], charsPerLine: 40, linesPerPage: 40, fontPt: 10.5, columns: 1, colGapMm: 0, vertical: false, pageStart: 1, headers: [] };
    const blocks = Object.assign([{ type: 'paragraph', runs: [{ text: '本文', style: {} }, { text: '', style: {}, anchor: 0 }, { text: '', style: {}, anchor: 1 }] }], { tabMm: null });
    const anchors = [{ kind: 'imageAnchor', frameRef: 10, byteStart: 0 }, { kind: 'imageAnchor', frameRef: 20, byteStart: 4 }];
    const svg = '<svg xmlns="http://www.w3.org/2000/svg"/>';
    const body = { format: 'fdm', width: 10, height: 10, svg, texts: [], unsupportedRecords: [], approximate: false, frameId: 10, geometry: { frameRef: 10, x: 1000, y: 0, width: 2000, height: 1000, anchorByte: 0 } };
    const inBox = { format: 'fdm', width: 10, height: 10, svg, texts: [], unsupportedRecords: [], approximate: false, frameId: 30, geometry: null, boxFrame: { x: 500, y: 200, w: 1000, h: 1000, fixed: false } };
    const label = { layout: 4, blocks: [{ type: 'paragraph', runs: [{ text: 'ＶＴ', style: {} }] }], pad: [0, 0, 0, 0], vertical: false, sizePt: 9, lineGap: null, halfChars: null, textColor: null, border: null, frame: { id: 31, kind: 2, item: 0, x: 0, y: 1500, w: 655, h: 342, fixed: false, onText: false, wrap: 0 } };
    const outer = { layout: 3, blocks: [{ type: 'paragraph', runs: [{ text: '図', style: {} }, { text: '', style: {}, anchor: 0 }, { text: '', style: {}, anchor: 1 }] }], pad: [200, 200, 200, 200], vertical: false, sizePt: 10.5, lineGap: null, halfChars: null, textColor: null,
      border: null, frame: { id: 20, kind: 2, item: 0, x: 0, y: 3000, w: 10000, h: 5000, fixed: false, onText: false, wrap: 0 }, anchors: [30, 31] };
    const model: any = { formatted: { page, blocks, fonts: new Map(), textBoxes: [outer, label], fixedFrames: [], figures: new Map([[30, inBox]]) }, blocks: [], boxes: [], images: [], vectors: [body, inBox], anchors, snapTexts: [], warnings: [], stats: {} };
    const host = document.createElement('div');
    document.body.appendChild(host);
    await renderJtd(model, host, null, null, '');
    const figs = [...host.querySelectorAll<HTMLElement>('img.jtd-fvec')];
    expect(figs.map(f => f.dataset.frame).sort()).toEqual(['10', '30']);
    const mm = 96 / 25.4;
    const f30 = figs.find(f => f.dataset.frame === '30')!;
    expect(parseFloat(f30.style.width)).toBeCloseTo(10 * mm, 3);
    expect(parseFloat(f30.style.left)).toBeCloseTo(30 * mm + 2 * mm + 5 * mm, 0);   // 本文の左 + 枠の左の余白 + 枠の x
    expect([...host.querySelectorAll('.jtd-tbox')].map(e => e.textContent)).toEqual(['図', 'ＶＴ']);   // 文字枠の中の名札の枠も置く
    expect(host.querySelector('.jtd-tbox .jtd-anchor')).toBeNull();   // 枠の中の目印は本文の目印と分ける
    expect(host.textContent).not.toContain('文書の中の文字枠・図形');   // 置いた図形は一覧に出さない
    host.remove();
  });
});
