// 【追加 0.12891】レイヤの一覧のくり返し・本文を持たない引出線・本体の後ろの TIFF。入力はこの中で組み立てる
import { describe, expect, test } from 'vitest';
import { CadPolyline, CadText, DczReader, ParseWarn } from '../../src/cad-engine/index';

const ROW = 32;
type Row = Uint8Array;
const row = (): Row => new Uint8Array(ROW);
const u32 = (r: Row, o: number, v: number) => { new DataView(r.buffer).setUint32(o, v >>> 0, true); return r; };
const f64 = (r: Row, x: number, y: number) => { const dv = new DataView(r.buffer); dv.setFloat64(16, x, true); dv.setFloat64(24, y, true); return r; };
const bytes = (r: Row, o: number, b: number[]) => { r.set(b, o); return r; };
// Shift_JIS (見本で使う字だけ)
const SJ: Record<string, number[]> = { 'テ': [0x83, 0x65], 'ス': [0x83, 0x58], 'ト': [0x83, 0x67], '図': [0x90, 0x7d], '面': [0x96, 0xca], '画': [0x89, 0xe6], '像': [0x91, 0x9c], '測': [0x91, 0xaa] };
const sj = (s: string) => { const out: number[] = []; for (const ch of s) out.push(...(SJ[ch] || [ch.charCodeAt(0)])); return out; };

/** 見出しの行 (種類・行数・色・線種・線幅・レイヤ・範囲の最小) と 2 行目 (番号・範囲の最大) */
let nextId = 1;
const head = (t: number, n: number, pen: number, layer: number, min: [number, number], max: [number, number], part = false): Row[] => [
  f64(bytes(u32(bytes(row(), 0, [t, 0, part ? 0x20 : 0, 0xc0]), 4, n), 8, [pen, 0, 1, 1, layer]), min[0], min[1]),
  f64(bytes(u32(row(), 4, nextId++), 12, [0xff, 0xff, 0xff, 0xff]), max[0], max[1])
];
const P = (t: number, x: number, y: number) => f64(bytes(row(), 0, [t]), x, y);
const line = (a: [number, number], b: [number, number], pen = 1, layer = 1, part = false) => head(0x81, 2, pen, layer, a, b, part);
const circle = (c: [number, number], r: number) => [...head(0x8a, 4, 2, 1, [c[0] - r, c[1] - r], [c[0] + r, c[1] + r]), P(0x8a, c[0], c[1]), P(0x8a, r, 0)];
const arc = (c: [number, number], r: number, a0: number, sw: number) => [...head(0x8b, 7, 1, 2, [c[0] - r, c[1] - r], [c[0] + r, c[1] + r]), P(0x8b, c[0], c[1]), P(0x8b, r, 0), P(0x8b, a0, sw), P(0x8b, 0, 0), P(0x8b, 0, 0)];
const pline = (closed: boolean, pts: [number, number][]) => [...head(closed ? 0x83 : 0x82, 2 + pts.length, 1, 1, [0, 0], [1, 1]), ...pts.map(p => P(closed ? 0x83 : 0x82, p[0], p[1]))];
/** 文字 (版 12 以降の形): 5〜8 行目の四隅、u32 5 の行に字の幅と高さ、書体名、本文 */
const text = (s: string, x: number, y: number, h: number, w: number) => {
  const rs: Row[] = [...head(0x8e, 17, 5, 2, [x, y], [x + w, y + h])];
  rs.push(bytes(u32(bytes(row(), 0, [0x8e]), 4, 0xffffffff), 0, [0x8e]));
  rs.push(bytes(row(), 0, [0x8e]), bytes(row(), 0, [0x8e]));
  rs.push(P(0x8e, x, y + h), P(0x8e, x + w, y + h), P(0x8e, x + w, y), P(0x8e, x, y));
  rs.push(bytes(row(), 0, [0x8e]), bytes(row(), 0, [0x8e]));
  rs.push(f64(u32(row(), 4, 5), h * 1.1, h), row(), row());
  rs.push(bytes(u32(row(), 4, 1), 8, [0x82, 0x6c, 0x82, 0x72]), row());
  rs.push(bytes(u32(bytes(row(), 0, [0x8e]), 4, 1), 8, sj(s)));
  return rs;
};
const layers = (names: string[]) => names.flatMap((n, k) => [bytes(u32(row(), 4, 3), 8, [k + 2, 0, 1, 1, 1]), bytes(u32(row(), 4, 2), 8, sj(n)), row()]);

