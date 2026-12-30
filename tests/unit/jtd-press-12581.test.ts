// @vitest-environment happy-dom
// 【追加 0.12581】一太郎に貼った図の控え (WMF) の、切り抜きと、今の塗りで四角を塗る記録。見本は使わず、形だけを合成して確かめる。
//   1 IntersectClipRect (0x0416) の後の絵は、切り抜きの入れ物 (はみ出しを隠す入れ子の svg) に入れる。SaveDC・RestoreDC で元に戻る
//   2 SelectClipRegion (0x012C) の 0 は、切り抜きなしに戻す
//   3 PatBlt (0x061D) は、今の塗りの四角 (PATCOPY)・黒・白。ほかの重ね方は読まない
//   4 一太郎の図形 (FDMVector): 図形の中の字 (6014) を置く。色の変わる塗り (模様 256) の形に輪郭の線を引く。図形の絵を余白のぶん広げて置く
import { describe, expect, test } from 'vitest';
import { Jtd } from '../../src/office-core/jtd/entry';
import { JtdFig } from '../../src/office-core/jtd/figure';
import { renderJtd } from '../../src/office-core/jtd/layout';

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
function shape(pat: number, width: number, flags = 20) {
  const box = [0, 0, 400, 200], pts = [[0, 0], [400, 0], [400, 200], [0, 200]];
  const poly = [0, 0, 0x06, 0x60, ...be16b(16 + pts.length * 8), ...be16b(0), ...be16b(width), ...be32b(0x000000ff), ...be32b(pts.length), ...pts.flatMap(([x, y]) => [...be32b(x), ...be32b(y)])];
  const head = [0, 0, 0, 0, pat & 255, pat >> 8, 0, 0, flags, 0, 0, 0, ...box.flatMap(be32b), ...be32b(0x00ffcc00), ...be32b(0x000000ff)];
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

describe('一太郎の図形の塗りの模様', () => {
  // 塗りの色 #00ccff、地の色 (+40) #ff0000
  test('模様 1 は点が無く、地だけ。+16 の下の 1 ビットが 1 なら透ける', () => {
    expect(JtdFig.figures(shape(1, 8, 8))[0].svg).toMatch(/<path [^>]*fill="#ff0000"/);
    expect(JtdFig.figures(shape(1, 8, 9))[0].svg).toMatch(/<path [^>]*fill="none"/);
    expect(JtdFig.figures(shape(1, 8, 8))[0].svg).not.toContain('<pattern');
  });
  test('ほかの模様は、地の上に塗りの色で描く (2・6 斜線、15 横線、ほかは点)', () => {
    const s6 = JtdFig.figures(shape(6, 8, 8))[0].svg, s15 = JtdFig.figures(shape(15, 8, 8))[0].svg, s24 = JtdFig.figures(shape(24, 8, 8))[0].svg;
    expect(s6).toContain('patternTransform="rotate(45)"><rect width="100%" height="100%" fill="#ff0000"/><rect width="8" height="19" fill="#00ccff"/>');
    expect(s15).toContain('<rect width="100%" height="100%" fill="#ff0000"/><rect width="55" height="7" fill="#00ccff"/>');
    expect(s24).toContain('<rect width="100%" height="100%" fill="#ff0000"/><circle');
    expect(JtdFig.figures(shape(24, 8, 9))[0].svg).toContain('patternUnits="userSpaceOnUse"><circle');   // 透ける印: 地なし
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

// ---- 枠と図形を結ぶ (FDMIndex) と、一番外側の楕円 ----
import { readJtd } from '../../src/office-core/jtd/read';
const asc = (s: string) => [...s].map(c => c.charCodeAt(0)), zeros = (n: number) => Array<number>(n).fill(0);
const mark = (ref: number) => [28, 0, 14, 0, 48, 0xffff, 0x507, 0x12, ref, 0, 14, 0, 0, 31, 28, 1, 7, 0, 0, 1, 29, 2, 30, 5, 0, 1, 31];
const bodyOf = (u: number[]) => new Uint8Array([...asc('SsmgV.01'), ...zeros(12), ...asc('TextV.01'), ...be32b(u.length), ...u.flatMap(be16b)]);
const frames4 = (...fs: [number, number, number, number, number][]) => new Uint8Array([...zeros(8), ...be16b(1), ...be16b(4), ...zeros(2), ...be16b(fs.length),
  ...fs.flatMap(([id, x, y, w, h]) => [...be16b(0x102), ...be16b(56), ...be16b(0), ...be16b(id), ...be16b(4), ...zeros(16), ...be32b(x), ...be32b(y), ...be32b(w), ...be32b(h), ...zeros(18)])]);
// 1 頁に同じ大きさの線が 2 本 (赤・青)、2 頁に緑が 1 本。FDMIndex は頁ごとの数 (2・1) と、図形ごとの記録の位置・外形
const INDEX = '030b000100030000000000000000000000000002000000440001000000000100ffffc190ffffc320ffffc320ffffc4b0000000220100ffffc7d0ffffc960ffffc320ffffc4b0000000000100ffffc190ffffc4b0ffffc640ffffc708';
const VECTOR = '01000160002200000008000000ff0000ffffc190ffffc320ffffc320ffffc4b00000' + '0100016000220000000800ff00000000ffffc7d0ffffc320ffffc960ffffc4b00000' + '010001600022000000080000ff000000ffffc190ffffc640ffffc4b0ffffc7080000';
// 本文の目印の順は 枠 2・枠 1・枠 3。枠 2 が左 (x 1000)、枠 1 が右 (x 5000)
const colors = (index: Uint8Array | null) => {
  const fr = frames4([1, 5000, 500, 1000, 1000], [2, 1000, 500, 1000, 1000], [3, 1000, 300, 2000, 500]);
  const m = (readJtd as any)(bodyOf([0x3042, ...mark(2), ...mark(1), 0x0a, ...mark(3), 0x0a]), false, null, [], { info: null, frame: fr, box: null, figs: [[null, new Uint8Array(hex(VECTOR)), null, index]], bg: null, note: null }, [], null, null, null, null);
  return Object.fromEntries(m.vectors.filter((v: any) => v.format === 'fdm').map((v: any) => [v.frameId, /stroke="(#[0-9a-f]{6})"/.exec(v.svg)?.[1]]));
};
describe('一太郎の枠と図形を結ぶ', () => {
  test('FDMIndex があれば、本文の目印の順と図形の横の位置で結ぶ (同じ大きさの図形を取り違えない)', () => {
    expect(colors(new Uint8Array(hex(INDEX)))).toEqual({ 1: '#0000ff', 2: '#ff0000', 3: '#00ff00' });
  });
  test('FDMIndex が無い・長さが合わない・図形の数が合わないときは、前の結び方 (枠の番号の順に、大きさで)', () => {
    const old = { 1: '#ff0000', 2: '#0000ff', 3: '#00ff00' };
    expect(colors(null)).toEqual(old);
    expect(colors(new Uint8Array(hex(INDEX).slice(0, 80)))).toEqual(old);
    const one = hex(INDEX); one[19] = 1;   // 1 頁の数を 1 に (長さが合わない)
    expect(colors(new Uint8Array(one))).toEqual(old);
  });
  test('横の位置の合う図形が無い枠があれば、前の結び方', () => {
    const moved = hex(INDEX); moved[35] = 0x91;   // 1 つ目の図形の x1 を 1 だけ右へ (2.5 → 差 6 の内)
    expect(colors(new Uint8Array(moved))[2]).toBe('#ff0000');
    moved[34] = 0xc2;   // 大きく右へ
    expect(colors(new Uint8Array(moved))).toEqual({ 1: '#ff0000', 2: '#0000ff', 3: '#00ff00' });
  });
});
describe('一太郎の図形の一番外側の楕円 (6004)', () => {
  test('中心と半径から外形を取り、絵にする', () => {
    const f = JtdFig.figures(new Uint8Array([1, 0, 0x04, 0x60, ...be16b(28), ...be16b(0), ...be16b(8), ...be32b(0x000000ff), 0, 0, ...be32b(1000), ...be32b(600), ...be16b(400), ...be16b(200)]));
    expect(f.length).toBe(1);
    expect([f[0].w, f[0].h]).toEqual([2000, 1000]);
    expect(f[0].svg).toContain('<path d="M600 600a400 200 0 1 0 800 0a400 200 0 1 0 -800 0Z" fill="none" stroke="#ff0000" stroke-width="8"');
  });
});
describe('一太郎の図形の弧と線種', () => {
  // 楕円の記録の後ろに [始まり][終わり][傾き] (1/64 度)。+6 の 1 バイトが線種
  const ell = (style: number, tail: number[]) => new Uint8Array([1, 0, 0x04, 0x60, ...be16b(28 + tail.length), style, 0, ...be16b(8), ...be32b(0x000000ff), 0, 0, ...be32b(1000), ...be32b(600), ...be16b(400), ...be16b(200), ...tail]);
  test('弧は、始まりから終わりまでだけを描き、外形も弧の範囲で取る (両端は結ばない)', () => {
    const f = JtdFig.figures(ell(0, [...be16b(0), ...be16b(90 * 64), ...be16b(0)]))[0];   // 右の端から時計回りに 90 度 (右下の 4 分の 1)
    expect(f.svg).toMatch(/<path d="M1400\.0 600\.0A400 200 0 0 1 [\d.]+ [\d.]+A400 200 0 0 1 1000\.0 800\.0" fill="none"/);
    expect([f.w, f.h]).toEqual([1000, 500]);
  });
  test('弧の角は中心から見た実際の向き (半径が違えば、楕円の上の点を出す角に直す)', () => {
    const f = JtdFig.figures(ell(0, [...be16b(0), ...be16b(45 * 64), ...be16b(0)]))[0];   // 45 度の向き = 楕円の上では atan2(400, 200) = 63.4 度の点
    expect(f.svg).toMatch(/A400 200 0 0 1 1178\.9 778\.9" fill="none"/);
  });
  test('線種 3 は一点鎖線 (17・1・1・1 升)。太い線は 1 升が線の太さ', () => {
    const line = hex(VECTOR.slice(0, 68)); line[6] = 3;
    expect(JtdFig.figures(line)[0].svg).toContain(' stroke-dasharray="690.2 40.6 40.6 40.6"');
    line[6] = 1; line[9] = 80;
    expect(JtdFig.figures(line)[0].svg).toContain(' stroke-dasharray="80.0 80.0"');
  });
  test('始まりと終わりが同じで傾きが 0 なら、丸ごとの楕円 (前と同じ形)', () => {
    expect(JtdFig.figures(ell(0, [0, 0, 0, 0, 0, 0]))[0].svg).toContain('d="M600 600a400 200 0 1 0 800 0a400 200 0 1 0 -800 0Z"');
  });
  test('傾いた楕円は、傾けて描く', () => {
    const f = JtdFig.figures(ell(0, [0, 0, 0, 0, ...be16b(90 * 64)]))[0];
    expect(f.svg).toMatch(/A400 200 90 0 1 /);
    expect([f.w, f.h]).toEqual([1000, 2000]);
  });
  test('線種 1 は破線 (線 1 升・間 1 升。1 升は 40.6 と線の太さの大きい方)。0 は実線', () => {
    expect(JtdFig.figures(ell(1, []))[0].svg).toContain(' stroke-dasharray="40.6 40.6"');
    expect(JtdFig.figures(ell(0, []))[0].svg).not.toContain('stroke-dasharray');
    const line = hex(VECTOR.slice(0, 68)); line[6] = 1;
    expect(JtdFig.figures(line)[0].svg).toContain(' stroke-dasharray="40.6 40.6"');
  });
});
describe('一太郎の枠と図形を結ぶ: 一番外側の字 (種類 14) のある文書', () => {
  test('種類 14 の図形に当たる枠は絵なしで、ほかの枠は索引の位置で結ぶ', () => {
    const ix = hex(INDEX); ix[26 + 22 + 4] = 0x14;   // 2 つ目の図形 (青) を種類 14 に
    expect(colors(new Uint8Array(ix))).toEqual({ 2: '#ff0000', 3: '#00ff00' });
  });
});
