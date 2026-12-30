// 【追加 0.12671】一太郎の図形の続き。見本は使わず、記録を合成して確かめる。
//   1 色の変わる塗り (模様 256) の向き: 長方形は左上の角から斜め、矢印は先端から、両矢印は中央から
//   2 形の輪郭の線種。「線なし」の印の線で、終わりの 6 バイトに線の並びがあるものは破線
//   3 図形の中の字の古い形 (2101・6904): 1B04 で挟まれた制御は字にしない
import { describe, expect, test } from 'vitest';
import { JtdFig } from '../../src/office-core/jtd/figure';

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


// 形 (600a) で、輪郭の後ろに指定の塊を持つもの。pts: 多角形の点、spec: 塊、style: 輪郭の線種
function graded(pts: number[][], spec: number[], style = 0) {
  const xs = pts.map(p => p[0]), ys = pts.map(p => p[1]), box = [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
  const poly = [0, 0, 0x06, 0x60, ...be16b(16 + pts.length * 8), style, 0, ...be16b(8), ...be32b(0x000000ff), ...be32b(pts.length), ...pts.flatMap(([x, y]) => [...be32b(x), ...be32b(y)])];
  const head = [0, 0, 0, 0, 0, 1, 0, 0, 20, 0, 0, 0, ...box.flatMap(be32b), ...be32b(0x00ffcc00), ...be32b(0x000000ff)];
  const first = 8 + head.length + 4, body = [...head, ...be16b(first), ...be16b(first + poly.length), ...poly, ...spec];
  return new Uint8Array([1, 0, 0x0a, 0x60, ...be16b(8 + body.length), ...be16b(2), ...body]);
}
const spec = (kind: number, len: number) => [...be16b(kind), ...be16b(len), ...Array<number>(len - 4).fill(0)];
const grad = (svg: string) => [/x1="([^"]+)" y1="([^"]+)" x2="([^"]+)" y2="([^"]+)"/.exec(svg)!.slice(1, 5).map(Number), [...svg.matchAll(/<stop offset="([^"]+)" stop-color="([^"]+)"/g)].map(m => [Number(m[1]), m[2]])];

describe('一太郎の図形の色の変わる塗りの向き', () => {
  test('長方形 (種類 2) は、左上の角から斜め', () => {
    const [at, stops] = grad(JtdFig.figures(graded([[0, 0], [1000, 0], [1000, 400], [0, 400]], spec(2, 40)))[0].svg);
    expect(at).toEqual([0, 0, 438.5, 438.5]);
    expect(stops).toEqual([[0, '#00ccff'], [1, '#ff0000']]);
  });
  // 下向きの矢印 (1 つ目の点が先端)
  const down = [[50, 200], [0, 150], [25, 150], [25, 0], [75, 0], [75, 150], [100, 150]];
  test('矢印 (種類 1) は、先端から向かいの辺へ', () => {
    expect(grad(JtdFig.figures(graded(down, spec(1, 32)))[0].svg)[0]).toEqual([50, 200, 50, 0]);
    const right = down.map(([x, y]) => [y, x]);
    expect(grad(JtdFig.figures(graded(right, spec(1, 32)))[0].svg)[0]).toEqual([200, 50, 0, 50]);
  });
  test('両矢印は、中央が塗りの色で、両端は地の色の 77%', () => {
    const both = [[50, 200], [0, 150], [25, 150], [25, 50], [0, 50], [50, 0], [100, 50], [75, 50], [75, 150], [100, 150]];
    const [at, stops] = grad(JtdFig.figures(graded(both, spec(1, 32)))[0].svg);
    expect(at).toEqual([50, 200, 50, 0]);
    expect(stops).toEqual([[0, '#c42f3b'], [0.5, '#00ccff'], [1, '#c42f3b']]);
  });
  test('両矢印の先が、辺の中ほどから幅の 6.6% ずれていても当てはまる', () => {
    const wide = [[30, 813], [132, 132], [132, 473], [335, 473], [335, 132], [436, 813], [335, 1495], [335, 1155], [132, 1155], [132, 1495], [30, 813]].map(([x, y]) => [x + 3, y]);
    const [at, stops] = grad(JtdFig.figures(graded([...wide, [0, 132], [467, 1627]], spec(1, 32)))[0].svg);
    expect((at as number[])[1]).toBe((at as number[])[3]);   // 左右の向き
    expect((stops as unknown[]).length).toBe(3);
  });
  test('頂点が上の三角は、左から右へ', () => {
    const [at, stops] = grad(JtdFig.figures(graded([[0, 200], [51, 0], [102, 200]], spec(1, 32)))[0].svg);
    expect(at).toEqual([-48, 200, 152, 200]);
    expect(stops).toEqual([[0, '#00ccff'], [1, '#ff0000']]);
  });
  test('先端が辺の中ほどに無い形と、指定の塊の無い形は、上から下のまま', () => {
    const tri = [[0, 200], [0, 0], [100, 200]];
    expect(JtdFig.figures(graded(tri, spec(1, 32)))[0].svg).toContain('x1="0" y1="0" x2="0" y2="1"');
    expect(JtdFig.figures(graded(down, []))[0].svg).toContain('x1="0" y1="0" x2="0" y2="1"');
  });
});

describe('一太郎の図形の線種', () => {
  test('形の輪郭の線種', () => {
    expect(JtdFig.figures(graded([[0, 0], [400, 0], [400, 200]], [], 2))[0].svg).toContain('stroke-dasharray="81.2 81.2"');
    expect(JtdFig.figures(graded([[0, 0], [400, 0], [400, 200]], []))[0].svg).not.toContain('stroke-dasharray');
  });
  // 線 (6001)。+6 の 0x80 は「線なし」。extra: 本体の後ろ
  const line = (extra: number[]) => new Uint8Array([1, 0, 0x01, 0x60, ...be16b(32 + extra.length), 0x80, 0, ...be16b(8), ...be32b(0x00ff0000), ...be16b(0), ...[0, 0, 400, 200].flatMap(be32b), ...extra]);
  test('「線なし」の印の線でも、終わりの 6 バイトに線の並びがあれば破線で引く', () => {
    expect(JtdFig.figures(line([0, 16, 0xcc, 0xcc, 0, 0]))[0].svg).toContain('stroke-dasharray="81.2 81.2 81.2 81.2 81.2 81.2 81.2 81.2"');
    expect(JtdFig.figures(line([]))[0]?.svg ?? '').not.toContain('<path');
    expect(JtdFig.figures(line([0, 16, 0, 0, 0, 0]))[0]?.svg ?? '').not.toContain('<path');
  });
});

describe('一太郎の図形の中の字の古い形', () => {
  // TEXT の形の欄 (+36) を 2101 にし、初めの行の字「あいう」の前の 4 字ぶんに当たるように、字の先頭 4 語を制御に置き換える
  test('2101 は、行の記録の字の大きさが書式より先。6905 は書式が先', () => {
    const size = (kind: number[]) => {
      const b = hex(TEXT); b[36] = kind[0]; b[37] = kind[1];
      b[96 + 14] = 0x01; b[96 + 15] = 0x36;   // 初めの行の記録の大きさ 310
      return /font-size="(\d+)"/.exec(JtdFig.figures(new Uint8Array([...hex(GROUP), ...b]))[0].svg)![1];
    };
    expect(size([0x21, 0x01])).toBe('310');
    expect(size([0x69, 0x05])).toBe('160');
  });
  test('1B04 で挟まれた 4 字ぶんは、字にしない', () => {
    const b = hex(TEXT); b[36] = 0x21; b[37] = 0x01;
    const at = b.length - 2 * 10;   // 字は 000D で始まる 10 語 (000D あいう 000D ABC 000D 000D)
    expect([b[at], b[at + 1], b[at + 2], b[at + 3]]).toEqual([0x00, 0x0d, 0x82, 0xa0]);
    const plain = JtdFig.figures(new Uint8Array([...hex(GROUP), ...b]))[0].svg;
    expect([...plain.matchAll(/<text [^>]*>([^<]*)</g)].map(m => m[1])).toEqual(['&#x3042;&#x3044;&#x3046;', '&#x41;&#x42;&#x43;']);
    b.set([0x1b, 0x04, 0x03, 0x02, 0x00, 0x01, 0x1b, 0x04], at);
    const svg = JtdFig.figures(new Uint8Array([...hex(GROUP), ...b]))[0].svg;
    expect([...svg.matchAll(/<text [^>]*>([^<]*)</g)].map(m => m[1])).toEqual(['&#x41;&#x42;&#x43;']);
  });
});