/** 行を XOR して 0 を省き、先頭を付けてファイルにする */
const build = (rows: Row[], opts: { title?: string; decoy?: boolean; declare?: boolean; after?: number[]; palette?: number[][]; bg?: number[]; pzd?: boolean } = {}) => {
  const flat = new Uint8Array(rows.length * ROW);
  rows.forEach((r, i) => flat.set(r, i * ROW));
  const x = flat.slice();
  for (let i = flat.length - 1; i >= ROW; i--) x[i] = flat[i] ^ flat[i - ROW];
  const packed: number[] = [];
  for (let g = 0; g < x.length; g += 32) {
    const masks: number[] = [], data: number[] = [];
    for (let k = 0; k < 4; k++) {
      let m = 0;
      // DynaCAD は最初の 32 バイトを省かずに書く (本体の始まりの目印になる)
      for (let b = 0; b < 8; b++) { const v = x[g + k * 8 + b]; if (v || g === 0) { m |= 1 << b; data.push(v); } }
      masks.push(m);
    }
    packed.push(...masks, ...data);
  }
  const headBytes = [...Array.from('DynaCAD16 Ver.0.00\r\n').map(c => c.charCodeAt(0)), 0x1a, 0, opts.pzd ? 2 : 1, 0, 0, 0, ...sj(opts.title || 'テスト図面'), 0];
  const pad = new Array(0x500).fill(0);
  // ペンの色の表 (黒・赤・緑・青 …)
  const pens = [0, 0, 0, 0, 0, 0xff, 0, 0, 0, 0, 0xff, 0, 0, 0, 0, 0xff, 0, 0xff, 0xff, 0, 0, 0xff, 0, 0xff, 0, 0, 0xff, 0xff, 0, 0xff, 0xff, 0xff];
  pad.splice(0x440, pens.length, ...pens);
  // 誤った候補: FF × 32 + 00000000 03000000 の後にでたらめな中身
  const decoy = opts.decoy ? [...new Array(40).fill(0xff), 0, 0, 0, 0, 3, 0, 0, 0, ...new Array(64).fill(0).map((_, i) => (i * 37 + 11) & 0xff)] : [];
  // 【追加 0.1343】declare: 初期行の 154 バイト前 (版 16) に戻した後の大きさを書き、本体の後ろに 10 バイト空けて「画面設定1」、さらにでたらめな続き
  if (opts.declare) { const at = pad.length - 154 + 36, L = rows.length * ROW; pad.splice(at, 4, L & 0xff, (L >> 8) & 0xff, (L >> 16) & 0xff, L >>> 24); }
  const tail = opts.declare ? [...new Array(10).fill(0), 0x89, 0xe6, 0x96, 0xca, 0x90, 0xdd, 0x92, 0xe8, 0x31, 0, ...new Array(96).fill(0).map((_, i) => (i * 53 + 7) & 0xff)] : [];
  // 【追加 0.1676】色の表 (77 BB BB 00、256 色、66 BB CC 00、FF 55 88 00、背景、?、77 BB BB 00)
  const pal = opts.palette ? [0x77, 0xbb, 0xbb, 0, ...Array.from({ length: 256 }, (_, k) => [...(opts.palette![k] || [0, 0, 0]), 0]).flat(),
    0x66, 0xbb, 0xcc, 0, 0xff, 0x55, 0x88, 0, ...(opts.bg || [0, 0, 0]), 0, 0, 0, 0, 0, 0x77, 0xbb, 0xbb, 0] : [];
  const out = new Uint8Array([...headBytes, ...pad, ...pal, ...decoy, ...new Array(32).fill(0xff), ...packed, ...tail, ...(opts.after || [])]);
  return out.buffer;
};

