// @vitest-environment happy-dom
// 【追加 0.1342】DynaCAD の図面 (.dcz) の読み取り (DczReader)
//   見本はここで作る (作者の手元の見本ファイルはリポジトリに入れない)。作り: 先頭の署名・題名、0xFF の並び、
//   32 バイトの行を 1 つ前の行と XOR して 0 を省いた本体 (src/cad-engine/dcz の先頭の注釈)
import { describe, expect, test } from 'vitest';
import { CadArc, CadCircle, CadLine, CadPolyline, CadText, DczReader, ParseWarn } from '../../src/cad-engine/index';
import { FileTypeConfig } from '../../src/app/delivery/file-kinds';
import { FormatId } from '../../src/app/delivery/format-id';

const ROW = 32;
type Row = Uint8Array;
const row = (): Row => new Uint8Array(ROW);
const u32 = (r: Row, o: number, v: number) => { new DataView(r.buffer).setUint32(o, v >>> 0, true); return r; };
const f64 = (r: Row, x: number, y: number) => { const dv = new DataView(r.buffer); dv.setFloat64(16, x, true); dv.setFloat64(24, y, true); return r; };
const bytes = (r: Row, o: number, b: number[]) => { r.set(b, o); return r; };
// Shift_JIS (見本で使う字だけ)
const SJ: Record<string, number[]> = { 'テ': [0x83, 0x65], 'ス': [0x83, 0x58], 'ト': [0x83, 0x67], '図': [0x90, 0x7d], '面': [0x96, 0xca], '画': [0x89, 0xe6], '像': [0x91, 0x9c] };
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
const build = (rows: Row[], opts: { title?: string; decoy?: boolean; declare?: boolean; after?: number[] } = {}) => {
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
  const headBytes = [...Array.from('DynaCAD16 Ver.0.00\r\n').map(c => c.charCodeAt(0)), 0x1a, 0, 1, 0, 0, 0, ...sj(opts.title || 'テスト図面'), 0];
  const pad = new Array(0x500).fill(0);
  // ペンの色の表 (黒・赤・緑・青 …)
  const pens = [0, 0, 0, 0, 0, 0xff, 0, 0, 0, 0, 0xff, 0, 0, 0, 0, 0xff, 0, 0xff, 0xff, 0, 0, 0xff, 0, 0xff, 0, 0, 0xff, 0xff, 0, 0xff, 0xff, 0xff];
  pad.splice(0x440, pens.length, ...pens);
  // 誤った候補: FF × 32 + 00000000 03000000 の後にでたらめな中身
  const decoy = opts.decoy ? [...new Array(40).fill(0xff), 0, 0, 0, 0, 3, 0, 0, 0, ...new Array(64).fill(0).map((_, i) => (i * 37 + 11) & 0xff)] : [];
  // 【追加 0.1343】declare: 初期行の 154 バイト前 (版 16) に戻した後の大きさを書き、本体の後ろに 10 バイト空けて「画面設定1」、さらにでたらめな続き
  if (opts.declare) { const at = pad.length - 154 + 36, L = rows.length * ROW; pad.splice(at, 4, L & 0xff, (L >> 8) & 0xff, (L >> 16) & 0xff, L >>> 24); }
  const tail = opts.declare ? [...new Array(10).fill(0), 0x89, 0xe6, 0x96, 0xca, 0x90, 0xdd, 0x92, 0xe8, 0x31, 0, ...new Array(96).fill(0).map((_, i) => (i * 53 + 7) & 0xff)] : [];
  const out = new Uint8Array([...headBytes, ...pad, ...decoy, ...new Array(32).fill(0xff), ...packed, ...tail, ...(opts.after || [])]);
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

describe('DczReader', () => {
  test('先頭の署名と題名を読み、形式の表・拡張子に載る', () => {
    const u8 = new Uint8Array(build(doc1()));
    expect(DczReader.isDcz(u8)).toBe(true);
    expect(DczReader.header(u8)).toEqual({ version: '16', title: 'テスト図面' });
    expect(DczReader.isDcz(new TextEncoder().encode('DynaCADX Ver.0.00\r\n' + ' '.repeat(40)))).toBe(false);
    expect(FileTypeConfig.cad.exts).toContain('dcz');
    expect(FormatId.sniff(u8, 'dcz')).toEqual({ key: 'dcz' });
  });

  test('0 の省略と行の XOR を戻すと元の行になる', () => {
    const rows = doc1();
    const u8 = new Uint8Array(build(rows));
    const c = DczReader.candidates(u8);
    expect(c.length).toBe(1);
    const { data, truncated } = DczReader.unpack(u8, c[0], 1 << 20);
    expect(truncated).toBe(false);
    expect(data.length).toBe(rows.length * ROW);
    rows.forEach((r, i) => expect(Array.from(data.subarray(i * ROW, i * ROW + ROW))).toEqual(Array.from(r)));
    // 上限で打ち切る
    expect(DczReader.unpack(u8, c[0], ROW * 4).truncated).toBe(true);
  });

  test('線・円・円弧・折れ線・文字・部品の配置を図形にする', () => {
    ParseWarn.reset();
    const doc = DczReader.parse(build(doc1()));
    expect(ParseWarn.count).toBe(0);
    const ents = doc._entities;
    const lines = ents.filter(e => e instanceof CadLine) as CadLine[];
    expect(lines.length).toBe(2);   // 図面の線と、部品の中の線を配置したもの (部品の中身そのものは描かない)
    expect([lines[0].start().x, lines[0].end().x]).toEqual([0, 100]);
    // 部品: 基点 (1,1) からの (0,0)〜(5,0) を、行列 [[0,-2],[2,0]] で回して (200,100) へ
    const ins = lines[1];
    expect(ins.start().x).toBeCloseTo(200); expect(ins.start().y).toBeCloseTo(100);
    expect(ins.end().x).toBeCloseTo(200); expect(ins.end().y).toBeCloseTo(110);
    const c = ents.find(e => e instanceof CadCircle) as CadCircle;
    expect(c.radius()).toBe(10);
    const a = ents.find(e => e instanceof CadArc) as CadArc;
    expect([a.startAngle(), a.endAngle()]).toEqual([30, 90]);
    const pl = ents.find(e => e instanceof CadPolyline) as CadPolyline;
    expect(pl.closed()).toBe(true);
    const t = ents.find(e => e instanceof CadText) as CadText;
    expect(t.text()).toBe('ABC');
    expect(t.h).toBe(3);
    expect(t.fitW).toBe(9);
    expect(t.position().y).toBeCloseTo(5);
    // レイヤは番号と名前、色はペンの表 (2 = 赤)
    expect(Object.keys(doc.layers())).toEqual(['1 テスト', '2 図面']);
    expect(lines[0].properties().layerName).toBe('1 テスト');
    expect([lines[0].properties().color.r, lines[0].properties().color.g, lines[0].properties().color.b]).toEqual([255, 0, 0]);
    expect(doc._dcz?.version).toBe('16');
    expect(doc._dcz?.insertsDrawn).toBe(1);
  });

  test('始まりの候補が 2 つ以上あれば、座標のまともな方を選ぶ', () => {
    ParseWarn.reset();
    const u8 = new Uint8Array(build(doc1(), { decoy: true }));
    expect(DczReader.candidates(u8).length).toBe(2);
    const doc = DczReader.parse(u8.buffer);
    expect(doc._entities.some(e => e instanceof CadCircle)).toBe(true);
  });

  test('DynaCAD でないもの・本体の無いものは形式の誤りにする', () => {
    expect(() => DczReader.parse(new TextEncoder().encode('ABCDEFGH'.repeat(8)).buffer)).toThrow(/DynaCAD/);
    const noBody = new TextEncoder().encode('DynaCAD16 Ver.0.00\r\n\x1a' + '\0'.repeat(200));
    expect(() => DczReader.parse(noBody.buffer)).toThrow(/本体/);
  });
});

// 【追加 0.1343】表示しない記録 (3 バイト目 0x88)・終わりの印の行 (2 バイト目 1)・図面の後ろの索引から先
describe('DczReader 0.1343', () => {
  const cls = (rs: Row[], c: number) => { rs[0][3] = c; return rs; };
  test('3 バイト目 0x88 の記録は描かず、数だけ数える', () => {
    nextId = 1;
    ParseWarn.reset();
    const rows = [...layers(['テスト']), ...line([0, 0], [100, 0]), ...cls(line([0, 0], [0, 100]), 0x88), ...cls(circle([5, 5], 3), 0x88)];
    const doc = DczReader.parse(build(rows));
    expect(doc._entities.length).toBe(1);
    expect(doc._dcz?.hidden).toBe(2);
  });

  test('2 バイト目 1 の折れ線は最後の行 (終わりの印) を頂点にしない', () => {
    nextId = 1;
    ParseWarn.reset();
    const pl = pline(false, [[0, 0], [10, 0], [10, 10]]);
    pl[0][2] = 1;
    u32(pl[0], 4, pl.length + 1);
    pl.push(bytes(row(), 0, [0x82]));   // 終わりの印: 種類だけで残りは 0
    const doc = DczReader.parse(build([...layers(['テスト']), ...pl]));
    const p = doc._entities.find(e => e instanceof CadPolyline) as CadPolyline;
    expect(p.vertices().length).toBe(3);
  });

  test('図面の後ろの索引 (u32 0 の後に 00 02 00 00 の行) から先は描かない', () => {
    nextId = 1;
    ParseWarn.reset();
    const idx = [u32(row(), 4, 4), ...[0, 1, 2, 3].map(k => u32(u32(bytes(row(), 0, [0, 2]), 4, k * 2), 8, 2))];
    const rows = [...layers(['テスト']), ...line([0, 0], [100, 0]), ...idx, ...line([5000, 5000], [6000, 6000]), ...circle([9000, 0], 50)];
    const doc = DczReader.parse(build(rows));
    expect(doc._entities.length).toBe(1);
    expect(doc._dcz?.extraRows).toBe(idx.length + 2 + 4);
  });
});

// 【追加 0.1343】線種の表 (1 件 0x157 バイト。名前の 0x58 前に件数、0x54 前から長さ (0.1 mm)、4 前にビットの並び)
test('DczReader.lineTypes: 線種の表から破線・1 点長鎖線の長さ (mm) を読む', () => {
  const u8 = new Uint8Array(0x1000), dv = new DataView(u8.buffer);
  const e0 = 0x600;
  dv.setUint32(e0 - 0x58, 2, true);
  const put = (e: number, name: number[], segs: number[]) => { segs.forEach((v, j) => dv.setFloat64(e - 0x54 + j * 8, v, true)); u8.set([0xe0, 0xff, 0xe0, 0xff], e - 4); u8.set(name, e); };
  put(e0, [0x94, 0x6a, 0x90, 0xfc], [60, 15]);
  put(e0 + 0x157, [0x31, 0x93, 0x5f, 0x92, 0xb7, 0x8d, 0xbd, 0x90, 0xfc], [120, 15, 2.5, 15]);
  const lt = DczReader.lineTypes(u8, u8.length);
  expect(lt.names).toEqual({ 2: '破線', 3: '1点長鎖線' });
  expect(lt.patterns.DCZ_2).toEqual([6, -1.5]);
  expect(lt.patterns.DCZ_3).toEqual([12, -1.5, 0.25, -1.5]);
  expect(DczReader.lineTypes(new Uint8Array(0x800), 0x800).names).toEqual({});
});

// 【追加 0.1343】書いてある大きさまでだけ戻す (後ろの設定・画像を図形として読まない)
test('DczReader: 書いてある大きさまで戻し、後ろの「画面設定」を確かめる', () => {
  ParseWarn.reset();
  const rows = doc1();
  const doc = DczReader.parse(build(rows, { declare: true }));
  expect(doc._dcz?.declared).toBe(rows.length * ROW);
  expect(doc._dcz?.rows).toBe(rows.length);
  expect(doc._dcz?.settings).toBe(true);
  expect(ParseWarn.count, ParseWarn.samples.join(' | ')).toBe(0);
  const old = DczReader.parse(build(rows));
  expect(old._dcz?.declared).toBe(0);
});

test('DczReader: 画像の枠 (0x97) と名前 (0x9b) を読み、本体の後ろの JPEG を同梱の画像にする', () => {
  nextId = 1;
  const att = sj('$$ATRU$$1$$JPEG$$画像$$a.JPG');
  const frame = [...head(0x97, 7, 1, 1, [10, 20], [50, 80]),
    u32(u32(P(0x97, 10, 20), 4, 4), 8, 1), P(0x97, 50, 20), P(0x97, 50, 80), P(0x97, 10, 80), bytes(row(), 0, [0x97, 0x80])];
  const name = [...head(0x9b, 5, 0, 0, [0, 0], [0, 0]), bytes(u32(bytes(row(), 0, [0x9b]), 4, 0x20), 8, sj('DCAD3C00')),
    bytes(u32(bytes(row(), 0, [0x9b]), 4, 2), 8, att.slice(0, 24)), bytes(bytes(row(), 0, [0x9b]), 8, att.slice(24))];
  const rows = [...layers(['テスト']), ...line([0, 0], [100, 0]), ...frame, ...name];
  const jpeg = [0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 0xff, 0xd9];
  const doc = DczReader.parse(build(rows, { declare: true, after: [5, 6, ...jpeg, ...new Array(12).fill(0)] }));
  expect(doc._dcz?.images).toBe(1);
  const r = doc._sxfRasters || [];
  expect(r.length).toBe(1);
  expect(r[0].file).toBe('a.JPG');
  expect(Array.from(r[0].data || [])).toEqual(jpeg);
  const frameEnt = doc.entities().find(e => e instanceof CadPolyline && e.properties().rasterIdx === 0) as CadPolyline;
  // 1 点目 = 左下、2 点目 = 左上、3 点目 = 右上 (描く側の決まり)
  expect(frameEnt.vertices().slice(0, 3).map(v => [v.point.x, v.point.y])).toEqual([[10, 20], [10, 80], [50, 80]]);
});
