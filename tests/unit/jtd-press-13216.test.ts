// @vitest-environment happy-dom
// 【追加 0.13216】一太郎に貼った図の控え (WMF) の、切り抜きと、今の塗りで四角を塗る記録。見本は使わず、形だけを合成して確かめる。
//   1 IntersectClipRect (0x0416) の後の絵は、切り抜きの入れ物 (はみ出しを隠す入れ子の svg) に入れる。SaveDC・RestoreDC で元に戻る
//   2 SelectClipRegion (0x012C) の 0 は、切り抜きなしに戻す
//   3 PatBlt (0x061D) は、今の塗りの四角 (PATCOPY)・黒・白。ほかの重ね方は読まない
//   4 一太郎の図形 (FDMVector): 図形の中の字 (6014) を置く。色の変わる塗り (模様 256) の形に輪郭の線を引く。図形の絵を余白のぶん広げて置く
import { describe, expect, test } from 'vitest';
import { Jtd } from '../../src/office-core/jtd';
import { JtdFig } from '../../src/office-core/jtd-figure';
import { renderJtd } from '../../src/office-core/jtd-layout';

function wmf(records: number[][]) {
  const body: number[] = [];
  for (const r of records) { const size = 3 + (r.length - 1); body.push(size & 0xffff, size >>> 16, r[0], ...r.slice(1)); }
  const words = 9 + body.length;
  const b = new Uint8Array(48 + words * 2), v = new DataView(b.buffer);
  'METAFILE'.split('').forEach((c, i) => b[i] = c.charCodeAt(0));
  v.setUint32(32, 8, true); v.setUint32(36, 10000, true); v.setUint32(40, 10000, true);
  v.setUint16(48, 1, true); v.setUint16(50, 9, true); v.setUint16(52, 0x300, true); v.setUint32(54, words, true); v.setUint16(58, 2, true); v.setUint32(60, 8, true);
  body.forEach((w, i) => v.setUint16(66 + i * 2, w & 0xffff, true));
  return b;
}
const wbase = [[0x020b, 0, 0], [0x020c, 100, 100]];
const rect = [0x041b, 80, 80, 10, 10];   // Rectangle (下・右・上・左)
const clip = (b: number, r: number, t: number, l: number) => [0x0416, b, r, t, l];
const vw = (svg: string) => Number(/viewBox="0 0 ([^ ]+) /.exec(svg)![1]);   // 図の幅 (SVG の座標)
const inner = (svg: string) => [...svg.matchAll(/<svg x="[^"]*" y="[^"]*" width="([^"]*)" height="([^"]*)" viewBox="[^"]*" overflow="hidden">/g)];

describe('WMF の切り抜き', () => {
  test('IntersectClipRect の後の絵は、切り抜きの入れ物に入る', () => {
    const plain = Jtd.wmfSvg(wmf([...wbase, rect, [0]]))!;
    const v = Jtd.wmfSvg(wmf([...wbase, clip(50, 50, 0, 0), rect, [0]]))!;
    expect(inner(plain.svg).length).toBe(0);
    const g = inner(v.svg);
    expect(g.length).toBe(1);
    expect(Number(g[0][1]) / vw(plain.svg)).toBeCloseTo(0.5, 2);   // 図の幅の半分
    expect(v.svg.endsWith('</svg></svg>')).toBe(true);
    expect(v.unsupportedRecords).toEqual([]);
    expect(v.svg.replace(/<svg x=[^>]*>/, '').replace('</svg></svg>', '</svg>')).toBe(plain.svg);   // 中の絵は同じ
  });
  test('重ねた切り抜きは、重なる所だけ。SaveDC・RestoreDC で元に戻る', () => {
    const v = Jtd.wmfSvg(wmf([...wbase, clip(60, 60, 0, 0), [0x001e], clip(100, 100, 30, 30), rect, [0x0127, 0xffff], rect, [0]]))!;
    const g = inner(v.svg);
    expect(g.length).toBe(2);
    expect(Number(g[0][1]) / Number(g[1][1])).toBeCloseTo(0.5, 2);   // 30〜60 と 0〜60
  });
  test('SelectClipRegion の 0 は、切り抜きなしに戻す', () => {
    const v = Jtd.wmfSvg(wmf([...wbase, clip(50, 50, 0, 0), rect, [0x012c, 0], rect, [0]]))!;
    expect(inner(v.svg).length).toBe(1);
    expect(v.svg).toMatch(/<\/svg><rect [^>]*><\/svg>$/);   // 2 つ目の四角は入れ物の外
    expect(v.unsupportedRecords).toEqual([]);
    expect(Jtd.wmfSvg(wmf([...wbase, [0x012c, 3], rect, [0]]))!.unsupportedRecords).toEqual(['0x12c']);
  });
});

describe('WMF の PatBlt', () => {
  const brush = [0x02fc, 0, 0x00ff, 0x0000, 0];   // 赤の塗り
  const pat = (rop: number) => [0x061d, rop & 0xffff, rop >>> 16, 20, 30, 10, 10];   // 重ね方・高さ 20・幅 30・y 10・x 10
  test('今の塗りの四角を塗る。黒・白で塗る形も', () => {
    const v = Jtd.wmfSvg(wmf([...wbase, brush, [0x012d, 0], pat(0x00F00021), pat(0x42), pat(0x00FF0062), [0]]))!;
    const fills = [...v.svg.matchAll(/<rect[^>]* fill="([^"]+)"\/>/g)].map(m => m[1]);
    expect(fills).toEqual(['#ff0000', '#000000', '#ffffff']);
    expect(v.svg).not.toContain('stroke');
    expect(v.unsupportedRecords).toEqual([]);
    const m = /<rect x="([^"]+)" y="([^"]+)" width="([^"]+)" height="([^"]+)"/.exec(v.svg)!;
    expect(Number(m[3]) / Number(m[4])).toBeCloseTo(1.5, 2);
    expect(Number(m[1]) / vw(v.svg)).toBeCloseTo(0.1, 2);
  });
  test('ほかの重ね方は読まない', () => {
    const v = Jtd.wmfSvg(wmf([...wbase, rect, pat(0x005A0049), [0]]))!;
    expect(v.unsupportedRecords).toEqual(['0x61d']);
    expect([...v.svg.matchAll(/<rect/g)].length).toBe(1);
  });
});

// ---- 一太郎の図形 (FDMVector): 図形の中の字 (6014)・色の変わる塗りの輪郭・絵の余白 ----

const hex = (s: string) => new Uint8Array((s.replace(/\s+/g, '').match(/../g) || []).map(x => parseInt(x, 16)));
// 作り物の字の記録 (280 バイト)。外形 (1000,2000)〜(1640,2400)、「あいう」「ABC」の 2 行、赤、字の大きさ 160 (4 mm)、回転 0。字は Shift_JIS の番号 (あ = 82A0)
const TEXT = `ff00146000000118000003e8000007d000000668000009608000ffffffff004803000008690500002080208023482348
  0038000000a0000101616400000000000000000000000000000000000000000001000000000000000000000000000000
  000100000280ffec81610050028000a000a000380000023000050000028000c4016100c8028000a000a00038000001b8
  000900000280019c016100c8028000a000a00038000001b8000a00000000000000000000000000000000000000000000
  01000000000000a00000000000000000000000000007000000000000a00000000020000000ff00000000020000000000
  00a0000000000000000000000000000a20800000000d82a082a282a4000d004100420043000d000d`;
// それを子に持つ組 (600b)
const GROUP = '01000b60014e00010300ffffffff000000000000000003e8000007d00000066800000960000000000000000000000000000000000036';
const be16b = (v: number) => [v >> 8 & 255, v & 255], be32b = (v: number) => [v >>> 24 & 255, v >>> 16 & 255, v >>> 8 & 255, v & 255];
// 形 (600a) 1 つ: 四角の多角形。pat = 塗りの模様、width = 輪郭の太さ
function shape(pat: number, width: number) {
  const box = [0, 0, 400, 200], pts = [[0, 0], [400, 0], [400, 200], [0, 200]];
  const poly = [0, 0, 0x06, 0x60, ...be16b(16 + pts.length * 8), ...be16b(0), ...be16b(width), ...be32b(0x000000ff), ...be32b(pts.length), ...pts.flatMap(([x, y]) => [...be32b(x), ...be32b(y)])];
  const head = [0, 0, 0, 0, pat & 255, pat >> 8, 0, 0, 20, 0, 0, 0, ...box.flatMap(be32b), ...be32b(0x00ffcc00), ...be32b(0x000000ff)];
  const body = [...head, ...be16b(8 + head.length + 2), ...poly];
  return new Uint8Array([1, 0, 0x0a, 0x60, ...be16b(8 + body.length), ...be16b(1), ...body]);
}

describe('一太郎の図形の中の字 (6014)', () => {
  test('行ごとに、外形からの位置・字の大きさ・色で字を置く', () => {
    const f = JtdFig.figures(new Uint8Array([...hex(GROUP), ...hex(TEXT)]));
    expect(f.length).toBe(1);
    expect([f[0].w, f[0].h]).toEqual([1600, 1000]);
    const t = [...f[0].svg.matchAll(/<text x="([^"]+)" y="([^"]+)" font-size="([^"]+)" fill="([^"]+)" textLength="([^"]+)"[^>]*>([^<]*)<\/text>/g)];
    expect(t.map(m => [m[1], m[2], m[3], m[4], m[5]])).toEqual([['1080', '2173.6', '160', '#ff0000', '480'], ['1200', '2389.6', '160', '#ff0000', '240']]);
    expect(t.map(m => m[6])).toEqual(['&#x3042;&#x3044;&#x3046;', '&#x41;&#x42;&#x43;']);
    expect(f[0].svg).not.toContain('rotate(');
  });
  test('回転は、外形の中心を軸に回す', () => {
    const b = hex(TEXT); b[38] = 0; b[39] = 90;
    const f = JtdFig.figures(new Uint8Array([...hex(GROUP), ...b]));
    expect(f[0].svg).toContain('transform="rotate(90 1320.0 2200.0)"');
  });
  test('字の数や長さが合わない記録・古い形は、描かない (ほかの図形は読む)', () => {
    for (const [at, v] of [[35, 9], [36, 0x21], [7, 0x16]]) {
      const b = hex(TEXT); b[at] = v;
      const f = JtdFig.figures(new Uint8Array([...hex(GROUP), ...b, ...shape(0, 8)]));
      expect(f.length, String(at)).toBe(2);
      expect(f[0].svg).not.toContain('<text');
    }
  });
});

describe('一太郎の図形の、色の変わる塗り (模様 256) の輪郭', () => {
  test('輪郭の太さが 0 でなければ線を引く。0 なら引かない', () => {
    expect(JtdFig.figures(shape(256, 8))[0].svg).toMatch(/fill="url\(#g1\)" stroke="#ff0000" stroke-width="8"/);
    expect(JtdFig.figures(shape(256, 0))[0].svg).toMatch(/fill="url\(#g1\)" stroke="none"/);
  });
  test('ほかの模様の形は前のまま (太さ 0 は形の太さで引く)', () => {
    expect(JtdFig.figures(shape(0, 0))[0].svg).toMatch(/stroke="#ff0000" stroke-width="20"/);
  });
});

describe('一太郎の図形を置く大きさ', () => {
  test('図形の絵は、余白 0.5 mm のぶん外へ広げて置く。貼った図の控えはそのまま', async () => {
    const page = { paperMm: [210, 297], marginsMm: [30, 30, 30, 30], charsPerLine: 40, linesPerPage: 40, fontPt: 10.5, columns: 1, colGapMm: 0, vertical: false, pageStart: 1, headers: [] };
    const blocks = Object.assign([{ type: 'paragraph', runs: [{ text: '本文', style: {} }, { text: '', style: {}, anchor: 0 }, { text: '', style: {}, anchor: 1 }] }], { tabMm: null });
    const anchors = [{ kind: 'imageAnchor', frameRef: 10, byteStart: 0 }, { kind: 'imageAnchor', frameRef: 20, byteStart: 4 }];
    const fig = JtdFig.figures(shape(0, 8))[0].svg;
    const mk = (id: number, svg: string, y: number) => ({ format: 'fdm', width: 10, height: 10, svg, texts: [], unsupportedRecords: [], approximate: false, frameId: id, geometry: { frameRef: id, x: 1000, y, width: 1000, height: 500, anchorByte: 0 } });
    const model: any = { formatted: { page, blocks, fonts: new Map(), textBoxes: [], fixedFrames: [], figures: new Map() }, blocks: [], boxes: [], images: [],
      vectors: [mk(10, fig, 0), mk(20, '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 5" width="10" height="5"></svg>', 2000)], anchors, snapTexts: [], warnings: [], stats: {} };
    const host = document.createElement('div');
    document.body.appendChild(host);
    await renderJtd(model, host, null, null, '');
    const mm = 96 / 25.4, by = (id: string) => [...host.querySelectorAll<HTMLElement>('img.jtd-fvec')].find(f => f.dataset.frame === id)!;
    expect(parseFloat(by('10').style.width)).toBeCloseTo(11 * mm, 3);
    expect(parseFloat(by('10').style.height)).toBeCloseTo(6 * mm, 3);
    expect(parseFloat(by('20').style.width)).toBeCloseTo(10 * mm, 3);
    expect(parseFloat(by('20').style.left) - parseFloat(by('10').style.left)).toBeCloseTo(0.5 * mm, 3);
    host.remove();
  });
});