const doc1 = () => {
  nextId = 1;
  const rows: Row[] = [
    ...layers(['テスト', '図面']),
    ...line([0, 0], [100, 0], 2, 1),
    ...circle([50, 50], 10),
    ...arc([0, 0], 20, 30, 60),
    ...pline(true, [[0, 0], [10, 0], [10, 10]]),
    ...text('ABC', 5, 5, 3, 9),
    // 部品の配置 (部品 1 を (200, 100) に、90° 回して 2 倍)
    ...head(0x10, 7, 1, 1, [190, 90], [210, 110]), bytes(u32(P(0x10, 200, 100), 4, 1), 0, [0x10]), P(0x10, 2, 2), P(0x10, 90, 0), P(0x10, 0, -2), P(0x10, 2, 0),
    // 部品の中身 (2 バイト目 0x20) と部品の表 (範囲・基点・…・縮尺)
    ...line([1, 1], [6, 1], 3, 1, true),
    f64(row(), 0, 0), f64(u32(row(), 4, 2), 10, 10), f64(row(), 1, 1), f64(row(), 0, 90), f64(row(), 1, 1), f64(row(), 1, 1), bytes(row(), 8, sj('1:1')),
  ];
  return rows;
};

describe('レイヤの一覧 (0.12891)', () => {
  test('組の中で同じ名前があっても、並び全体のくり返しで組を決める', () => {
    nextId = 1;
    const one = ['A', 'B', 'A', 'C'];
    const doc = DczReader.parse(build([...layers([...one, ...one]), ...line([0, 0], [100, 0])])) as any;
    expect(doc._dcz.layers).toEqual(one);
  });
  test('1 組だけで名前が重なる一覧は、全部読む', () => {
    nextId = 1;
    const one = ['A', 'B', 'A'];
    const doc = DczReader.parse(build([...layers(one), ...line([0, 0], [100, 0])])) as any;
    expect(doc._dcz.layers).toEqual(one);
  });
});

// 【追加 0.12941】
test('ペン 0 のレイヤは、ペン 1 の色でなく既定の色にする', () => {
  nextId = 1;
  const doc = DczReader.parse(build([bytes(u32(row(), 4, 3), 8, [0, 0, 1, 1, 1]), bytes(u32(row(), 4, 2), 8, sj('A')), row(), ...line([0, 0], [100, 0], 0, 1)])) as any;
  const layer = Object.values(doc._layers).find((l: any) => l.name === '1 A') as any;
  expect(layer.color.aciIndex).toBe(7);
});

test('本文を持たない引出線は、線だけを描く', () => {
  nextId = 1;
  ParseWarn.reset();
  const none = bytes(u32(u32(bytes(row(), 0, [0xa5]), 4, 4), 8, 6), 12, [0, 0, 4, 0]);
  const leader = [...head(0xa5, 12, 1, 1, [-150, -50], [-96, -27]), P(0xa5, 0, 0), P(0xa5, -96, -27), P(0xa5, 0, 0),
    bytes(u32(P(0xa5, -150, -50), 4, 3), 0, [0xa5]), P(0xa5, -130, -27), P(0xa5, -97, -27), none, row(), row(), row()];
  const doc = DczReader.parse(build([...layers(['テスト']), ...line([0, 0], [100, 0]), ...leader]));
  expect(doc._entities.some(e => e instanceof CadPolyline)).toBe(true);
  expect(doc._entities.some(e => e instanceof CadText)).toBe(false);
});

test('本体の後ろの TIFF を、JPEG と同じ番号の列に数える', () => {
  const le16 = (v: number) => [v & 255, v >> 8 & 255];
  const le32 = (v: number) => [...le16(v & 0xffff), ...le16(v >>> 16)];
  // 画素 4 バイト (8 から) の後ろに IFD: StripOffsets = 8、StripByteCounts = 4
  const tif = [0x49, 0x49, 0x2a, 0, ...le32(12), 1, 2, 3, 4, ...le16(2), ...le16(273), ...le16(4), ...le32(1), ...le32(8), ...le16(279), ...le16(4), ...le32(1), ...le32(4), ...le32(0)];
  const jpg = [0xff, 0xd8, 0xff, 0xe0, 1, 2, 0xff, 0xd9];
  const got = DczReader.images(Uint8Array.from([0, 0, ...tif, 0, 0, 0, 0, 0, 0, ...jpg]), 0);
  expect(got.map(a => [a[0], a.length])).toEqual([[0x49, tif.length], [0xff, jpg.length]]);
});
