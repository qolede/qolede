// @vitest-environment happy-dom
// 【追加 0.1342】DynaCAD の図面 (.dcz) の読み取り (DczReader)
//   見本はここで作る (作者の手元の見本ファイルはリポジトリに入れない)。作り: 先頭の署名・題名、0xFF の並び、
//   32 バイトの行を 1 つ前の行と XOR して 0 を省いた本体 (src/cad-engine/dcz/reader の先頭の注釈)
import { describe, expect, test } from 'vitest';
import { CadArc, CadCircle, CadEllipse, CadHatch, CadLine, CadPolyline, CadText, CadWipeout, DczReader, EntityProperties, ParseWarn, Point2D } from '../../src/cad-engine/index';
import * as Ref from './ref/dcz-ts';
import { FileTypeConfig } from '../../src/app/delivery/file-kinds';
import { FormatId } from '../../src/app/delivery/format-id';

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
    // レイヤは番号と名前、色はペンの表 (2 = 赤)。【変更 0.1362】レイヤの区分の表が無いので、図形はレイヤ無し (12 バイト目はレイヤではない)
    expect(Object.keys(doc.layers())).toEqual(['1 テスト', '2 図面', '(レイヤ無し)']);
    expect(lines[0].properties().layerName).toBe('(レイヤ無し)');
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

