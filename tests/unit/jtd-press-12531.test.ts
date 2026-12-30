// @vitest-environment happy-dom
// 【追加 0.12531】一太郎に貼った図の控えの、残っていた違い。見本は使わず、形だけを合成して確かめる。
//   1 経路 (BeginPath … FillPath・StrokePath) を使う EMF は、単体の EMF の読みで描く (前は経路の塗りと線が出なかった)
//   2 見出しの frame と bounds の範囲が 5% を超えて違う EMF も、単体の EMF の読み (frame の範囲) で描く
//   3 どちらでもない EMF は前のまま
//   4 WMF の 8×8・2 色の模様の塗りは、2 色を点の割合で混ぜた色で塗る (前は薄い灰色の半透明で、読めない記録に数えた)。
//     黒と白の模様を重ね方 9 (SetROP2 の R2_MASKPEN) で塗る所は、型抜きなので塗らない
import { describe, expect, test } from 'vitest';
import { Jtd } from '../../src/office-core/jtd/entry';

const le32 = (v: number) => [v & 255, v >>> 8 & 255, v >>> 16 & 255, v >>> 24 & 255];
const ascii = (s: string) => [...s].map(c => c.charCodeAt(0));
// EMF (頭 108 バイト + 命令 + 終わり)。bounds は 100 × 50 画素、frame は幅 fw × 高さ 5 mm、装置は 1,000 × 1,000 画素 = 100 × 100 mm (1 mm = 10 画素)
function emf(records: number[][], fw = 1000) {
  const body = records.flat(), eof = [...le32(14), ...le32(20), 0, 0, 0, 0, ...le32(16), ...le32(20)];
  const total = 108 + body.length + eof.length;
  const h = [...le32(1), ...le32(108), ...le32(0), ...le32(0), ...le32(99), ...le32(49), ...le32(0), ...le32(0), ...le32(fw), ...le32(500),
    ...ascii(' EMF'), ...le32(0x10000), ...le32(total), ...le32(records.length + 2), 0, 0, 0, 0, ...le32(0), ...le32(0), ...le32(0), ...le32(1000), ...le32(1000), ...le32(100), ...le32(100)];
  while (h.length < 108) h.push(0);
  return [...h, ...body, ...eof];
}
const rec = (type: number, ...vals: number[]) => [...le32(type), ...le32(8 + vals.length * 4), ...vals.flatMap(le32)];
const line = () => [rec(27, 10, 10, 0, 0), rec(54, 90, 40)];   // MoveToEx・LineTo
// 経路で三角形を作って塗る: BeginPath・MoveToEx・LineTo × 2・CloseFigure・EndPath・FillPath
const tri = () => [rec(59), rec(27, 10, 10, 0, 0), rec(54, 90, 10), rec(54, 50, 40), rec(61), rec(60), rec(62, 0, 0, 99, 49)];
const wrap = (e: number[]) => new Uint8Array([...ascii('ENHMETA'), 0, ...Array(24).fill(0), ...e]);
const played = (v: unknown) => (v as { byteStart?: number } | null)?.byteStart === undefined;

describe('貼った図の控え (EMF) の残り', () => {
  test('経路を使う控えは、単体の EMF の読みで描く', () => {
    const v = Jtd.parseEmbeddedPress(wrap(emf(tri())));
    expect(v?.format).toBe('emf');
    expect(played(v)).toBe(true);
    expect(v?.svg).toContain('<path');
    expect(v?.unsupportedRecords).toEqual([]);
  });
  test('frame と bounds の範囲が違う控えは、frame の範囲で描く', () => {
    const v = Jtd.parseEmbeddedPress(wrap(emf(line(), 2000)));   // frame は 20 mm = 200 画素、bounds は 100 画素
    expect(played(v)).toBe(true);
    expect(v && Math.abs(v.width / v.height - 4) < 0.01).toBe(true);
  });
  test('どちらでもない控えは、前と同じ', () => {
    const e = emf(line());
    const v = Jtd.parseEmbeddedPress(wrap(e));
    expect(played(v)).toBe(false);
    expect(v?.svg).toBe(Jtd.emfSvg(new Uint8Array(e), 0, e.length, 10000, true)?.svg);
  });
});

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
// 8×8・1 ビットの模様の塗り (DibCreatePatternBrush、90 バイト)。色 0 = 黒、色 1 = 白。rows は各行の 8 点 (1 = 色 1)
function pattern(rows: number[]) {
  const w16 = (...b: number[]) => { const o: number[] = []; for (let i = 0; i < b.length; i += 2) o.push(b[i] | b[i + 1] << 8); return o; };
  const dib = [...le32(40), ...le32(8), ...le32(8), 1, 0, 1, 0, ...Array(24).fill(0), 0, 0, 0, 0, 255, 255, 255, 0, ...rows.flatMap(r => [r, 0, 0, 0])];
  return [0x0142, 3, 0, ...w16(...dib)];
}
const wbase = [[0x020b, 0, 0], [0x020c, 100, 100]];

describe('WMF の模様の塗り', () => {
  test('8×8・2 色の模様は、2 色を混ぜた色で塗る', () => {
    const half = [0xAA, 0x55, 0xAA, 0x55, 0xAA, 0x55, 0xAA, 0x55];   // 市松 (半分が白)
    const v = Jtd.wmfSvg(wmf([...wbase, pattern(half), [0x012d, 0], [0x041b, 80, 80, 10, 10], [0]]))!;
    expect(v.svg).toContain('fill="#808080"');
    expect(v.svg).not.toContain('fill-opacity');
    expect(v.unsupportedRecords).toEqual([]);
    const quarter = [0x88, 0, 0x22, 0, 0x88, 0, 0x22, 0];   // 64 点のうち 8 点が白
    expect(Jtd.wmfSvg(wmf([...wbase, pattern(quarter), [0x012d, 0], [0x041b, 80, 80, 10, 10], [0]]))!.svg).toContain('fill="#202020"');
  });
  test('黒と白の模様を重ね方 9 で塗るのは型抜きなので、塗らない', () => {
    const half = [0xAA, 0x55, 0xAA, 0x55, 0xAA, 0x55, 0xAA, 0x55];
    const v = Jtd.wmfSvg(wmf([...wbase, pattern(half), [0x012d, 0], [0x0104, 9], [0x041b, 80, 80, 10, 10], [0x0104, 13], [0x041b, 80, 80, 10, 10], [0]]))!;
    const fills = [...v.svg.matchAll(/<rect[^>]* fill="([^"]+)"/g)].map(m => m[1]);
    expect(fills).toEqual(['none', '#808080']);
  });
  test('ほかの形の模様は、前のまま', () => {
    const v = Jtd.wmfSvg(wmf([...wbase, [0x0142, 3, 0, 0, 0], [0x012d, 0], [0x041b, 80, 80, 10, 10], [0]]))!;
    expect(v.svg).toContain('fill-opacity="0.3"');
    expect(v.unsupportedRecords).toEqual(['0x142']);
  });
});
