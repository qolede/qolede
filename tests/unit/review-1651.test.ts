// 【追加 0.1651】25 回目のコード全体レビューの試験。
// R1: WMF の Arc・Pie・Chord で、始まりと終わりの向きが同じときは楕円の全周を描く (GDI と同じ)。0.1650 までは両端が同じ点の
//     弧 1 本にし、SVG の決まりで何も描かれなかった。
import { describe, expect, test } from 'vitest';
import { Jtd } from '../../src/office-core/jtd/entry';

/** 一太郎の図と同じ "METAFILE" の包装 (48 バイト) を付けた WMF。recs は [関数の番号, 引数 (16 ビットの並び)] */
function wmf(recs: [number, number[]][]): Uint8Array {
  const words: number[] = [];
  for (const [fn, a] of [...recs, [0, []] as [number, number[]]]) { const n = 3 + a.length; words.push(n & 0xFFFF, n >>> 16, fn, ...a.map(x => x & 0xFFFF)); }
  const total = 9 + words.length, head = [1, 9, 0x300, total & 0xFFFF, total >>> 16, 0, 0, 0, 0];
  const out = new Uint8Array(48 + (head.length + words.length) * 2), dv = new DataView(out.buffer);
  out.set(Array.from('METAFILE', c => c.charCodeAt(0)));
  dv.setUint32(32, 8, true); dv.setUint32(36, 1000, true); dv.setUint32(40, 1000, true);
  [...head, ...words].forEach((w, i) => dv.setUint16(48 + i * 2, w, true));
  return out;
}
const WIN: [number, number[]][] = [[0x020B, [0, 0]], [0x020C, [1000, 1000]]];
/** 弧の引数: yEnd xEnd yStart xStart bottom right top left (外接の四角は 200〜400) */
const arcArgs = (ys: number, xs: number, ye: number, xe: number) => [ye, xe, ys, xs, 400, 400, 200, 200];
const paths = (svg: string) => Array.from(svg.matchAll(/<path d="([^"]*)"/g), m => m[1]);
const arcs = (d: string) => (d.match(/A/g) || []).length;

describe('R1 WMF の弧の始まりと終わりが同じ向き', () => {
  for (const [name, fn] of [['Arc', 0x0817], ['Pie', 0x081A], ['Chord', 0x0830]] as const) {
    test(name + ': 同じ点なら全周 (半周の弧 2 つ)', () => {
      const v = Jtd.wmfSvg(wmf([...WIN, [fn, arcArgs(300, 100, 300, 100)]]));
      const d = paths(v!.svg)[0];
      expect(arcs(d)).toBe(2);
      // 半周の先は中心 (300, 300) をはさんだ反対側 (窓と図の大きさが同じなので座標はそのまま)
      expect(d).toMatch(/^M200,300 A100,100 0 0 0 400,300 A100,100 0 0 0 200,300/);
    });
    test(name + ': 違う向きは今までどおり弧 1 本', () => {
      const v = Jtd.wmfSvg(wmf([...WIN, [fn, arcArgs(300, 100, 100, 300)]]));
      const d = paths(v!.svg)[0];
      expect(arcs(d)).toBe(1);
    });
    test(name + ': 同じ向きで中心からの距離だけ違う点も全周', () => {
      const v = Jtd.wmfSvg(wmf([...WIN, [fn, arcArgs(300, 100, 300, 250)]]));
      expect(arcs(paths(v!.svg)[0])).toBe(2);
    });
  }
  test('上下を反転した写像 (窓の高さが負) でも全周', () => {
    const v = Jtd.wmfSvg(wmf([[0x020B, [0, 0]], [0x020C, [-1000 & 0xFFFF, 1000]], [0x0817, arcArgs(300, 100, 300, 100)]]));
    expect(arcs(paths(v!.svg)[0])).toBe(2);
  });
});