// 【追加 0.1676】色の表 (256 色) と背景。ペン n は表の n − 1 番目で、17 番より後も表のとおり
test('DczReader: 色の表 (77 BB BB 00 の後の 256 色) でペンの色を決め、背景の色を読む', () => {
  nextId = 1;
  ParseWarn.reset();
  // AutoCAD の色番号の並び (1 = 赤、2 = 黄、…、5 = 青) と、ペン 18 だけ橙
  const table = [[255, 0, 0], [255, 255, 0], [0, 255, 0], [0, 255, 255], [0, 0, 255], [255, 0, 255], [255, 255, 255]];
  table[17] = [255, 136, 0];
  const rows = [...layers(['テスト']), ...line([0, 0], [100, 0], 5), ...line([0, 10], [100, 10], 2), ...line([0, 20], [100, 20], 18), ...line([0, 30], [100, 30], 7)];
  const doc = DczReader.parse(build(rows, { palette: table, bg: [255, 255, 238] }));
  const rgb = (e: CadLine) => { const c = e.properties().color; return [c.r, c.g, c.b]; };
  const ls = doc._entities.filter(e => e instanceof CadLine) as CadLine[];
  expect(rgb(ls[0])).toEqual([0, 0, 255]);       // ペン 5 = 青 (0.1675 までは古い表の 5 番目)
  expect(rgb(ls[1])).toEqual([255, 255, 0]);     // ペン 2 = 黄 (古い表の赤より色の表が先)
  expect(rgb(ls[2])).toEqual([255, 136, 0]);     // ペン 18 (0.1675 までは 16 で割った余りの 2 番目)
  expect(rgb(ls[3])).toEqual([255, 255, 255]);   // 用紙の色が分かる時は白も表のまま
  expect(doc._dcz?.background).toBe('#ffffee');
  expect(DczReader.palette(new Uint8Array(build(rows)), 1 << 20)).toBeNull();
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

describe('DczReader 0.1362', () => {
  /** レイヤの区分の表: 見出し (u32 0、行数、図形の行の合計) と「0、始まり、行数、レイヤの番号」の行 */
  const sections = (parts: [number, number][]) => {
    const rs: Row[] = [u32(u32(row(), 4, parts.length + 1), 8, parts.reduce((a, p) => a + p[1], 0))];
    let st = 0;
    for (const [ly, cnt] of parts) { rs.push(u32(u32(u32(row(), 4, st), 8, cnt), 12, ly)); st += cnt; }
    return rs;
  };
  test('レイヤの区分の表で図形のレイヤを決め、15 バイト目の最上位ビットが 0 のレイヤ (DEFPOINTS など) は表示しない', () => {
    nextId = 1;
    const lay = layers(['テスト', '図面', 'DEF']);
    lay[6][15] = 0x60;   // 3 つ目のレイヤ: 表示しない
    for (const k of [0, 3]) lay[k][15] = 0xe0;
    const rows: Row[] = [...lay, ...sections([[1, 2], [3, 4]]), ...line([0, 0], [100, 0], 1, 5), ...line([-500, -105], [-200, 105], 1, 5), ...line([300, -105], [600, 105], 1, 5)];
    ParseWarn.reset();
    const doc = DczReader.parse(build(rows));
    expect(ParseWarn.count).toBe(0);
    const ls = doc._entities as CadLine[];
    expect(ls.map(l => l.properties().layerName)).toEqual(['1 テスト', '3 DEF', '3 DEF']);
    expect(doc.layers()['1 テスト'].visible).toBe(true);
    expect(doc.layers()['3 DEF'].visible).toBe(false);
    expect(doc._dcz?.hiddenLayers).toBe(2);
    // 全体の範囲には表示しないレイヤの線を入れない
    const b = doc.bounds();
    expect([b.minX, b.maxX, b.minY, b.maxY]).toEqual([0, 100, 0, 0]);
  });

  test('CadArc.bounds は円弧の通る範囲だけ (円全体ではない)', () => {
    const pr = EntityProperties.defaults();
    const b = new CadArc(new Point2D(8000, 600), 8000, 184, 186, pr).bounds();
    expect(b.maxX).toBeLessThan(100);
    expect(b.minX).toBeCloseTo(8000 - 8000 * Math.cos(4 * Math.PI / 180), 6);   // 180° を通らない: 端の点 (184°)
    const q = new CadArc(new Point2D(0, 0), 10, 350, 100, pr).bounds();   // 0° と 90° を通る
    expect([q.maxX, q.maxY]).toEqual([10, 10]);
    expect(q.minX).toBeCloseTo(10 * Math.cos(100 * Math.PI / 180), 9);
    const cw = new CadArc(new Point2D(0, 0), 10, 100, 350, pr, true).bounds();   // 時計回りの 100° → 350° は同じ弧
    expect([cw.maxX, cw.maxY]).toEqual([10, 10]);
    const full = new CadArc(new Point2D(0, 0), 10, 30, 30, pr).bounds();
    expect([full.minX, full.maxX]).toEqual([-10, 10]);
  });

  test('本体の後ろの WMF (Excel の表など) を画像 (0x97) と貼り付けた物 (0x96) の中身にする', () => {
    nextId = 1;
    const frame = (t: number, idx: number) => [...head(t, 6, 0, 1, [0, 0], [100, 30]), u32(u32(P(t, 0, 0), 4, 4), 8, idx), P(t, 100, 0), P(t, 100, 30), P(t, 0, 30)];
    const rows: Row[] = [...layers(['テスト']), ...line([0, 0], [100, 0]), ...frame(0x97, 2), ...frame(0x96, 1)];   // 【変更 0.3351】0x96 の番号は物の並びの順 (頭の番号 7 の物は 1 番目)
    // 最小の WMF (見出し 18 バイト + 終わりの記録 6 バイト)
    const wmf = (tag: number) => [1, 0, 9, 0, 0, 3, 12, 0, 0, 0, 0, 0, 3, 0, 0, 0, 0, 0, 3, 0, 0, 0, 0, tag];
    const le = (v: number) => [v & 0xff, (v >> 8) & 0xff, (v >> 16) & 0xff, v >>> 24];
    const after = [
      ...le(0), ...le(8), ...le(1000), ...le(300), 0, 0, 0, 0, ...wmf(1),
      ...le(0), ...le(8), ...le(2000), ...le(600), 0, 0, 0, 0, ...wmf(2),
      // OLE の物 7: 頭 (01 80 00 01、u16 0、u16 番号) + 複合文書 + 見た目の WMF (u32 2、u32 0、幅、高さ、4 バイト)
      0x01, 0x80, 0x00, 0x01, 0, 0, 7, 0, ...new Array(16).fill(0), 0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, ...new Array(24).fill(0),
      ...le(2), ...le(0), ...le(3000), ...le(900), 0, 0, 0, 0, ...wmf(3),
    ];
    ParseWarn.reset();
    const doc = DczReader.parse(build(rows, { declare: true, after }));
    expect(ParseWarn.count).toBe(0);
    const rs = doc._sxfRasters || [];
    expect(rs.length).toBe(2);
    const dv = (u: Uint8Array) => new DataView(u.buffer, u.byteOffset);
    const a = rs[0].data as Uint8Array, o = rs[1].data as Uint8Array;
    expect(new TextDecoder().decode(a.subarray(0, 8))).toBe('METAFILE');
    expect([dv(a).getUint32(32, true), dv(a).getUint32(36, true), dv(a).getUint32(40, true), a[a.length - 1]]).toEqual([8, 2000, 600, 2]);   // 2 枚目
    expect([dv(o).getUint32(36, true), dv(o).getUint32(40, true), o[o.length - 1]]).toEqual([3000, 900, 3]);   // OLE の物 (頭の番号 7、並びの 1 番目)
    expect(rs[1].name).toBe('貼り付けた物1');
  });
});

// 【追加 0.1371】20 回目のコード全体レビュー
describe('DczReader 0.1371', () => {
  /** 部品の表の 7 行 (1 行目の 4・8 バイト目 = 中身の始まりと行数、2 行目の 4 バイト目 = 配置の数) */
  const table = (min: [number, number], max: [number, number], base: [number, number], start: number, nRows: number, refs: number): Row[] => [
    f64(u32(u32(row(), 4, start), 8, nRows), min[0], min[1]), f64(u32(row(), 4, refs), max[0], max[1]), f64(row(), base[0], base[1]),
    f64(row(), 0, 90), f64(row(), 1, 1), f64(row(), 1, 1), bytes(row(), 8, sj('1:1'))
  ];
  const insert = (k: number, at: [number, number], m = [1, 0, 0, 1]) => [...head(0x10, 7, 1, 1, [at[0] - 5, at[1] - 5], [at[0] + 5, at[1] + 5]), bytes(u32(P(0x10, at[0], at[1]), 4, k), 0, [0x10]), P(0x10, 1, 1), P(0x10, 0, 0), P(0x10, m[0], m[1]), P(0x10, m[2], m[3])];

  test('版 7 の部品の中身を、部品の表の始まりと行数で振り分ける (範囲の同じ部品・範囲から少しはみ出す中身)', () => {
    nextId = 1;
    ParseWarn.reset();
    // 部品 1 と 2 は範囲が同じ (0,0)〜(10,10)。部品 2 の線は範囲から 0.02 はみ出す
    const rows: Row[] = [
      ...layers(['テスト']), ...line([0, 50], [1, 50]),
      ...insert(1, [100, 0]), ...insert(2, [200, 0]),
      ...table([0, 0], [10, 10], [0, 0], 0, 2, 1), ...table([0, 0], [10, 10], [0, 0], 2, 4, 1),
      ...line([1, 1], [9, 1], 1, 1, true),
      ...line([1, 2], [10.02, 2], 1, 1, true), ...line([1, 3], [9, 3], 1, 1, true),
    ];
    const doc = DczReader.parse(build(rows));
    expect(ParseWarn.count).toBe(0);
    expect(doc._dcz?.insertsDrawn).toBe(2);
    const ls = (doc._entities as CadLine[]).filter(e => e instanceof CadLine).map(l => [l.start().x, l.start().y]);
    expect(ls).toEqual([[0, 50], [101, 1], [201, 2], [201, 3]]);
  });

  test('0x8c の楕円 (中心・長軸の半分・傾き・向き) を描く', () => {
    nextId = 1;
    ParseWarn.reset();
    const ell = [...head(0x8c, 5, 1, 1, [-5, -2.5], [5, 2.5]), P(0x8c, 0, 0), P(0x8c, 5, 0), P(0x8c, 30, 90)];
    const doc = DczReader.parse(build([...layers(['テスト']), ...line([0, 0], [100, 0]), ...ell]));
    const e = doc._entities.find(x => x instanceof CadEllipse) as CadEllipse;
    expect(e).toBeTruthy();
    expect(e.majorAxisEndpoint().x).toBeCloseTo(0); expect(e.majorAxisEndpoint().y).toBeCloseTo(5);
    expect(e.minorRatio()).toBeCloseTo(0.5);
    expect(doc._dcz?.counts['楕円']).toBe(1);
  });

  test('裏返して置いた部品の円弧は、写した両端の間を描く', () => {
    nextId = 1;
    ParseWarn.reset();
    const arcPart = [...head(0x8b, 7, 1, 2, [-10, -10], [10, 10], true), P(0x8b, 0, 0), P(0x8b, 10, 0), P(0x8b, 0, 90), P(0x8b, 0, 0), P(0x8b, 0, 0)];
    const rows: Row[] = [
      ...layers(['テスト']), ...line([0, 0], [1, 0]),
      ...insert(1, [100, 0], [-1, 0, 0, 1]),   // 左右に裏返す
      ...table([-10, -10], [10, 10], [0, 0], 0, 7, 1), ...arcPart,
    ];
    const doc = DczReader.parse(build(rows));
    const a = doc._entities.find(x => x instanceof CadArc) as CadArc;
    // 0°〜90° (右上の 4 分の 1) を左右に裏返すと 90°〜180° (左上)
    expect(a.startAngle()).toBeCloseTo(90); expect(a.endAngle()).toBeCloseTo(180);
    expect(a.center().x).toBeCloseTo(100);
  });

  // 【追加 0.6212】部品の中身の塊 (名前の行・区分の表・区分・中身) が表のすぐ後に並び、表の始まりと行数は名前の行から数える
  /** 名前の行 (u32 0・1)、区分の表の頭 (0、2、中身の行数)、区分 (0、0、行数、レイヤ 1) */
  const block = (content: Row[]): Row[] => [bytes(u32(row(), 4, 1), 8, sj('P')), u32(u32(row(), 4, 2), 8, content.length), u32(u32(row(), 8, content.length), 12, 1), ...content];
  const xs = (doc: ReturnType<typeof DczReader.parse>) => (doc._entities as CadLine[]).filter(e => e instanceof CadLine).map(l => [l.start().x, l.start().y]);

  test('配置の無い図面では、部品の表の行数とちょうど合う区分の表の後も図面の本体として描く', () => {
    nextId = 1;
    ParseWarn.reset();
    const body = [...line([0, 60], [5, 60]), ...line([0, 70], [5, 70])];
    const rows: Row[] = [
      ...layers(['テスト', '図面']),
      ...table([0, 0], [100, 100], [0, 0], 0, 2 + 2 + body.length, 0),
      // 名前の行、区分の表の頭 (0、3、中身の行数)、区分 2 つ、中身 (印なし)
      bytes(u32(row(), 4, 1), 8, sj('P')), u32(u32(row(), 4, 3), 8, body.length), u32(u32(row(), 8, 2), 12, 1), u32(u32(u32(row(), 4, 2), 8, 2), 12, 2), ...body,
    ];
    const doc = DczReader.parse(build(rows));
    expect(xs(doc).sort((a, b) => a[1] - b[1])).toEqual([[0, 60], [0, 70]]);
  });

  test('配置される部品は、区分が 2 つ以上でも表の行数とちょうど合えば部品の中身にする', () => {
    nextId = 1;
    ParseWarn.reset();
    const body = [...line([1, 1], [5, 1])];
    const rows: Row[] = [
      ...layers(['テスト', '図面']), ...line([0, 50], [1, 50]),
      ...insert(1, [100, 0]),
      ...table([0, 0], [10, 10], [0, 0], 0, 2 + 2 + body.length, 1),
      bytes(u32(row(), 4, 1), 8, sj('P')), u32(u32(row(), 4, 3), 8, body.length), u32(u32(row(), 8, 1), 12, 1), u32(u32(u32(row(), 4, 1), 8, 1), 12, 2), ...body,
    ];
    const doc = DczReader.parse(build(rows));
    expect(ParseWarn.snapshot().samples).toEqual([]);
    expect(xs(doc)).toEqual([[0, 50], [101, 1]]);
  });

  test('記号の定義の記録 (レイヤ 0xFF) は、置いた側のレイヤのペンで描く', () => {
    nextId = 1;
    ParseWarn.reset();
    const def = (ly: number, y: number) => { const l = line([1, y], [9, y], 5, 1, true); l[0][12] = ly; return l; };
    const head0 = insert(1, [100, 0]);
    const part = block([...def(255, 1), ...def(1, 2)]);
    const pal = Array.from({ length: 256 }, (_, i) => [i, 1, 2]);
    const body = [...line([0, 50], [1, 50], 3), ...head0];
    const rows: Row[] = [
      ...layers(['テスト']),
      u32(u32(row(), 4, 2), 8, body.length), u32(u32(u32(row(), 4, 0), 8, body.length), 12, 1), ...body,
      ...table([0, 0], [10, 10], [0, 0], 0, part.length, 1), ...part,
    ];
    const ls = DczReader.parse(build(rows, { palette: pal })).entities().filter((e): e is CadLine => e instanceof CadLine);
    expect(ParseWarn.snapshot().samples).toEqual([]);
    expect(ls.map(l => l.properties().color.r)).toEqual([2, 1, 4]);   // 本体のペン 3、定義はレイヤのペン 2、レイヤ 0xFF でない記録はペン 5 (表の n − 1 番目)
  });

  test('配置される部品の範囲にある印 (2 バイト目 0x20) の無い記録も部品の中身にする', () => {
    nextId = 1;
    ParseWarn.reset();
    const rows: Row[] = [
      ...layers(['テスト']), ...line([0, 50], [1, 50]),
      ...insert(1, [100, 0]), ...insert(2, [200, 0]),
      ...table([0, 0], [10, 10], [0, 0], 0, 5, 1), ...table([0, 0], [10, 10], [0, 0], 5, 5, 1),
      ...block(line([1, 1], [9, 1], 1, 1, true)),
      ...block(line([1, 2], [9, 2])),   // 印の無い中身
    ];
    const doc = DczReader.parse(build(rows));
    expect(ParseWarn.count).toBe(0);
    expect(doc._dcz?.insertsDrawn).toBe(2);
    expect(xs(doc)).toEqual([[0, 50], [101, 1], [201, 2]]);
  });

  test('印の無い図面の本体が部品の表の 1 つ目 (配置されない) にあっても、後ろの部品の中身を振り分ける', () => {
    nextId = 1;
    ParseWarn.reset();
    const rows: Row[] = [
      ...layers(['テスト']), ...line([0, 50], [1, 50]),
      ...insert(2, [200, 0]),
      ...table([0, 0], [100, 100], [0, 0], 0, 7, 0), ...table([0, 0], [10, 10], [0, 0], 7, 5, 1),
      ...block([...line([0, 60], [5, 60]), ...line([0, 70], [5, 70])]),   // 配置されない 1 つ目 (図面の本体)
      ...block(line([1, 2], [9, 2], 1, 1, true)),
    ];
    const doc = DczReader.parse(build(rows));
    expect(ParseWarn.snapshot().samples).toEqual([]);
    expect(doc._dcz?.insertsDrawn).toBe(1);
    expect(xs(doc).sort((a, b) => a[0] - b[0] || a[1] - b[1])).toEqual([[0, 50], [0, 60], [0, 70], [201, 2]]);
  });

  // 【追加 0.6732】縮尺の後ろに角度の付いた表の行 (「測1:3000 -60.5」) は部品ではないが、部品の番号は数える
  test('角度の付いた表の行も部品の番号に数え、その中身は図面の本体として描く', () => {
    nextId = 1;
    ParseWarn.reset();
    const angled = (start: number, nRows: number): Row[] => { const t = table([0, 0], [100, 100], [0, 0], start, nRows, 0); t[6] = bytes(row(), 8, sj('測1:3000 -60.5')); return t; };
    const rows: Row[] = [
      ...layers(['テスト']), ...line([0, 50], [1, 50]),
      ...insert(2, [200, 0]),
      ...angled(0, 7), ...table([-1, -1], [1, 1], [0, 0], 7, 5, 1),
      ...block([...line([0, 60], [5, 60]), ...line([0, 70], [5, 70])]),   // 角度の付いた行の中身 (図面の本体)
      ...block(line([0, 0], [1, 0])),   // 部品 2 の中身 (印なし)
    ];
    const doc = DczReader.parse(build(rows));
    expect(ParseWarn.snapshot().samples).toEqual([]);
    expect(doc._dcz?.insertsDrawn).toBe(1);
    expect(xs(doc).sort((a, b) => a[0] - b[0] || a[1] - b[1])).toEqual([[0, 50], [0, 60], [0, 70], [200, 0]]);
  });
});

// 【追加 0.1677】まとまり (グループ) の表と、寸法・ハッチングからの参照。部品のファイル (.pzd)
describe('DczReader 0.1677', () => {
  /** まとまりの表: 「u32 0、件数 + 1、合計」の行と「0x200、始まり、行数」の行。その後に中身 */
  const groupTable = (groups: Row[][]) => {
    const tot = groups.reduce((a, g) => a + g.length, 0);
    const rs: Row[] = [u32(u32(row(), 4, groups.length + 1), 8, tot)];
    let st = 0;
    for (const g of groups) { rs.push(u32(u32(u32(row(), 0, 0x200), 4, st), 8, g.length)); st += g.length; }
    return [...rs, ...groups.flat()];
  };
  /** 参照の記録 (0x90 寸法・0x21 など): 3 行目の 4 バイト目 = まとまりの番号 */
  const ref = (t: number, g: number, pen = 0, hidden = false) => {
    const rs = [...head(t, 3, pen, 1, [0, 0], [1, 1]), u32(bytes(row(), 0, [t]), 4, g)];
    if (hidden) rs[0][3] = 0x88;
    return rs;
  };
  /** まとまりの中身の「受け継ぐ」印 (9 バイト目 = 1、ペン 5) */
  const byBlock = (rs: Row[]) => { rs[0][8] = 5; rs[0][9] = 1; return rs; };

  test('寸法 (0x90) が指すまとまりだけ描き、色は寸法から受け継ぐ。表示しない寸法のまとまりは描かない', () => {
    nextId = 1;
    ParseWarn.reset();
    const rows = [
      ...layers(['テスト']),
      ...line([0, 0], [100, 0], 1),
      ...ref(0x90, 1, 2),                 // 見える寸法 (ペン 2 = 赤) → まとまり 1
      ...ref(0x90, 2, 3, true),           // 表示しない寸法 → まとまり 2
      ...groupTable([byBlock(line([0, 10], [50, 10])), line([0, 20], [50, 20], 3)]),
    ];
    const doc = DczReader.parse(build(rows));
    const ls = doc._entities.filter(e => e instanceof CadLine) as CadLine[];
    expect(ls.map(l => l.start().y)).toEqual([0, 10]);   // 0.1676 までは表で読み終えて、まとまり 1 の線を描かなかった
    const c = ls[1].properties().color;
    expect([c.r, c.g, c.b]).toEqual([255, 0, 0]);
    expect(doc._dcz?.groups).toBe(2);
    expect(doc._dcz?.groupsDrawn).toBe(1);
    expect(doc._dcz?.extraRows).toBe(0);
  });

  // 【追加 0.4081】表の途中の「種類 0 の行の後に 0x200 の行が 3 つ」を後ろの索引と見て、そこから先を描いていなかった (p1-9 PU3)
  test('まとまりの表の途中の種類 0 の行を、後ろの索引と見ない', () => {
    nextId = 1;
    ParseWarn.reset();
    const gs = [0, 1, 2, 3, 4, 5, 6].map(k => line([0, 10 * k], [50, 10 * k]));
    const table = groupTable(gs);
    table[3] = u32(table[3], 0, 0);   // 3 つ目のまとまりの種類を 0 に (後ろに 0x200 の行が 3 つ続く)
    const rows = [
      ...layers(['テスト']),
      ...ref(0x90, 1), ...ref(0x90, 7),
      ...table,
      ...line([0, 99], [50, 99]),
    ];
    const doc = DczReader.parse(build(rows));
    const ls = doc._entities.filter(e => e instanceof CadLine) as CadLine[];
    expect(ls.map(l => l.start().y).sort((a, b) => a - b)).toEqual([0, 60, 99]);
    expect(doc._dcz?.extraRows).toBe(0);
  });

  test('塗りの透けの段: 記録の 11 バイト目、0 ならレイヤの 11 バイト目。2〜5 は濃さ、6・7 は用紙の色で隠す、ほかは塗らない (版 7・9 は面積で描く)', () => {
    const sq: [number, number][] = [[0, 0], [50, 0], [50, 50], [0, 50]];
    const boundary = [...head(0x91, 2 + sq.length, 5, 1, [0, 0], [10, 10]), ...sq.map(p => P(0x91, p[0], p[1]))];
    const hatch = (level: number) => { const h = head(0x94, 3, 2, 1, [0, 0], [10, 10]); h[0][11] = level; return [...h, u32(u32(u32(bytes(row(), 0, [0x94]), 4, 1), 8, 11), 12, 1)]; };
    const file = (layerLevel: number) => {
      const table = layers(['テスト']);
      table[0][11] = layerLevel;
      const recs = [...hatch(2), ...hatch(4), ...hatch(1), ...hatch(0), ...hatch(6), ...hatch(255)];
      // 区分の表は中身が 1 レイヤでも 2 行 (見出しと区分)
      const cnt = recs.length;
      return build([...table, u32(u32(row(), 4, 2), 8, cnt), u32(u32(u32(row(), 4, 0), 8, cnt), 12, 1), ...recs, ...groupTable([boundary, line([0, 0], [5, 0])])]);
    };
    const fills = (u8: ArrayBuffer) => DczReader.parse(u8).entities().filter((e): e is CadHatch => e instanceof CadHatch).map(h => [h.opaque, h.properties().alpha ?? 1]);
    expect(fills(file(3))).toEqual([[true, 1], [true, 0.5], [true, 0.75]]);
    expect(fills(file(1))).toEqual([[true, 1], [true, 0.5]]);
    expect(DczReader.parse(file(1)).entities().filter(e => e instanceof CadWipeout).length).toBe(1);
    const v7 = file(1); new Uint8Array(v7).set([0x37, 0x20], 7);   // 「DynaCAD16」→「DynaCAD7」
    expect(fills(v7).length).toBe(2);
  });
  test('塗り (0x94) は前にある線の下に描き、前の図形の面よりは上', () => {
    nextId = 1;
    const sq: [number, number][] = [[0, 0], [50, 0], [50, 50], [0, 50]];
    const boundary = [...head(0x91, 2 + sq.length, 5, 1, [0, 0], [10, 10]), ...sq.map(p => P(0x91, p[0], p[1]))];
    const h = head(0x94, 3, 2, 1, [0, 0], [10, 10]); h[0][11] = 2;
    const table = layers(['テスト']); table[0][11] = 1;
    const face = circle([0, 0], 10); face[0][11] = 2;
    const recs = [...face, ...line([0, 0], [100, 0]), ...h, u32(u32(u32(bytes(row(), 0, [0x94]), 4, 1), 8, 11), 12, 1)];
    const cnt = recs.length;
    const ents = DczReader.parse(build([...table, u32(u32(row(), 4, 2), 8, cnt), u32(u32(u32(row(), 4, 0), 8, cnt), 12, 1), ...recs, ...groupTable([boundary, line([0, 0], [5, 0])])])).entities();
    expect(ents.map(e => e.constructor.name)).toEqual(['CadHatch', 'CadHatch', 'CadCircle', 'CadLine']);
  });
  test('閉じた折れ線と円の面: 同じ段の欄で塗り、輪郭はいつも描く。開いた折れ線は塗らない', () => {
    const faces = (level: number) => {
      const table = layers(['テスト']);
      table[0][11] = 1;
      const shape = [...pline(true, [[0, 0], [50, 0], [50, 50]]), ...pline(false, [[0, 0], [50, 0], [50, 50]]), ...circle([0, 0], 10)];
      for (let k = 0; k < shape.length; k++) if (shape[k][3] === 0xc0) shape[k][11] = level;
      const cnt = shape.length;
      const ents = DczReader.parse(build([...table, u32(u32(row(), 4, 2), 8, cnt), u32(u32(u32(row(), 4, 0), 8, cnt), 12, 1), ...shape])).entities();
      return { fill: ents.filter((e): e is CadHatch => e instanceof CadHatch).map(h => h.properties().alpha ?? 1), wipe: ents.filter(e => e instanceof CadWipeout).length, lines: ents.filter(e => !(e instanceof CadHatch) && !(e instanceof CadWipeout)).length };
    };
    expect(faces(4)).toEqual({ fill: [0.5, 0.5], wipe: 0, lines: 3 });
    expect(faces(6)).toEqual({ fill: [], wipe: 2, lines: 3 });
    expect(faces(0)).toEqual({ fill: [], wipe: 0, lines: 3 });
  });
  test('ハッチング (0x94): 種類 11 は境界 (0x91) を塗り、模様はまとまりの中の線分 (0x98) を描く', () => {
    nextId = 1;
    ParseWarn.reset();
    const hatch = (a: number, kind: number, b: number) => { const h = head(0x94, 3, 2, 1, [0, 0], [10, 10]); h[0][11] = 2; return [...h, u32(u32(u32(bytes(row(), 0, [0x94]), 4, a), 8, kind), 12, b)]; };
    const sq: [number, number][] = [[0, 0], [5, 0], [5, 5], [0, 5], [0, 0]];
    const boundary = [...head(0x91, 2 + sq.length, 5, 1, [0, 0], [10, 10]), ...sq.map(p => P(0x91, p[0], p[1]))];
    boundary[2] = u32(boundary[2], 4, sq.length);
    const segs = [...head(0x98, 2 + 4, 5, 1, [0, 0], [10, 10]), P(0x98, 0, 0), P(0x98, 1, 1), P(0x98, 2, 0), P(0x98, 3, 1)];
    segs[2] = u32(segs[2], 4, 2);
    byBlock(segs);
    const rows = [
      ...layers(['テスト']),
      ...line([0, 0], [100, 0]),
      ...hatch(1, 11, 2),
      ...hatch(3, 12, 2),
      ...groupTable([boundary, line([0, 0], [5, 0]), segs]),   // 【変更 0.1678】B (境界の元の図形) は描かない
    ];
    const doc = DczReader.parse(build(rows));
    const hs = doc._entities.filter(e => e instanceof CadHatch) as CadHatch[];
    expect(hs.length).toBe(1);
    expect(hs[0].hatchType()).toBe(CadHatch.HatchType.SOLID);
    expect(hs[0].boundaries()[0].length).toBe(5);
    expect(hs[0].opaque).toBe(true);   // 小さな塗りは濃く塗る
    const ls = doc._entities.filter(e => e instanceof CadLine) as CadLine[];
    expect(ls.length).toBe(1 + 2);     // 図面の線と、模様の線分 2 本 (B の線は描かない)
    expect(doc._dcz?.counts['ハッチングの線']).toBe(1);
  });

  test('部品のファイル (.pzd、署名の後が 1A 00 02) は部品の中身をその場に描く', () => {
    nextId = 1;
    ParseWarn.reset();
    const u8 = new Uint8Array(build([...layers(['テスト']), ...line([0, 0], [5, 5], 1, 1, true), ...line([5, 5], [9, 0], 1, 1, true)], { pzd: true }));
    expect(DczReader.isPartFile(u8)).toBe(true);
    const doc = DczReader.parse(u8.buffer);
    expect(doc._entities.filter(e => e instanceof CadLine).length).toBe(2);
    expect(doc._dcz?.partFile).toBe(true);
    expect(FileTypeConfig.cad.exts).toContain('pzd');
    expect(() => DczReader.parse(build([...layers(['テスト']), ...line([0, 0], [5, 5], 1, 1, true)]))).toThrow(/描ける図形/);
    // 【追加 0.6212】半径 0 の円弧は描かず、読み取りの問題にもしない (0.6211 までは「円弧の中心・半径・角度が読めない」)
    ParseWarn.reset();
    const zero = DczReader.parse(build([...layers(['テスト']), ...line([0, 0], [5, 5]), ...arc([1, 1], 0, 60, 180)]));
    expect(zero.entities().length).toBe(1);
    expect(ParseWarn.snapshot().count).toBe(0);
    expect(zero._dcz?.counts['大きさ 0 の図形']).toBe(1);
    // 【追加 0.6212】図形の記録が 1 つも無い図面 (新しく作っただけ・設定の雛形) は空の図面として開く (本体が「図形が 1 つもありません」と案内する)
    const empty = DczReader.parse(build([...layers(['テスト'])]));
    expect(empty.entities().length).toBe(0);
    expect(empty._paperLayouts.length).toBe(0);
  });
});

// 【追加 0.1691】26 回目のレビュー R1: 画像の名前 (0x9b) の記録の行の数が壊れて大きいと、0.1690 までは行ごとに記録の終わりまでを
//   文字にしてから調べていたので、行の数の 2 乗の手間になり読み込みが止まった (壊した見本 04-A-1 の 1 バイトで 5 分以上)
test('DczReader 0.1691: 大きな画像の名前の記録でも止まらず、後ろの行の名前を読む', () => {
  nextId = 1;
  const N = 8000;
  const att = sj('$$ATRU$$1$$JPEG$$画像$$a.JPG');
  const filler = Array.from({ length: N }, () => bytes(u32(bytes(row(), 0, [0x9b]), 4, N), 8, sj('ABCDEFGHIJKLMNOPQRSTUVWX')));
  const name = [...head(0x9b, 2 + N + 2, 0, 0, [0, 0], [0, 0]), ...filler,
    bytes(u32(bytes(row(), 0, [0x9b]), 4, 2), 8, att.slice(0, 24)), bytes(bytes(row(), 0, [0x9b]), 8, att.slice(24))];
  const frame = [...head(0x97, 7, 1, 1, [10, 20], [50, 80]),
    u32(u32(P(0x97, 10, 20), 4, 4), 8, 1), P(0x97, 50, 20), P(0x97, 50, 80), P(0x97, 10, 80), bytes(row(), 0, [0x97, 0x80])];
  const jpeg = [0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 0xff, 0xd9];
  const t0 = performance.now();
  const doc = DczReader.parse(build([...layers(['テスト']), ...line([0, 0], [100, 0]), ...frame, ...name], { declare: true, after: [5, 6, ...jpeg, ...new Array(12).fill(0)] }));
  expect(performance.now() - t0).toBeLessThan(3000);   // 0.1690 は数十秒
  expect((doc._sxfRasters || [])[0]?.file).toBe('a.JPG');
});

test('DczReader 0.1691: 文字は NUL で終わり、複数行の本文の続きの行も読む (文字の読み方を速くした後も同じ)', () => {
  nextId = 1;
  const doc = DczReader.parse(build([...layers(['テスト']), ...text('テスト', 0, 0, 3, 9)]));
  const t = doc.entities().find(e => e instanceof CadText) as CadText;
  expect(t.text()).toBe('テスト');
});

// 【追加 0.1737】01　位置図: 縮尺の前に字の付く部品 (「測1:50000」) と、名前が棚の端にある引出線
describe('DczReader 0.1737', () => {
  /** 部品の表 7 行 (縮尺 lab)、名前の行、区分が 2 つの表 (2 行ずつ、レイヤ 1・2)、中身の線 2 本 */
  const part = (lab: string) => [
    f64(row(), 0, 0), f64(row(), 10, 10), f64(row(), 0, 0), f64(row(), 0, 90), f64(row(), 1, 1), f64(row(), 1, 1), bytes(row(), 8, sj(lab)),
    bytes(u32(row(), 4, 1), 8, sj('テスト')),
    u32(u32(row(), 4, 3), 8, 4), u32(u32(u32(row(), 4, 0), 8, 2), 12, 1), u32(u32(u32(row(), 4, 2), 8, 2), 12, 2),
    ...line([1, 1], [9, 1]), ...line([1, 2], [9, 2]),
  ];
  const xs = (lab: string) => {
    nextId = 1;
    ParseWarn.reset();
    const doc = DczReader.parse(build([...layers(['テスト', '図面']), ...line([0, 50], [100, 50]), ...part(lab)]));
    return (doc._entities.filter(e => e instanceof CadLine) as CadLine[]).map(l => l.start().y);
  };

  test('縮尺の前に字が付く部品の中身 (区分が 2 つ) は、配置されていなければ描かない', () => {
    expect(xs('測1:50000')).toEqual([50]);
  });

  test('字の付かない縮尺の表の後の区分の表は、今までどおり図面の本体として描く', () => {
    expect(xs('1:50000')).toEqual([50, 1, 2]);
  });

  /** 引出線付きの名前: 矢の先 (0,0)、折れ (10,10)、棚の端 (30,10)。名前の位置 at */
  const label = (at: [number, number]) => [
    ...head(0x93, 10, 1, 1, [0, 0], [30, 10]), row(), P(0x93, at[0], at[1]), P(0x93, 3, 30),
    u32(P(0x93, 0, 0), 4, 3), P(0x93, 10, 10), P(0x93, 30, 10),
    bytes(u32(row(), 4, 1), 8, sj('AB')), f64(u32(row(), 4, 5), 3, 3),
  ];
  test.each([[[30, 10], 0], [[20, 10], 1]] as [[number, number], number][])('名前の位置 %j が棚の端なら左揃え、中ほどなら中央揃え (%i)', (at, ha) => {
    nextId = 1;
    ParseWarn.reset();
    const doc = DczReader.parse(build([...layers(['テスト']), ...line([0, 50], [100, 50]), ...label(at)]));
    const t = doc._entities.find(e => e instanceof CadText) as CadText;
    expect(t?.txt).toBe('AB');
    expect(t.ha).toBe(ha);
  });
});

// 【追加 0.1739】見出しの 3 バイト目に 0x40 の無い記録 (0x90 = 直前の操作の前の写し) は描かない (1_基本操作 の文字が二重だった)
describe('DczReader 0.1739', () => {
  test.each([[0xc0, 2], [0xe0, 2], [0x90, 1], [0x88, 1]])('3 バイト目 0x%s の線 (描く線の数 %i)', (b3, cnt) => {
    nextId = 1;
    ParseWarn.reset();
    const l = line([0, 10], [50, 10]);
    l[0][3] = b3;
    const doc = DczReader.parse(build([...layers(['テスト']), ...line([0, 0], [100, 0]), ...l]));
    expect(doc._entities.filter(e => e instanceof CadLine).length).toBe(cnt);
  });
});

// 【追加 0.1771】29 回目のレビュー: 0.1737 の部品の中身の見分けと 0.1677 のまとまりの表の見分けが、図面の本体を消していた所と、壊れた円
describe('DczReader 0.1771', () => {
  /** 区分の表 (頭の行の 12 バイト目 = live) と、区分ごとに線 1 本 (2 行)。lys = 区分ごとのレイヤの番号 */
  const sections = (lys: number[], live = 0) => {
    const rs: Row[] = [u32(u32(u32(row(), 4, lys.length + 1), 8, lys.length * 2), 12, live)];
    lys.forEach((ly, k) => rs.push(u32(u32(u32(row(), 4, k * 2), 8, 2), 12, ly)));
    lys.forEach((ly, k) => rs.push(...line([1, k + 1], [9, k + 1], 1, ly)));
    return rs;
  };
  const partHead = (lab: string) => [
    f64(row(), 0, 0), f64(row(), 10, 10), f64(row(), 0, 0), f64(row(), 0, 90), f64(row(), 1, 1), f64(row(), 1, 1), bytes(row(), 8, sj(lab)),
    bytes(u32(row(), 4, 1), 8, sj('テスト')),
  ];
  const ys = (rows: Row[]) => {
    nextId = 1;
    ParseWarn.reset();
    const doc = DczReader.parse(build(rows));
    return (doc._entities.filter(e => e instanceof CadLine) as CadLine[]).map(l => l.start().y);
  };

  test('縮尺の前に字が付く表でも、区分の表の頭に生きている図形の数があれば図面の本体として描く (NO.1〜12 などが白紙だった)', () => {
    expect(ys([...layers(['テスト', '図面']), ...line([0, 50], [100, 50]), ...partHead('測1:500'), ...sections([1, 2], 2)])).toEqual([50, 1, 2]);
    expect(ys([...layers(['テスト', '図面']), ...line([0, 50], [100, 50]), ...partHead('測1:500'), ...sections([1, 2], 0)])).toEqual([50]);   // 0.1737 のとおり
  });

  test('レイヤの番号が増える順でない区分の表を、まとまりの表と見ない (001・D0PL002Z などが白紙・「図形が見つかりません」だった)', () => {
    nextId = 1;
    ParseWarn.reset();
    const doc = DczReader.parse(build([...layers(['テスト', '図面', 'ABC']), ...sections([3, 1, 2])]));
    const ls = doc._entities.filter(e => e instanceof CadLine) as CadLine[];
    expect(ls.map(l => l.start().y)).toEqual([1, 2, 3]);
    expect(ls.map(l => l.properties().layerName)).toEqual(['3 ABC', '1 テスト', '2 図面']);
    expect(doc._dcz?.groups).toBe(0);
  });

  test('半径が無限大の壊れた円・円弧は描かない (範囲が NaN になっていた)', () => {
    nextId = 1;
    ParseWarn.reset();
    const doc = DczReader.parse(build([...layers(['テスト']), ...line([0, 0], [100, 0]), ...circle([50, 50], Infinity), ...arc([0, 0], Infinity, 0, 90)]));
    expect(doc._entities.length).toBe(1);
    const b = doc._entities[0].bounds();
    expect([b.minX, b.minY, b.maxX, b.maxY].every(Number.isFinite)).toBe(true);
  });
});

// 【追加 0.2401】0x8d 楕円弧・0x89 傾いた長方形 (DynaCAD を OSS と比べる途中、見本 168 個で描いていない種類として見つけた)
describe('DczReader 0.2401', () => {
  const table = (min: [number, number], max: [number, number], base: [number, number], start: number, nRows: number, refs: number): Row[] => [
    f64(u32(u32(row(), 4, start), 8, nRows), min[0], min[1]), f64(u32(row(), 4, refs), max[0], max[1]), f64(row(), base[0], base[1]),
    f64(row(), 0, 90), f64(row(), 1, 1), f64(row(), 1, 1), bytes(row(), 8, sj('1:1'))
  ];
  const insert = (k: number, at: [number, number], m = [1, 0, 0, 1]) => [...head(0x10, 7, 1, 1, [at[0] - 5, at[1] - 5], [at[0] + 5, at[1] + 5]), bytes(u32(P(0x10, at[0], at[1]), 4, k), 0, [0x10]), P(0x10, 1, 1), P(0x10, 0, 0), P(0x10, m[0], m[1]), P(0x10, m[2], m[3])];
  /** 楕円弧の記録 (見本と同じ 8 行): 中心・長軸の半分・傾き θ と向き・始まりと開き・両端の点 */
  const ellArc = (c: [number, number], a: number, th: number, rot: number, s0: number, sw: number, part = false) => {
    const b = a * Math.sin(th * Math.PI / 180), R = rot * Math.PI / 180;
    const at = (deg: number): [number, number] => { const t = deg * Math.PI / 180; return [c[0] + a * Math.cos(t) * Math.cos(R) - b * Math.sin(t) * Math.sin(R), c[1] + a * Math.cos(t) * Math.sin(R) + b * Math.sin(t) * Math.cos(R)]; };
    const p0 = at(s0), p1 = at(s0 + sw);
    return [...head(0x8d, 8, 1, 1, [c[0] - a, c[1] - a], [c[0] + a, c[1] + a], part), u32(P(0x8d, c[0], c[1]), 4, 1), P(0x8d, a, 0), P(0x8d, th, rot), P(0x8d, s0, sw), P(0x8d, p0[0], p0[1]), P(0x8d, p1[0], p1[1])];
  };
  /** 描いた楕円の媒介変数 t の点 */
  const onEllipse = (e: CadEllipse, t: number) => {
    const c = e.center(), m = e.majorAxisEndpoint(), k = e.minorRatio();
    return [c.x + m.x * Math.cos(t) - m.y * k * Math.sin(t), c.y + m.y * Math.cos(t) + m.x * k * Math.sin(t)];
  };

  test('0x8d の楕円弧を、6 行目の始まりと開き (媒介変数の角度) で描く。両端は 7・8 行目の点 (見本 001 の数)', () => {
    nextId = 1;
    ParseWarn.reset();
    const rows = ellArc([256.18192, -99.972699], 0.0678, 76.768028, 355.33105, 279.82812, 66.321706);
    const doc = DczReader.parse(build([...layers(['テスト']), ...line([0, 0], [100, 0]), ...rows]));
    expect(ParseWarn.count).toBe(0);
    const e = doc._entities.find(x => x instanceof CadEllipse) as CadEllipse;
    expect(e).toBeTruthy();
    expect(e.minorRatio()).toBeCloseTo(Math.sin(76.768028 * Math.PI / 180), 9);
    const s = onEllipse(e, e.startParam()), t = onEllipse(e, e.endParam());
    expect(s[0]).toBeCloseTo(256.18816, 4); expect(s[1]).toBeCloseTo(-100.03846, 4);
    expect(t[0]).toBeCloseTo(256.24625, 4); expect(t[1]).toBeCloseTo(-99.993804, 4);
    expect(doc._dcz?.counts['楕円弧']).toBe(1);
    expect(doc._dcz?.ignored['8d']).toBeUndefined();
  });

  test('開きが負の楕円弧は、始まりと終わりを入れ替えて同じ弧を描く', () => {
    nextId = 1;
    const doc = DczReader.parse(build([...layers(['テスト']), ...line([0, 0], [100, 0]), ...ellArc([0, 0], 10, 30, 0, 90, -60)]));
    const e = doc._entities.find(x => x instanceof CadEllipse) as CadEllipse;
    expect(e.startParam()).toBeCloseTo(30 * Math.PI / 180); expect(e.endParam()).toBeCloseTo(90 * Math.PI / 180);
  });

  test('裏返して置いた部品の楕円弧は、写した両端の間を描く', () => {
    nextId = 1;
    ParseWarn.reset();
    const part = ellArc([0, 0], 10, 30, 20, 10, 80, true);
    const rows: Row[] = [
      ...layers(['テスト']), ...line([0, 0], [1, 0]),
      ...insert(1, [100, 0], [-1, 0, 0, 1]),   // 左右に裏返す
      ...table([-10, -10], [10, 10], [0, 0], 0, 8, 1), ...part,
    ];
    const doc = DczReader.parse(build(rows));
    expect(ParseWarn.count).toBe(0);
    const e = doc._entities.find(x => x instanceof CadEllipse) as CadEllipse;
    // 部品の中の両端 (7・8 行目) を左右に裏返して 100 ずらした点が、描いた弧の両端 (向きは逆になる)
    const dv = (r: Row) => new DataView(r.buffer);
    const a = [100 - dv(part[6]).getFloat64(16, true), dv(part[6]).getFloat64(24, true)], b = [100 - dv(part[7]).getFloat64(16, true), dv(part[7]).getFloat64(24, true)];
    const s = onEllipse(e, e.startParam()), t = onEllipse(e, e.endParam());
    expect(s[0]).toBeCloseTo(b[0], 6); expect(s[1]).toBeCloseTo(b[1], 6);
    expect(t[0]).toBeCloseTo(a[0], 6); expect(t[1]).toBeCloseTo(a[1], 6);
    // 弧の真ん中も裏返した中ほどの点
    const mid = onEllipse(e, (e.startParam() + e.endParam()) / 2), R = 20 * Math.PI / 180, bb = 10 * Math.sin(30 * Math.PI / 180), tm = 50 * Math.PI / 180;
    expect(mid[0]).toBeCloseTo(100 - (10 * Math.cos(tm) * Math.cos(R) - bb * Math.sin(tm) * Math.sin(R)), 6);
    expect(mid[1]).toBeCloseTo(10 * Math.cos(tm) * Math.sin(R) + bb * Math.sin(tm) * Math.cos(R), 6);
  });

  test('0x89 の傾いた長方形を四隅の閉じた折れ線で描く (見本 p7-50 の 10 mm 角)', () => {
    nextId = 1;
    ParseWarn.reset();
    const q: [number, number][] = [[-37.912, -47.05], [-44.34, -54.711], [-36.68, -61.139], [-30.252, -53.478]];
    const rect = [...head(0x89, 9, 1, 1, [-44.34, -61.139], [-30.252, -47.05]), ...q.map((p, k) => k ? P(0x89, p[0], p[1]) : u32(P(0x89, p[0], p[1]), 4, 4)),
      P(0x89, -37.296, -54.095), P(0x89, 10, 10), P(0x89, 320, 0)];
    const doc = DczReader.parse(build([...layers(['テスト']), ...line([0, 0], [100, 0]), ...rect]));
    expect(ParseWarn.count).toBe(0);
    const pl = doc._entities.find(x => x instanceof CadPolyline) as CadPolyline;
    expect(pl.closedFlag).toBe(true);
    expect(pl.verticesArr.map(v => [v.point.x, v.point.y])).toEqual(q);
    expect(doc._dcz?.counts['傾いた長方形']).toBe(1);
  });
});

// 【追加 0.6212】丸の付いた符号 (0x93 の 5 行目の点の数が 0 の形: 5 行目 = 丸の中心、6 行目 = 半径、7 行目から引出線の点、その次 = 本文)
test('DczReader: 丸の付いた符号 (通り芯の X1 など) を丸・引出線・文字にする', () => {
  nextId = 1;
  ParseWarn.reset();
  const bubble = [
    ...head(0x93, 10, 1, 1, [-155, -135], [-145, -120]),
    P(0x93, 0, 0), P(0x93, -150, -130), P(0x93, 0, 0),
    P(0x93, -150, -130), P(0x93, 5, 0),
    bytes(u32(P(0x93, -150, -120), 4, 2), 0, [0x93]), P(0x93, -150, -125),
    bytes(u32(bytes(row(), 0, [0x93]), 4, 1), 8, sj('X1')),
  ];
  const doc = DczReader.parse(build([...layers(['テスト']), ...line([0, 0], [100, 0]), ...bubble]));
  expect(ParseWarn.snapshot().samples).toEqual([]);
  const c = doc._entities.find(e => e instanceof CadCircle) as CadCircle;
  expect(c.center().x).toBeCloseTo(-150); expect(c.center().y).toBeCloseTo(-130); expect(c.radius()).toBeCloseTo(5);
  const t = doc._entities.find(e => e instanceof CadText) as CadText;
  expect(t.txt).toBe('X1');
  expect(doc._entities.some(e => e instanceof CadPolyline)).toBe(true);
  expect(doc._dcz?.counts['丸の付いた符号']).toBe(1);
});

// 【追加 0.6212】字の高さの行が無い短い引出線付きの文字 (0xa5、9 行、本文は全角の空白)
test('DczReader: 短い引出線付きの文字 (0xa5) も引出線を描く', () => {
  nextId = 1;
  ParseWarn.reset();
  const leader = [
    ...head(0xa5, 9, 1, 1, [-150, -50], [-96, -27]),
    P(0xa5, 0, 0), P(0xa5, -96, -27), P(0xa5, 0, 0),
    bytes(u32(P(0xa5, -150, -50), 4, 3), 0, [0xa5]), P(0xa5, -130, -27), P(0xa5, -97, -27),
    bytes(u32(bytes(row(), 0, [0xa5]), 4, 1), 8, [0x81, 0x40]),
  ];
  const doc = DczReader.parse(build([...layers(['テスト']), ...line([0, 0], [100, 0]), ...leader]));
  expect(ParseWarn.snapshot().samples).toEqual([]);
  const pl = doc._entities.find(e => e instanceof CadPolyline) as CadPolyline;
  expect(pl.vertices().length).toBe(3);
  expect(doc._entities.some(e => e instanceof CadText)).toBe(false);
});

// 【追加 0.6491】本文の行の種類が 0 の文字 (書体名の行と同じ 0。1 字の文字に多い)
test('DczReader: 本文の行の種類が 0 の文字も書体名の次の行を本文として描く', () => {
  nextId = 1;
  ParseWarn.reset();
  const t = text('図', 10, 20, 3, 3);
  t[t.length - 1][0] = 0;
  const doc = DczReader.parse(build([...layers(['テスト']), ...line([0, 0], [100, 0]), ...t]));
  expect(ParseWarn.snapshot().samples).toEqual([]);
  const ts = doc._entities.filter(e => e instanceof CadText) as CadText[];
  expect(ts.map(e => e.text())).toEqual(['図']);
});

// 【追加 0.6733】配置される部品の中の、印の無いまとまりへの参照 (0x20) は、部品を置いた所に描く (元の位置には描かない)
describe('DczReader 0.6733', () => {
  const table = (min: [number, number], max: [number, number], start: number, nRows: number, refs: number): Row[] => [
    f64(u32(u32(row(), 4, start), 8, nRows), min[0], min[1]), f64(u32(row(), 4, refs), max[0], max[1]), f64(row(), 0, 0),
    f64(row(), 0, 90), f64(row(), 1, 1), f64(row(), 1, 1), bytes(row(), 8, sj('1:1'))
  ];
  const insert = (k: number, at: [number, number]) => [...head(0x10, 7, 1, 1, [at[0] - 5, at[1] - 5], [at[0] + 5, at[1] + 5]), bytes(u32(P(0x10, at[0], at[1]), 4, k), 0, [0x10]), P(0x10, 1, 1), P(0x10, 0, 0), P(0x10, 1, 0), P(0x10, 0, 1)];
  const block = (content: Row[]): Row[] => [bytes(u32(row(), 4, 1), 8, sj('P')), u32(u32(row(), 4, 2), 8, content.length), u32(u32(row(), 8, content.length), 12, 1), ...content];
  const groupTable = (groups: Row[][]) => {
    const tot = groups.reduce((a, g) => a + g.length, 0);
    const rs: Row[] = [u32(u32(row(), 4, groups.length + 1), 8, tot)];
    let st = 0;
    for (const g of groups) { rs.push(u32(u32(u32(row(), 0, 0x200), 4, st), 8, g.length)); st += g.length; }
    return [...rs, ...groups.flat()];
  };
  const ref = (t: number, g: number) => [...head(t, 3, 0, 1, [0, 0], [1, 1]), u32(bytes(row(), 0, [t]), 4, g)];

  test('置く部品の中の参照は印の有無によらず置いた所にだけ描き、部品の無い図面の印のある参照は描く (rust と ref)', () => {
    const at = (rows: Row[]) => [DczReader, Ref.DczReader].map(R => (R.parse(build(rows)).entities().filter(e => e instanceof CadLine) as CadLine[])
      .map(l => [l.start().x, l.start().y]).sort((p, q) => p[0]! - q[0]!));
    const groups = [line([1, 1], [5, 1]), line([1, 3], [5, 3])];
    for (const mark of [false, true]) {
      nextId = 1;
      const content = [...head(0x20, 3, 0, 1, [0, 0], [1, 1], mark), u32(bytes(row(), 0, [0x20]), 4, 1)];
      const placed: Row[] = [...layers(['テスト']), ...line([0, 50], [1, 50]), ...insert(1, [100, 0]),
        ...table([0, 0], [10, 10], 0, 3 + content.length, 1), ...block(content), ...groupTable(groups)];
      for (const got of at(placed)) expect(got).toEqual([[0, 50], [101, 1]]);
    }
    nextId = 1;
    const marked = [...head(0x20, 3, 0, 1, [0, 0], [1, 1], true), u32(bytes(row(), 0, [0x20]), 4, 1)];
    for (const got of at([...layers(['テスト']), ...line([0, 50], [1, 50]), ...marked, ...groupTable(groups)])) expect(got).toEqual([[0, 50], [1, 1]]);
  });

  test('部品の中のまとまりへの参照を、部品を置いた所に描く', () => {
    nextId = 1;
    ParseWarn.reset();
    const content = ref(0x20, 1), other = line([2, 2], [3, 2], 1, 1, true);
    const rows: Row[] = [
      ...layers(['テスト']), ...line([0, 50], [1, 50]),
      ...insert(1, [100, 0]),
      ...table([0, 0], [10, 10], 0, 3 + content.length, 1), ...table([0, 0], [10, 10], 3 + content.length, 3 + other.length, 0),
      ...block(content), ...block(other),   // 部品 2 (置かれない) の中身には印がある
      ...groupTable([line([1, 1], [5, 1]), line([1, 3], [5, 3])]),   // まとまり 2 はどこからも指されない
    ];
    const doc = DczReader.parse(build(rows));
    expect(ParseWarn.snapshot().samples).toEqual([]);
    expect(doc._dcz?.insertsDrawn).toBe(1);
    const xs = (doc._entities as CadLine[]).filter(e => e instanceof CadLine).map(l => [l.start().x, l.start().y]);
    expect(xs.sort((a, b) => a[0] - b[0])).toEqual([[0, 50], [101, 1]]);
  });

  test('中身の印のある参照も、部品を置いた所に描く (扉の開きの弧)', () => {
    nextId = 1;
    const content = ref(0x20, 1); content[0][2] |= 0x20;
    const rows: Row[] = [
      ...layers(['テスト']), ...line([0, 50], [1, 50]), ...insert(1, [100, 0]),
      ...table([0, 0], [10, 10], 0, 3 + content.length, 1), ...block(content),
      ...groupTable([arc([1, 1], 2, 0, 90), line([1, 3], [5, 3])]),
    ];
    const doc = DczReader.parse(build(rows));
    const arcs = doc._entities.filter(e => e instanceof CadArc) as CadArc[];
    expect(arcs.map(e => [e.center().x, e.center().y])).toEqual([[101, 1]]);
  });
});

test('DczReader: 線種の欄が 0 の線は、レイヤの線種で描く', () => {
  nextId = 1;
  const rows = [...layers(['テスト']), ...[0, 1, 255].flatMap((lt, k) => { const l = line([0, k], [9, k]); l[0][10] = lt; return l; })];
  expect(DczReader.parse(build(rows)).entities().map(e => e.properties().lineTypeName)).toEqual(['', 'CONTINUOUS', '']);
});

test('DczReader: 用紙の色を選ぶと、その色の用紙として読む (同じ色のペンは黒か白に入れ替える)', () => {
  nextId = 1;
  const pal = Array.from({ length: 256 }, () => [9, 9, 9]);
  pal[1] = [128, 128, 128]; pal[2] = [0, 0, 0]; pal[3] = [255, 255, 255];
  const buf = build([...layers(['テスト']), ...[1, 2, 3].flatMap(p => line([0, p], [9, p], p + 1))], { palette: pal, bg: [128, 128, 128] });
  const read = (paper?: string) => {
    const d = DczReader.parse(buf.slice(0), '', paper);
    return [d._dcz!.background, ...d.entities().map(e => { const c = e.properties().color; return c.r + c.g + c.b; })];
  };
  expect(read()).toEqual(['#808080', 765, 0, 765]);
  expect(read('#000000')).toEqual(['#000000', 384, 765, 765]);
  expect(read('#ffffff')).toEqual(['#ffffff', 384, 0, 0]);
});

test('DczReader: 種類 0x87 は、点を全部通る閉じたなめらかな曲線 (塗らない。rust と ref)', () => {
  nextId = 1;
  const pts: [number, number][] = [[0, 0], [10, 0], [10, 10], [0, 10]];
  const rec = [...head(0x87, pts.length + 2, 2, 1, [0, 0], [10, 10]), ...pts.map(([x, y], k) => (k ? P(0x87, x, y) : u32(P(0x87, x, y), 4, pts.length)))];
  const u8 = new Uint8Array(build([...layers(['テスト']), ...rec]));
  for (const R of [DczReader, Ref.DczReader]) {
    const es = R.parse(u8.slice().buffer).entities();
    expect(es.map(e => e.constructor.name)).toEqual(['CadPolyline']);
    const l = es[0] as CadPolyline, vs = l.vertices().map(v => v.point);
    expect(l.closed()).toBe(true);
    expect(vs).toHaveLength(64);
    pts.forEach(([x, y], i) => { expect(vs[i * 16]!.x).toBeCloseTo(x, 9); expect(vs[i * 16]!.y).toBeCloseTo(y, 9); });
    expect(vs[8]!.y).toBeLessThan(-1);   // 辺の中ほどは外へふくらむ
    expect(vs[8]!.x).toBeCloseTo(5, 9);
  }
});

test('DczReader: 種類 0x86 は、点を全部通る開いたなめらかな曲線 (両端は曲げない。rust と ref)', () => {
  nextId = 1;
  const pts: [number, number][] = [[0, 0], [10, 10], [20, 0]];
  const rec = [...head(0x86, pts.length + 2, 2, 1, [0, 0], [20, 10]), ...pts.map(([x, y], k) => (k ? P(0x86, x, y) : u32(P(0x86, x, y), 4, pts.length)))];
  const u8 = new Uint8Array(build([...layers(['テスト']), ...rec]));
  for (const R of [DczReader, Ref.DczReader]) {
    const es = R.parse(u8.slice().buffer).entities();
    expect(es.map(e => e.constructor.name)).toEqual(['CadPolyline']);
    const l = es[0] as CadPolyline, vs = l.vertices().map(v => v.point);
    expect(l.closed()).toBe(false);
    expect(vs).toHaveLength(33);
    pts.forEach(([x, y], i) => { expect(vs[i * 16]!.x).toBeCloseTo(x, 9); expect(vs[i * 16]!.y).toBeCloseTo(y, 9); });
    // 区間の中ほどは直線 (y = 5) より外にある。両端の 2 階の傾きが 0 の 3 次スプラインの値
    expect(vs[8]!.x).toBeCloseTo(5, 9);
    expect(vs[8]!.y).toBeCloseTo(6.875, 9);
  }
});

test('DczReader: 部品の表の 1 件目は、置く番号が小さくても数える (rust と ref)', () => {
  nextId = 1;
  const insert = [...head(0x10, 7, 1, 1, [95, -5], [105, 5]), bytes(u32(P(0x10, 100, 0), 4, 1), 0, [0x10]), P(0x10, 1, 1), P(0x10, 0, 0), P(0x10, 1, 0), P(0x10, 0, 1)];
  const first = line([2, 2], [3, 2], 1, 1, true), second = line([1, 1], [9, 1], 1, 1, true);
  const entry = (start: number, n: number, label: string) => [f64(u32(u32(row(), 4, start), 8, n), 0, 0), f64(u32(row(), 4, 1), 10, 10), f64(row(), 0, 0), f64(row(), 0, 90), f64(row(), 1, 1), f64(row(), 1, 1), bytes(row(), 8, sj(label))];
  const body = [...line([0, 50], [1, 50]), ...insert];
  const u8 = new Uint8Array(build([...layers(['テスト']), u32(u32(row(), 4, 2), 8, body.length), u32(u32(u32(row(), 4, 0), 8, body.length), 12, 1), ...body,
    ...entry(0, first.length, 'abc'), ...entry(first.length, second.length, '1:1'), ...first, ...second]));
  for (const R of [DczReader, Ref.DczReader]) {
    const es = R.parse(u8.slice().buffer).entities() as CadLine[];
    expect(es.map(l => l.start().x).sort((a, b) => a - b)).toEqual([0, 102]);
  }
});

test('DczReader: 点がすべて同じ位置の 0x87 は、知らせずに飛ばす (rust と ref)', () => {
  nextId = 1;
  const rec = [...head(0x87, 5, 2, 1, [5, 5], [5, 5]), u32(P(0x87, 5, 5), 4, 3), P(0x87, 5, 5), P(0x87, 5, 5)];
  const u8 = new Uint8Array(build([...layers(['テスト']), ...line([0, 0], [1, 0]), ...rec]));
  for (const R of [DczReader, Ref.DczReader]) {
    const doc = R.parse(u8.slice().buffer);
    expect(doc.entities().map(e => e.constructor.name)).toEqual(['CadLine']);
    expect(doc._dcz!.counts['大きさ 0 の図形']).toBe(1);
    expect(doc._dcz!.ignored).toEqual({});
  }
});

test('DczReader: 種類 0xa4 は矢印の線。矢じりは 4 行目の点の側で、大きさは外形に合わせる (rust と ref)', () => {
  nextId = 1;
  const h = 2 * Math.sin(15 * Math.PI / 180);   // 長さ 2 の矢じりが線から離れる幅
  const rec = [...head(0xa4, 6, 2, 1, [0, -h], [20, h]), row(), row(), P(0xa4, 0, 0), P(0xa4, 20, 0)];
  const u8 = new Uint8Array(build([...layers(['テスト']), ...rec]));
  for (const R of [DczReader, Ref.DczReader]) {
    const es = R.parse(u8.slice().buffer).entities();
    expect(es.map(e => e.constructor.name)).toEqual(['CadLine', 'CadPolyline']);
    expect([(es[0] as CadLine).start().x, (es[0] as CadLine).end().x]).toEqual([0, 20]);
    const vs = (es[1] as CadPolyline).vertices().map(v => v.point);
    expect([vs[1]!.x, vs[1]!.y]).toEqual([0, 0]);
    expect(Math.abs(vs[0]!.y)).toBeCloseTo(h, 9);
    expect(vs[0]!.x).toBeCloseTo(2 * Math.cos(15 * Math.PI / 180), 9);
  }
});

test('DczReader: 9 行の形の 0xa4 は、7 行目の長さと角度の矢じりを描く (rust と ref)', () => {
  nextId = 1;
  const rec = [...head(0xa4, 9, 2, 1, [0, -1], [20, 1]), row(), row(), P(0xa4, 0, 0), P(0xa4, 20, 0), row(), P(0xa4, 3, 30), row()];
  const u8 = new Uint8Array(build([...layers(['テスト']), ...rec]));
  for (const R of [DczReader, Ref.DczReader]) {
    const es = R.parse(u8.slice().buffer).entities();
    expect(es.map(e => e.constructor.name)).toEqual(['CadLine', 'CadPolyline']);
    const vs = (es[1] as CadPolyline).vertices().map(v => v.point);
    expect([vs[1]!.x, vs[1]!.y]).toEqual([0, 0]);
    expect(vs[0]!.x).toBeCloseTo(3 * Math.cos(15 * Math.PI / 180), 9);
    expect(Math.abs(vs[0]!.y)).toBeCloseTo(3 * Math.sin(15 * Math.PI / 180), 9);
  }
});

test('DczReader: どこからも指されていない部品の中身は、部品の印の無い線も描かない (rust と ref)', () => {
  const entry = (start: number, n: number, label: string) => [f64(u32(u32(row(), 4, start), 8, n), 0, 0), f64(u32(row(), 4, 1), 10, 10), f64(row(), 0, 0), f64(row(), 0, 90), f64(row(), 1, 1), f64(row(), 1, 1), bytes(row(), 8, sj(label))];
  nextId = 1;
  const span = [u32(row(), 4, 1), ...line([1, 1], [9, 1])];
  const body = line([0, 50], [1, 50]);
  const u8 = new Uint8Array(build([...layers(['テスト']), ...body, ...entry(0, span.length, '1:1'), ...span]));
  for (const R of [DczReader, Ref.DczReader]) {
    const es = R.parse(u8.slice().buffer).entities().filter(e => e instanceof CadLine) as CadLine[];
    expect(es.map(l => [l.start().x, l.start().y])).toEqual([[0, 50]]);
  }
});

test('DczReader: 図形より前にある部分図 (0x22) が指す部品は描く (rust と ref)', () => {
  const entry = (start: number, n: number, label: string) => [f64(u32(u32(row(), 4, start), 8, n), 0, 0), f64(u32(row(), 4, 1), 10, 10), f64(row(), 0, 0), f64(row(), 0, 90), f64(row(), 1, 1), f64(row(), 1, 1), bytes(row(), 8, sj(label))];
  nextId = 1;
  const max = Number.MAX_VALUE;
  const sheet = [...head(0x22, 9, 1, 1, [max, max], [-max, -max]), bytes(u32(P(0x22, 0, 0), 4, 1), 0, [0x22]), P(0x22, 1, 1), ...Array.from({ length: 5 }, () => row())];
  const span = [u32(row(), 4, 1), ...line([1, 1], [9, 1])];
  const u8 = new Uint8Array(build([...layers(['テスト']), ...sheet, ...entry(0, span.length, '1:1'), ...span]));
  for (const R of [DczReader, Ref.DczReader]) {
    const es = R.parse(u8.slice().buffer).entities().filter(e => e instanceof CadLine) as CadLine[];
    expect(es.map(l => [l.start().x, l.start().y])).toEqual([[1, 1]]);
  }
});

test('DczReader: 削除の印の 0x22 だけが指す部品は、中の参照のまとまりも描かない (rust と ref)', () => {
  const entry = (start: number, n: number, label: string) => [f64(u32(u32(row(), 4, start), 8, n), 0, 0), f64(u32(row(), 4, 1), 10, 10), f64(row(), 0, 0), f64(row(), 0, 90), f64(row(), 1, 1), f64(row(), 1, 1), bytes(row(), 8, sj(label))];
  nextId = 1;
  const max = Number.MAX_VALUE;
  const sheet = [...head(0x22, 9, 1, 1, [max, max], [-max, -max]), bytes(u32(P(0x22, 0, 0), 4, 1), 0, [0x22]), P(0x22, 1, 1), ...Array.from({ length: 5 }, () => row())];
  sheet[0]![3] = 0x88;
  const span = [u32(row(), 4, 1), ...[...head(0x90, 3, 0, 1, [0, 0], [1, 1]), u32(bytes(row(), 0, [0x90]), 4, 1)], ...line([1, 1], [9, 1])];
  const body = line([0, 50], [1, 50]), inGroup = line([2, 2], [3, 2]);
  const other = line([3, 3], [4, 3]), n = inGroup.length;
  const table = [u32(u32(row(), 4, 3), 8, n + other.length), u32(u32(u32(row(), 0, 0x200), 4, 0), 8, n), u32(u32(u32(row(), 0, 0x200), 4, n), 8, other.length), ...inGroup, ...other];
  const u8 = new Uint8Array(build([...layers(['テスト']), ...body, ...sheet, ...entry(0, span.length, '1:1'), ...span, ...table]));
  for (const R of [DczReader, Ref.DczReader]) {
    const es = R.parse(u8.slice().buffer).entities().filter(e => e instanceof CadLine) as CadLine[];
    expect(es.map(l => [l.start().x, l.start().y])).toEqual([[0, 50]]);
  }
});

test('DczReader: 先の部品の中身に印が無くても、配置は指す番号の区画だけを描く (rust と ref)', () => {
  const entry = (start: number, n: number) => [f64(u32(u32(row(), 4, start), 8, n), 0, 0), f64(u32(row(), 4, 1), 10, 10), f64(row(), 0, 0), f64(row(), 0, 90), f64(row(), 1, 1), f64(row(), 1, 1), bytes(row(), 8, sj('1:1'))];
  nextId = 1;
  const insert = [...head(0x10, 7, 1, 1, [95, -5], [105, 5]), bytes(u32(P(0x10, 100, 0), 4, 1), 0, [0x10]), P(0x10, 1, 1), P(0x10, 0, 0), P(0x10, 1, 0), P(0x10, 0, 1)];
  const small = [u32(row(), 4, 1), ...line([1, 1], [2, 1])];
  const big = [u32(row(), 4, 1), ...line([0, 7], [9, 7], 1, 1, true), ...line([0, 8], [9, 8], 1, 1, true), ...line([0, 9], [9, 9], 1, 1, true)];
  const u8 = new Uint8Array(build([...layers(['テスト']), ...line([0, 50], [1, 50]), ...insert, ...entry(0, small.length), ...entry(small.length, big.length), ...small, ...big, ...Array.from({ length: 20 }, () => row())]));   // 後ろに行がある図面
  for (const R of [DczReader, Ref.DczReader]) {
    const es = R.parse(u8.slice().buffer).entities().filter(e => e instanceof CadLine) as CadLine[];
    expect(es.map(l => [l.start().x, l.start().y])).toEqual([[0, 50], [101, 1]]);
  }
});

test('DczReader: 置いた部品の中のまとまりの参照からも、指されていない部品の中の線は描かない (rust と ref)', () => {
  const entry = (start: number, n: number) => [f64(u32(u32(row(), 4, start), 8, n), 0, 0), f64(u32(row(), 4, 1), 10, 10), f64(row(), 0, 0), f64(row(), 0, 90), f64(row(), 1, 1), f64(row(), 1, 1), bytes(row(), 8, sj('1:1'))];
  nextId = 1;
  const ref = () => [...head(0x20, 3, 0, 1, [0, 0], [1, 1]), u32(bytes(row(), 0, [0x20]), 4, 1)];
  const insert = [...head(0x10, 7, 1, 1, [95, -5], [105, 5]), bytes(u32(P(0x10, 100, 0), 4, 1), 0, [0x10]), P(0x10, 1, 1), P(0x10, 0, 0), P(0x10, 1, 0), P(0x10, 0, 1)];
  const arrow = [u32(row(), 4, 1), ...ref(), ...line([1, 1], [2, 1], 1, 1, true)];
  const inGroup = line([0, 7], [9, 7]), other = line([0, 8], [9, 8]), n = inGroup.length;
  const unused = [u32(row(), 4, 1), u32(u32(row(), 4, 3), 8, n + other.length), u32(u32(u32(row(), 0, 0x200), 4, 0), 8, n), u32(u32(u32(row(), 0, 0x200), 4, n), 8, other.length), ...inGroup, ...other];
  const u8 = new Uint8Array(build([...layers(['テスト']), ...line([0, 50], [1, 50]), ...ref(), ...insert, ...entry(0, arrow.length), ...entry(arrow.length, unused.length), ...arrow, ...unused]));
  for (const R of [DczReader, Ref.DczReader]) {
    const es = R.parse(u8.slice().buffer).entities().filter(e => e instanceof CadLine) as CadLine[];
    expect(es.map(l => [l.start().x, l.start().y])).toEqual([[0, 50], [101, 1]]);
  }
});

test('DczReader: 中身の無い部品があっても、後ろの部品の中身は番号がずれない (rust と ref)', () => {
  const entry = (start: number, n: number) => [f64(u32(u32(row(), 4, start), 8, n), 0, 0), f64(u32(row(), 4, 1), 10, 10), f64(row(), 0, 0), f64(row(), 0, 90), f64(row(), 1, 1), f64(row(), 1, 1), bytes(row(), 8, sj('1:1'))];
  nextId = 1;
  const block = (def: Row[]) => [bytes(u32(row(), 4, 1), 8, sj('P')), u32(u32(row(), 4, 2), 8, def.length), u32(u32(row(), 8, def.length), 12, 1), ...def];
  const insert = [...head(0x10, 7, 1, 1, [95, -5], [105, 5]), bytes(u32(P(0x10, 100, 0), 4, 2), 0, [0x10]), P(0x10, 1, 1), P(0x10, 0, 0), P(0x10, 1, 0), P(0x10, 0, 1)];
  const parts = [[u32(row(), 4, 1), row()], block(line([1, 1], [2, 1])), block(line([1, 7], [9, 7]))];
  let start = 0;
  const table = parts.flatMap(p => { const e = entry(start, p.length); start += p.length; return e; });
  const u8 = new Uint8Array(build([...layers(['テスト']), ...line([0, 50], [1, 50]), ...insert, ...table, ...parts.flat(), row()]));
  for (const R of [DczReader, Ref.DczReader]) {
    const es = R.parse(u8.slice().buffer).entities().filter(e => e instanceof CadLine) as CadLine[];
    expect(es.map(l => [l.start().x, l.start().y])).toEqual([[0, 50], [101, 1]]);
  }
});

test('DczReader: 枠のあるサブシート (0x22) だけ、番号の項の中身を移動量だけ動かして描く (rust と ref)', () => {
  const entry = (start: number, n: number, label: string) => [f64(u32(u32(row(), 4, start), 8, n), 0, 0), f64(u32(row(), 4, 1), 10, 10), f64(row(), 0, 0), f64(row(), 0, 90), f64(row(), 1, 1), f64(row(), 1, 1), bytes(row(), 8, sj(label))];
  const max = Number.MAX_VALUE;
  for (const [min, hi, want] of [[[0, 0], [10, 10], [[0, 50], [14, -76]]], [[max, max], [-max, -max], [[0, 50]]]] as [[number, number], [number, number], number[][]][]) {
    nextId = 1;
    const sheet = [...head(0x22, 9, 1, 1, min, hi), bytes(u32(P(0x22, 13, -77), 4, 1), 0, [0x22]), P(0x22, 1, 1), ...Array.from({ length: 5 }, () => row())];
    const part = line([1, 1], [9, 1], 1, 1, true);
    const body = [...line([0, 50], [1, 50]), ...sheet];
    const u8 = new Uint8Array(build([...layers(['テスト']), u32(u32(row(), 4, 2), 8, body.length), u32(u32(u32(row(), 4, 0), 8, body.length), 12, 1), ...body,
      ...entry(0, part.length, '1:1'), ...part]));
    for (const R of [DczReader, Ref.DczReader]) {
      const es = R.parse(u8.slice().buffer).entities().filter(e => e instanceof CadLine) as CadLine[];
      expect(es.map(l => [l.start().x, l.start().y]).sort((a, b) => a[0]! - b[0]!)).toEqual(want);
    }
  }
});

test('DczReader: 部品の表の 1 件目に縮尺の文字が無くても数え、2 件目の部品を置いた所に描く (rust と ref)', () => {
  nextId = 1;
  const insert = [...head(0x10, 7, 1, 1, [95, -5], [105, 5]), bytes(u32(P(0x10, 100, 0), 4, 2), 0, [0x10]), P(0x10, 1, 1), P(0x10, 0, 0), P(0x10, 1, 0), P(0x10, 0, 1)];
  const first = line([2, 2], [3, 2], 1, 1, true);
  const second = [...line([1, 1], [9, 1], 1, 1, true), ...head(0x87, 5, 2, 1, [1, 1], [5, 5], true), u32(P(0x87, 1, 1), 4, 3), P(0x87, 5, 1), P(0x87, 3, 5)];
  const entry = (start: number, n: number, label: string, mark = 0) => [f64(u32(u32(u32(row(), 0, mark), 4, start), 8, n), 0, 0), f64(u32(row(), 4, 1), 10, 10), f64(row(), 0, 0), f64(row(), 0, 90), f64(row(), 1, 1), f64(row(), 1, 1), bytes(row(), 8, sj(label))];
  const body = [...line([0, 50], [1, 50]), ...insert];
  const u8 = new Uint8Array(build([...layers(['テスト']), u32(u32(row(), 4, 2), 8, body.length), u32(u32(u32(row(), 4, 0), 8, body.length), 12, 1), ...body,
    ...entry(0, first.length, 'abc'), ...entry(first.length, second.length, '1:1'), ...first, ...second]));
  // 1 件目の 7 行の先頭の 2 バイト目が 02 の図面
  nextId = 1;
  const u8b = new Uint8Array(build([...layers(['テスト']), u32(u32(row(), 4, 2), 8, body.length), u32(u32(u32(row(), 4, 0), 8, body.length), 12, 1), ...body,
    ...entry(0, first.length, 'abc', 0x200), ...entry(first.length, second.length, '1:1'), ...first, ...second]));
  for (const R of [DczReader, Ref.DczReader]) for (const data of [u8, u8b]) {
    const doc = R.parse(data.slice().buffer);
    const es = doc.entities();
    expect(es.map(e => e.constructor.name).sort()).toEqual(['CadLine', 'CadLine', 'CadPolyline']);
    expect((es.filter(e => e instanceof CadLine) as CadLine[]).map(l => l.start().x).sort((a, b) => a - b)).toEqual([0, 101]);
  }
});

// 【追加 0.13051】版 9 以降は、レイヤごとにまとめずファイルの順に描く。版 7 は付けない
test('版 9 以降はファイルの順に描く (版 7 は今までどおり)', () => {
  const v16 = DczReader.parse(build(doc1()));
  expect(v16._drawOrder).toBe(true);
  const b = new Uint8Array(build(doc1()));
  b.set([0x37, 0x20], 7);   // 「DynaCAD16」を「DynaCAD7 」にする
  const v7 = DczReader.parse(b.buffer);
  expect(v7._drawOrder).toBeFalsy();
});

test('DczReader: 用紙の色と RGB が同じペンだけ、用紙の明るさで白か黒にする (近い色はそのまま)', () => {
  nextId = 1;
  const palette = (bg: number[]) => {
    const pal = Array.from({ length: 256 }, () => [9, 9, 9]);
    pal[1] = bg; pal[2] = [0, 0, 0]; pal[3] = [255, 255, 255]; pal[4] = [bg[0], bg[1], bg[2] === 255 ? 254 : bg[2] + 1];   // ペン 2〜5
    const rows = [...layers(['テスト']), ...[1, 2, 3, 4].flatMap(p => line([0, p], [9, p], p + 1))];
    return DczReader.parse(build(rows, { palette: pal, bg })).entities().map(e => { const c = e.properties().color; return "#" + [c.r, c.g, c.b].map(v => v.toString(16).padStart(2, "0")).join(""); });
  };
  expect(palette([128, 0, 0])).toEqual(['#ffffff', '#000000', '#ffffff', '#800001']);
  expect(palette([129, 0, 0])).toEqual(['#000000', '#000000', '#ffffff', '#810001']);
  expect(palette([255, 255, 255])).toEqual(['#000000', '#000000', '#000000', '#fffffe']);
});

test('DczReader: 段が 100 % でない面は下と混ぜず、用紙の色と段で混ぜた色で不透明に塗る', () => {
  nextId = 1;
  const pal = Array.from({ length: 256 }, () => [9, 9, 9]);
  pal[1] = [200, 0, 0];
  const table = layers(['テスト']); table[0][11] = 1;
  const face = circle([0, 0], 10); face[0][11] = 4;
  const ents = DczReader.parse(build([...table, u32(u32(row(), 4, 2), 8, face.length), u32(u32(u32(row(), 4, 0), 8, face.length), 12, 1), ...face], { palette: pal, bg: [255, 255, 255] })).entities();
  const h = ents.find((e): e is CadHatch => e instanceof CadHatch)!;
  const c = h.properties().color;
  expect([c.r, c.g, c.b, h.properties().alpha ?? 1, h.printTint, h.printColor]).toEqual([228, 128, 128, 1, 0.5, '#c80000']);
});


// 【追加 0.13221】突き合わせ試験 (種 25) で見つけた食い違い: レイヤの番号が大きく、面の段を見るレイヤの表の行がファイルの外になる図面で、
//   凍結した前の読み取り (ref) だけが図形を落とした。rust/kernels と同じく、段が分からないだけにする
test('レイヤの表の行がファイルの外でも、図形は落とさない (rust と ref が同じ)', () => {
  nextId = 1;
  const recs = circle([0, 0], 40); recs[0][11] = 0;   // 段はレイヤの段
  const n = recs.length;
  const u8 = new Uint8Array(build([...layers(['テスト']), u32(u32(row(), 4, 2), 8, n), u32(u32(u32(row(), 4, 0), 8, n), 12, 200), ...recs]));
  const kinds = (d: unknown) => (d as { _entities: object[] })._entities.map(e => e.constructor.name);
  expect(kinds(DczReader.parse(u8.slice().buffer))).toEqual(['CadCircle']);
  expect(kinds(Ref.DczReader.parse(u8.slice().buffer))).toEqual(['CadCircle']);
});

test('版 7: 高さの行の無い字は、2 行は枠の高さから、1 行は 11 行目の値か枠の 0.8 倍。引出線の字は 3 で、矢を描く (rust と ref)', () => {
  nextId = 1;
  const t = text('A\nB', 0, 0, 14.875, 40), one = text('EF', 60, 0, 5, 20);
  const own = text('GH', 60, 20, 5, 20);
  t[11] = bytes(row(), 0, [0x8e]); one[11] = bytes(row(), 0, [0x8e]);   // 高さの行を無くす
  own[11] = f64(bytes(row(), 0, [0x8e]), 0, 3);   // 高さとして読める値
  // 引出線 (9 行): 字の位置、矢の長さと角度の行は 0、3 点 (1 点目の行に点の数)、本文
  const count = f64(bytes(u32(row(), 4, 3), 0, [0x93]), 2, 2);
  const leader = [...head(0x93, 9, 1, 1, [0, 0], [50, 25]), bytes(row(), 0, [0x93]), P(0x93, 20, 20), bytes(row(), 0, [0x93]), count, P(0x93, 15, 19), P(0x93, 40, 19), bytes(u32(bytes(row(), 0, [0x93]), 4, 1), 8, sj('CD'))];
  const u8 = build([...layers(['テスト']), ...t, ...one, ...own, ...leader]);
  new Uint8Array(u8).set([0x37, 0x20], 7);   // 「DynaCAD7」
  for (const R of [DczReader, Ref.DczReader]) {
    const es = R.parse(u8.slice(0)).entities() as unknown as Array<{ txt?: string; height: () => number }>;
    expect(es.filter(e => e.txt).map(e => +e.height().toFixed(6))).toEqual([7, 7, 4, 3, 3]);
    expect(es.filter(e => e.constructor.name === 'CadPolyline').length).toBe(2);
  }
});

// 【追加】版 7 の形の文字: 書体名の行 (14 行目) の頭も本文と同じ 0x8e。空の行をはさんだ 16 行目が本文
test('版 7 の形の文字は、書体の名前ではなく本文を出す (rust と ref)', () => {
  nextId = 1;
  const rs = text('本', 10, 20, 3, 8);
  for (const r of rs.slice(14, 17)) r[0] = 0x8e;   // 書体名・空・本文の行の頭を同じにする
  rs[14].set([0x8e, 0, 0, 0, 1, 0, 0, 0]);
  rs[16].set(sj('ABC'), 8);
  const u8 = new Uint8Array(build([...layers(['テスト']), ...rs]));
  const texts = (d: unknown) => (d as { _entities: Array<{ txt?: string }> })._entities.map(e => e.txt);
  expect(texts(DczReader.parse(u8.slice().buffer))).toEqual(['ABC']);
  expect(texts(Ref.DczReader.parse(u8.slice().buffer))).toEqual(['ABC']);
});

// 【追加】部品の中身でペン 0・12 バイト目が 0xFF でない記録は、定義した側のレイヤの色。そのレイヤが非表示でも、置いた側が表示なら描く
test('部品の中の線は、定義した側のレイヤが非表示でも、置いた側のレイヤに載せて定義した側の色で描く (rust と ref)', () => {
  nextId = 1;
  const insert = [...head(0x10, 7, 1, 1, [95, -5], [105, 5]), bytes(u32(P(0x10, 100, 0), 4, 1), 0, [0x10]), P(0x10, 1, 1), P(0x10, 0, 0), P(0x10, 1, 0), P(0x10, 0, 1)];
  const def = line([1, 1], [9, 1], 0, 1, true); def[0][12] = 1;
  const mark = [...head(0x85, 4, 0, 1, [1, 2], [2, 3], true), P(0x85, 2, 3), P(0x85, 1, 0)]; mark[0][12] = 1; mark[0][10] = 0;   // 点の印も同じ規則 (線種の欄は 0)
  def.push(...mark);
  const part = [bytes(u32(row(), 4, 1), 8, sj('P')), u32(u32(row(), 4, 2), 8, def.length), u32(u32(row(), 8, def.length), 12, 2), ...def];
  const table = layers(['テスト', '図面']); table[0][15] = 0x80; table[3][15] = 0; table[3][10] = 5;   // 2 番目のレイヤは非表示で、線種は実線でない
  const size = [f64(u32(u32(row(), 4, 0), 8, part.length), 0, 0), f64(u32(row(), 4, 1), 10, 10), f64(row(), 0, 0), f64(row(), 0, 90), f64(row(), 1, 1), f64(row(), 1, 1), bytes(row(), 8, sj('1:1'))];
  const body = [...line([0, 50], [1, 50]), ...insert];
  const rows: Row[] = [...table, u32(u32(row(), 4, 2), 8, body.length), u32(u32(u32(row(), 4, 0), 8, body.length), 12, 1), ...body, ...size, ...part];
  const u8 = new Uint8Array(build(rows));
  for (const R of [DczReader, Ref.DczReader]) {
    const doc = R.parse(u8.slice().buffer);
    const ls = doc.entities().filter((e): e is CadLine => e instanceof CadLine);
    expect(ParseWarn.snapshot().samples).toEqual([]);
    const cross = ls.filter(x => x.start().y > 2);
    expect(cross.filter(x => x.start().x > 50).map(x => [x.properties().lineTypeName, doc.layer(x.properties().layerName)?.visible])).toEqual([['CONTINUOUS', true], ['CONTINUOUS', true]]);
    const l = ls.find(x => x.start().x > 50)!;
    expect(l, R === DczReader ? 'rust' : 'ref').toBeDefined();
    expect(doc.layer(l.properties().layerName)?.visible).toBe(true);
    expect(l.properties().color.isByLayer()).toBe(false);
  }
});
