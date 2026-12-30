// @vitest-environment happy-dom
// 0.977 8 回目のコード全体レビュー (0.969〜0.976 で大きく変わった Shapefile・DWG・DXF・SXF・TIFF と画面側) の直しの試験。
// 見本はここで小さく組み立てる (リポジトリに見本のファイルは入れない)。直す前 (0.976) はどれも落ちる
import { describe, expect, test } from 'vitest';
import { CadBlock, CadColor, CadDocument, CadHatch, CadInsert, CadLayer, CadLine, CadMtext, CadPoint, CadPolyline, CadText, DxfReader, EntityProperties, P21Reader, Point2D, SfcReader, ShpReader, shxMaxBytes } from '../../src/cad-engine/index';
import { SxfHatchParser } from './ref/sxf-10971/sxf-hatch';   // 【変更 0.10973】パターンの格子は部品 (sxf_feat.rs)。前の TS の確かめ
import { DwgHelpers } from '../../src/cad-engine/dwg/helpers';
import { assembleVia } from './dwg-r2004-secs-make';   // 【変更 0.11461】assemblePages は部品に移した
import { buildTolerance } from '../../src/cad-engine/common/annot';
import { obliqueDeg } from './ref/annot-ts';   // 【変更 0.11113】本体は dwg_ent.rs の oblique_deg
import { CadRenderer } from '../../src/app/formats/cad/cad-renderer';
import { ShpEncoding } from '../../src/app/formats/geo/shapefile-view';
import { TiffDecoder } from '../../src/tiff/tiff-decoder';
import { makeShp } from './shp-make';

const ab = (u: Uint8Array) => u.buffer.slice(u.byteOffset, u.byteOffset + u.byteLength) as ArrayBuffer;
const ascii = (s: string) => ab(new TextEncoder().encode(s));
const sec = (name: string, body: string[]) => ['0', 'SECTION', '2', name, ...body, '0', 'ENDSEC'];
const dxf = (ents: string[], blocks: string[] = []) => ascii([...(blocks.length ? sec('BLOCKS', blocks) : []), ...sec('ENTITIES', ents), '0', 'EOF', ''].join('\n'));

// ---- 小さな TIFF ----
const { decodeCCITT, decodeLZW, decodeThunder, decodeNext, jpegFrame, jpegWithAdobe, ojpegHeader } = TiffDecoder._internal;

// ---- 小さな TIFF を組み立てる (リトルエンディアン、IFD は 1 つ以上) ----
type Tag = [number, number, number[]];   // [番号, 型, 値]
const TSIZE: Record<number, number> = { 1: 1, 3: 2, 4: 4, 5: 4, 13: 4, 16: 8 };   // 5 (RATIONAL) は分子・分母を並べて渡す
function makeTiff(ifds: { tags: Tag[]; data: Uint8Array[] }[]) {
  const chunks: number[] = [0x49, 0x49, 42, 0, 0, 0, 0, 0];
  const u32 = (v: number) => [v & 255, (v >> 8) & 255, (v >> 16) & 255, (v >>> 24) & 255];
  const setU32 = (at: number, v: number) => { u32(v).forEach((b, i) => { chunks[at + i] = b; }); };
  let prevNext = 4;
  for (const ifd of ifds) {
    const offs: number[] = [];
    for (const d of ifd.data) { offs.push(chunks.length); d.forEach(b => chunks.push(b)); if (chunks.length & 1) chunks.push(0); }
    const tags: Tag[] = ifd.tags.filter(t => t[0] !== 273 && t[0] !== 279);
    tags.push([273, 4, offs], [279, 4, ifd.data.map(d => d.length)]);
    tags.sort((a, b) => a[0] - b[0]);
    // 長い値は IFD の前に置く
    const where: number[] = [];
    for (const [, type, vals] of tags) {
      const bytes = valBytes(type, vals);
      if (bytes.length > 4) { where.push(chunks.length); bytes.forEach(b => chunks.push(b)); if (chunks.length & 1) chunks.push(0); }
      else where.push(-1);
    }
    const at = chunks.length;
    setU32(prevNext, at);
    chunks.push(tags.length & 255, tags.length >> 8);
    tags.forEach(([code, type, vals], i) => {
      chunks.push(code & 255, code >> 8, type, 0, ...u32(type === 5 ? vals.length / 2 : vals.length));
      const bytes = valBytes(type, vals);
      if (where[i] >= 0) chunks.push(...u32(where[i]));
      else { const b4 = bytes.concat([0, 0, 0, 0]).slice(0, 4); chunks.push(...b4); }
    });
    prevNext = chunks.length;
    chunks.push(0, 0, 0, 0);
  }
  return Uint8Array.from(chunks).buffer;
}
function valBytes(type: number, vals: number[]) {
  const out: number[] = [];
  for (const v of vals) {
    const n = TSIZE[type];
    for (let i = 0; i < n; i++) out.push(Math.floor(v / 2 ** (8 * i)) & 255);
  }
  return out;
}
const base = (w: number, h: number, bps: number[], photometric: number, extra: Tag[] = [], comp = 1): Tag[] => [
  [256, 3, [w]], [257, 3, [h]], [258, 3, bps], [259, 3, [comp]], [262, 3, [photometric]], [277, 3, [bps.length]], [278, 3, [h]], ...extra,
];
/** ビット列 (MSB から) にまとめる */
function packBits(vals: number[], bps: number, rowSamples: number) {
  const rows = Math.ceil(vals.length / rowSamples), rowBytes = Math.ceil(rowSamples * bps / 8);
  const out = new Uint8Array(rows * rowBytes);
  for (let r = 0; r < rows; r++) {
    let bit = 0;
    for (let i = 0; i < rowSamples; i++) {
      const v = vals[r * rowSamples + i];
      for (let b = bps - 1; b >= 0; b--, bit++) if ((v >> b) & 1) out[r * rowBytes + (bit >> 3)] |= 0x80 >> (bit & 7);
    }
  }
  return out;
}
const bitsToBytes = (s: string) => Uint8Array.from({ length: Math.ceil(s.length / 8) }, (_, i) => parseInt(s.slice(i * 8, i * 8 + 8).padEnd(8, '0'), 2));
const px = (r: { rgba: Uint8Array; width: number }, x: number, y: number) => Array.from(r.rgba.subarray((y * r.width + x) * 4, (y * r.width + x) * 4 + 4));

// ---- 画面の描く順を控える (canvas のふり) ----
function fakeCanvas(log: string[]) {
  const ctx: any = new Proxy({}, { get: (t: any, k: string) => k in t ? t[k] : (k === 'measureText' ? () => ({ width: 10 }) : (k === 'canvas' ? fake : (...a: any[]) => { if (['fill', 'fillText', 'stroke'].includes(k)) log.push(k + (k === 'fillText' ? ':' + a[0] : '')); return undefined; })), set: (t: any, k: string, v: any) => { t[k] = v; return true; } });
  const fake: any = { width: 800, height: 600, clientWidth: 800, clientHeight: 600, style: {}, getContext: () => ctx, getBoundingClientRect: () => ({ left: 0, top: 0, width: 800, height: 600 }), addEventListener() {}, removeEventListener() {} };
  return fake;
}

describe('Shapefile', () => {
  const pt = () => { const b = new ArrayBuffer(128), d = new DataView(b); d.setInt32(0, 9994, false); d.setInt32(24, 64, false); d.setInt32(28, 1000, true); d.setInt32(32, 1, true);
    d.setInt32(100, 1, false); d.setInt32(104, 10, false); d.setInt32(108, 1, true); d.setFloat64(112, 1, true); d.setFloat64(120, 2, true); return b; };
  test('APP-1 小さい .shp と大きい .shx で同じ記録を何度も読ませない', () => {
    const N = 1000, shx = new ArrayBuffer(100 + 8 * N), x = new DataView(shx);
    x.setInt32(0, 9994, false); x.setInt32(24, (100 + 8 * N) / 2, false); x.setInt32(32, 1, true);
    for (let i = 0; i < N; i++) { x.setInt32(100 + i * 8, 50, false); x.setInt32(104 + i * 8, 10, false); }
    const doc = ShpReader.parse(pt(), 'a.shp', shx);
    expect(doc.entities().length).toBe(1);
    expect(doc._shp!.index).toBe('shx-bad');
    expect(shxMaxBytes(128)).toBe(116);   // 記録 (12 バイト以上) は 2 つまで
    // 大きさは足りても同じ位置の繰り返しは断る
    const shp2 = makeShp(1, [[1, 2], [3, 4]]), shx2 = new Uint8Array(116); shx2.set(shp2.subarray(0, 100));
    const v2 = new DataView(shx2.buffer); v2.setInt32(24, 58, false); for (const i of [0, 1]) { v2.setInt32(100 + i * 8, 50, false); v2.setInt32(104 + i * 8, 10, false); }
    expect(ShpReader.parse(ab(shp2), 'a.shp', shx2.buffer)._shp!.indexNote).toMatch(/重なっています/);
  });
  test('SHP-2 記録の足りない索引・空の索引は使わず本体を頭から読む', () => {
    const shp = makeShp(1, [[1, 2], [3, 4], [5, 6]]), b = ab(shp);
    const empty = new Uint8Array(100); empty.set(shp.subarray(0, 100)); new DataView(empty.buffer).setInt32(24, 50, false);
    const d1 = ShpReader.parse(b, 'a.shp', empty.buffer);
    expect([d1._shp!.records, d1._shp!.index]).toEqual([3, 'shx-bad']);
    const one = new Uint8Array(108); one.set(shp.subarray(0, 100)); const x = new DataView(one.buffer); x.setInt32(24, 54, false); x.setInt32(100, 50, false); x.setInt32(104, 10, false);
    const d2 = ShpReader.parse(b, 'a.shp', one.buffer);
    expect([d2._shp!.records, d2._shp!.index, d2.entities().length]).toEqual([3, 'shx-bad', 3]);
    expect(d2._shp!.indexNote).toMatch(/少なく/);
  });
  test('SHP-3 3D も索引の位置で読む (記録の間に空きのある本体)', () => {
    const shp = makeShp(13, [[[[0, 0], [1, 1]]], [[[2, 2], [3, 3]]]]);
    const dv = new DataView(shp.buffer, shp.byteOffset);
    const len1 = 8 + dv.getInt32(104, false) * 2;
    const g = new Uint8Array(shp.length + 16); g.set(shp.subarray(0, 100 + len1)); g.set(shp.subarray(100 + len1), 100 + len1 + 16);
    new DataView(g.buffer).setInt32(24, g.length / 2, false);
    const shx = new Uint8Array(116); shx.set(g.subarray(0, 100)); const x = new DataView(shx.buffer); x.setInt32(24, 58, false);
    x.setInt32(100, 50, false); x.setInt32(104, dv.getInt32(104, false), false);
    x.setInt32(108, (100 + len1 + 16) / 2, false); x.setInt32(112, new DataView(g.buffer).getInt32(100 + len1 + 16 + 4, false), false);
    const d = ShpReader.parse(g.buffer, 'a.shp', shx.buffer);
    expect([d._shp!.records, d._shp!.index]).toEqual([2, 'shx']);
    expect(ShpReader.read3d(g.buffer, 1000, d._shp!.offsets)!.lines.length).toBe(2);
  });
  test('SHP-4 部分の数が負の記録で Z・M を読んでも例外にしない', () => {
    const b = new Uint8Array(8 + 60), v = new DataView(b.buffer);
    v.setInt32(4, 30, false); v.setInt32(8, 13, true); v.setInt32(8 + 36, -100, true); v.setInt32(8 + 40, 10, true);
    expect(ShpReader.recordZM(v, 0)).toBeNull();
  });
  test('SHP-1 中国語・ロシア語の言語ドライバ ID は Shift_JIS より先にする (日本語の ID・1252 は今までどおり)', () => {
    const gbk = Uint8Array.from([177, 177, 190, 169, 202, 208, 179, 175, 209, 244, 199, 248, 181, 192, 194, 183]);   // 北京市朝阳区道路
    expect(ShpEncoding.resolve(null, 0x4D, gbk).enc).toBe('gbk');
    const sj = Uint8Array.from([0x93, 0xb9, 0x98, 0x48]);   // 「道路」(Shift_JIS)
    expect(ShpEncoding.resolve(null, 0x03, sj).enc).toBe('shift_jis');
  });
});

describe('TIFF', () => {
  test('TIFF-1 CCITT のパレットの TIFF は色の番号で引く', async () => {
    const data = bitsToBytes('00110101' + '000101');   // MH: 白 0 + 黒 8
    const map = [0xFFFF, 0, 0, 0, 0, 0xFFFF];
    const r = await TiffDecoder.decode(makeTiff([{ tags: base(8, 1, [1], 3, [[320, 3, map]], 2), data: [data] }]), 0);
    expect(px(r, 0, 0)).toEqual([0, 0, 255, 255]);
  });
  test('TIFF-2 半端なビット数で、小さなファイルから大きな数の並びを確保しない', async () => {
    const buf = makeTiff([{ tags: base(11000, 10000, [9, 9, 9], 2), data: [Uint8Array.of(0, 0)] }]);
    await expect(TiffDecoder.decode(buf, 0)).rejects.toThrow(/大きすぎ/);
  });
  test('TIFF-2 半端なビット数の値は今までどおり (9 ビット・符号なし)', async () => {
    const r = await TiffDecoder.decode(makeTiff([{ tags: base(2, 1, [9], 1), data: [packBits([0, 511], 9, 2)] }]), 0);
    expect([r.rgba[0], r.rgba[4]]).toEqual([0, 255]);
  });
  test('TIFF-3 RGB に写し残された YCbCr の黒白の基準 (532) は見ない', async () => {
    const tags: Tag[] = [[284, 3, [1]], [532, 5, [0, 1, 255, 1, 128, 1, 255, 1, 128, 1, 255, 1]]];
    const r = await TiffDecoder.decode(makeTiff([{ tags: base(1, 1, [8, 8, 8], 2, tags), data: [Uint8Array.of(10, 20, 30)] }]), 0);
    expect(px(r, 0, 0)).toEqual([10, 20, 30, 255]);
  });
});

describe('DWG', () => {
  test('DWG-1 遠くの位置を書いたページ 1 つで大きな区画を確保しない', () => {
    const map = new Uint8Array(20 + 96 + 16), dv = new DataView(map.buffer);
    dv.setInt32(0, 1, true);
    dv.setBigUint64(20, 0n, true); dv.setInt32(28, 1, true); dv.setInt32(32, 0x7400, true); dv.setInt32(40, 1, true);
    const name = 'AcDb:Header'; for (let i = 0; i < name.length; i++) map[20 + 32 + i] = name.charCodeAt(i);
    dv.setInt32(116, 7, true); dv.setInt32(120, 16, true); dv.setBigUint64(124, BigInt(250 * 1024 * 1024), true);
    const secs = DwgHelpers.readR2004DataSections(new Uint8Array(64), map, [{ id: 7, addr: 0 }], ['AcDb:Header']);
    expect(secs.get('AcDb:Header')!.length).toBe(16);
    // 普通の飛び (0 のページ 1 つ分) は今までどおり位置に置く
    const a = assembleVia([{ data: new Uint8Array(4).fill(1), start: 0 }, { data: new Uint8Array(4).fill(2), start: 8 }], 0);
    expect(Array.from(a)).toEqual([1, 1, 1, 1, 0, 0, 0, 0, 2, 2, 2, 2]);
  });
  test('DWG-2 MULTILEADER の矢印・折れの長さに尺度を二度掛けない (DXF と同じ)', () => {
    const m: any = { roots: [{ conn: [10, 0, 0], dir: [1, 0, 0], doglegLen: 3.6, lines: [[[0, 0, 0]]] }], lineHandles: 0, scale: 10, textHeight: 25, arrowSize: 25, landingGap: 20,
      text: { content: 'A', loc: [12, 0, 0], dir: [1, 0, 0], rot: 0, width: 0, height: 0, spacing: 1, color: { index: 256, rgb: null }, align: 0 }, block: null,
      leaderType: 1, leaderColor: { index: 256, rgb: null }, landing: true, dogleg: true, landingDist: 0.36, styleArrowSize: 2.5 };
    const s = DwgHelpers.mleaderSpec(m, null);
    expect(s.arrowSize).toBe(25);
    expect(s.leaders[1].pts[1].x).toBeCloseTo(13.6);
    expect(DwgHelpers.mleaderSpec({ ...m, arrowSize: 0 }, null).arrowSize).toBe(25);   // 様式の既定値 2.5 × 尺度 10
  });
  test('DWG-5 左へ傾けた文字 (345° = -15°) も斜体にする', () => {
    expect(obliqueDeg(345)).toBeCloseTo(-15);
    expect(obliqueDeg(15)).toBeCloseTo(15);
    expect(obliqueDeg(-15)).toBeCloseTo(-15);
  });
});

describe('DXF', () => {
  test('DXF-M1 MESH の辺は 94 の数 × 2 の 90 (両端)', async () => {
    const e = (await DxfReader.parse(dxf(['0', 'MESH', '8', '0', '100', 'AcDbSubDMesh', '71', '2', '72', '0', '91', '0', '92', '4',
      '10', '0', '20', '0', '30', '0', '10', '10', '20', '0', '30', '0', '10', '10', '20', '10', '30', '0', '10', '0', '20', '10', '30', '0',
      '93', '5', '90', '4', '90', '0', '90', '1', '90', '2', '90', '3',
      '94', '4', '90', '0', '90', '1', '90', '1', '90', '2', '90', '2', '90', '3', '90', '3', '90', '0', '95', '0', '90', '0']), 'a.dxf')).entities();
    expect(e.filter(x => x instanceof CadLine).length).toBe(4);
  });
  test('ANN-T1 真上を向いた幾何公差は 90° に回した枠', () => {
    const p = EntityProperties.of('0', '0', CadColor.byIndex(7), '', -1);
    const out = buildTolerance('{\\Fgdt;j}%%v0.1', new Point2D(0, 0), new Point2D(0, 1), 2.5, 0.625, p);
    const t = out.find(x => x instanceof CadText) as CadText;
    expect(t.rot).toBeCloseTo(90);
    const pl = out.find(x => x instanceof CadPolyline) as CadPolyline;
    const xs = pl.verticesArr.map(v => v.point.x);
    // 枠は軸にそろう (45° の菱形でない): 頂点の x はどれも 2 種類だけ
    expect(new Set(xs.map(v => Math.round(v * 1e6))).size).toBe(2);
  });
  test('PP-D1 寸法の文字が空白 1 つなら測った値を出さない', async () => {
    const blocks = ['0', 'BLOCK', '8', '0', '2', '*D1', '70', '1', '10', '0', '20', '0', '3', '*D1',
      '0', 'LINE', '8', '0', '10', '0', '20', '5', '11', '10', '21', '5',
      '0', 'POINT', '8', 'DEFPOINTS', '10', '0', '20', '0', '0', 'POINT', '8', 'DEFPOINTS', '10', '10', '20', '0', '0', 'ENDBLK', '8', '0'];
    const mk = (t: string) => DxfReader.parse(dxf(['0', 'DIMENSION', '8', '0', '2', '*D1', '10', '10', '20', '5', '11', '5', '21', '6', '70', '32', '1', t, '13', '0', '23', '0', '14', '10', '24', '0'], blocks), 'a.dxf');
    const texts = async (t: string) => (await mk(t)).blocks()['*D1'].entities().filter(e => e instanceof CadMtext).map(e => (e as CadMtext).txt);
    expect(await texts(' ')).toEqual([]);
    expect(await texts('')).toEqual(['10']);
  });
  test('DXF-H1 押し出しが (0,0,-1) のハッチングは模様の線も裏返す', async () => {
    const doc = await DxfReader.parse(dxf(['0', 'HATCH', '8', '0', '10', '0', '20', '0', '30', '0', '210', '0', '220', '0', '230', '-1', '2', 'ANSI31', '70', '0', '71', '0',
      '91', '1', '92', '2', '72', '0', '73', '1', '93', '4', '10', '0', '20', '0', '10', '10', '20', '0', '10', '10', '20', '10', '10', '0', '20', '10', '97', '0',
      '75', '1', '76', '1', '52', '45', '41', '1', '77', '0', '78', '1', '53', '45', '43', '5', '44', '0', '45', '-2.2', '46', '2.2', '79', '0', '98', '0']), 'a.dxf');
    const h = doc.entities()[0] as CadHatch;
    const l = h.patLines![0];
    expect([Math.round(l.a), l.x, l.dx, l.dy]).toEqual([135, -5, 2.2, 2.2]);
    expect(Math.round(h.ang)).toBe(135);
  });
});

describe('SXF', () => {
  const enc = (s: string) => ascii(s);
  const F = (n: number, s: string) => `/*SXF\n#${n} = ${s}\nSXF*/\n`;
  const HEAD = "ISO-10303-21;\nHEADER;\nFILE_DESCRIPTION(('SCADEC level2 feature_mode'),'2;1');\nFILE_NAME('a.sfc','t',(''),(''),'x$$3.1','t','');\nFILE_SCHEMA(('ASSOCIATIVE_DRAUGHTING'));\nENDSEC;\nDATA;\n";
  test('SXF-1 辺の多い外形のタイルのハッチングも速く終わる', () => {
    const N = 2000, loop: any[] = [];
    for (let i = 0; i < N; i++) { const a = 2 * Math.PI * i / N; loop.push(new Point2D(1000 + 1000 * Math.cos(a), 1000 + 1000 * Math.sin(a))); }
    const t0 = Date.now();
    const segs = SxfHatchParser.tileSegments('sxf_hatch_style_7_symbol', 0, 0, 5, 0, 5, 90, 0.025, 0.025, 0, [loop])!;
    expect(Date.now() - t0).toBeLessThan(15000);
    expect(segs.length).toBeGreaterThan(100000);
    // 切り取った線分は外形の内側
    for (const [a, b] of segs.slice(0, 2000)) for (const p of [a, b]) expect(Math.hypot(p.x - 1000, p.y - 1000)).toBeLessThan(1000 + 1e-6);
  });
  test('SXF-1 タイルの切り取りは今までと同じ (0.976 と同じ数の線分)', () => {
    // 0.976 の実装で数えた数 (外形 1 つ・中抜き 1 つ、馬踏み・あじろ)
    const sq = [new Point2D(0, 0), new Point2D(10, 0), new Point2D(10, 10), new Point2D(0, 10)];
    const holed = [[new Point2D(0, 0), new Point2D(30, 0), new Point2D(30, 20), new Point2D(0, 20)], [new Point2D(5, 5), new Point2D(15, 5), new Point2D(10, 15)]];
    const n = (sym: string, L: Point2D[][]) => SxfHatchParser.tileSegments(sym, 1, 2, 5, 0, 5, 90, 0.025, 0.025, 17, L)!.length;
    expect([n('sxf_hatch_style_7_symbol', [sq]), n('sxf_hatch_style_7_symbol', holed), n('sxf_hatch_style_8_symbol', [sq]), n('sxf_hatch_style_8_symbol', holed)]).toEqual([24, 115, 42, 199]);   // 【変更 0.13941】あじろ (_8) は図の寸法どおりの 7 本にした (前は近似の 6 本で 34・165)
  });
  test('SXF-2 A に比べて長いクロソイドもすぐ描き、形は今までどおり', async () => {
    const t0 = Date.now();
    const doc: any = await SfcReader.parse(enc(HEAD + F(1, "drawing_sheet_feature(\\'s\\','3','1','0','0')") + F(2, "clothoid_feature('1','1','1','1','0','0','1','0','0','0','10000')") + "ENDSEC;\nEND-ISO-10303-21;\n"), 'a.sfc');
    expect(Date.now() - t0).toBeLessThan(3000);
    expect(doc.entities().length).toBe(1);
    // A=100・L=100 の終点 (フレネル積分の値: x = 97.529、y = 16.371)
    const doc2: any = await SfcReader.parse(enc(HEAD + F(1, "drawing_sheet_feature(\\'s\\','3','1','0','0')") + F(2, "clothoid_feature('1','1','1','1','0','0','100','0','0','0','100')") + "ENDSEC;\nEND-ISO-10303-21;\n"), 'a.sfc');
    const v = (doc2.entities()[0] as CadPolyline).verticesArr, e = v[v.length - 1].point;
    expect(e.x).toBeCloseTo(97.529, 2);
    expect(e.y).toBeCloseTo(16.371, 2);
  });
  const p21 = (body: string) => P21Reader.parse(enc(`ISO-10303-21;\nHEADER;\nFILE_DESCRIPTION(('SCADEC level2 AP202_mode'),'2;1');\nFILE_NAME('a.p21','t',(''),(''),'x','t','');\nFILE_SCHEMA(('ASSOCIATIVE_DRAUGHTING'));\nENDSEC;\nDATA;\n${body}\nENDSEC;\nEND-ISO-10303-21;\n`), 'a.p21') as Promise<any>;
  const AREA = "#1=CARTESIAN_POINT('',(0.,0.));\n#2=CARTESIAN_POINT('',(100.,0.));\n#3=CARTESIAN_POINT('',(100.,100.));\n#4=CARTESIAN_POINT('',(0.,100.));\n#5=POLYLINE('',(#1,#2,#3,#4,#1));\n#6=ANNOTATION_FILL_AREA('',(#5));\n";
  const STY = "#30=FILL_AREA_STYLE('',(#20));\n#31=PRESENTATION_STYLE_ASSIGNMENT((#30));\n#32=STYLED_ITEM('',(#31),#6);";
  test('SXF-3 P21 のタイル・旧版の既定義ハッチングを黒の塗りつぶしにしない', async () => {
    const tiles = await p21(AREA + "#20=FILL_AREA_STYLE_TILES('',#21,(#22),0.25);\n#21=TWO_DIRECTION_REPEAT_FACTOR('',#23,#24);\n#22=EXTERNALLY_DEFINED_TILE('sxf_hatch_style_7_symbol',#25);\n" + STY);
    expect(tiles.entities().map((e: any) => e.constructor.name)).toEqual(['CadPolyline']);
    const legacy = await p21(AREA + "#20=EXTERNALLY_DEFINED_HATCH_STYLE('sxf_hatch_style_1',#25);\n" + STY);
    const h = legacy.entities()[0] as CadHatch;
    expect([h.hType, h.pattern, h.ang]).toEqual([CadHatch.HatchType.PREDEFINED, 'sxf_hatch_style_1', 45]);
    const area = await p21(AREA + "#20=EXTERNALLY_DEFINED_HATCH_STYLE('Area_control',#25);\n" + STY);
    expect(area.entities()).toEqual([]);
  });
  test('SXF-4 P21 の点マーカ「dot」もレイヤに載る', async () => {
    const doc = await p21("#1=CARTESIAN_POINT('',(10.,20.));\n#2=DIRECTION('',(1.,0.));\n#3=AXIS2_PLACEMENT_2D('',#1,#2);\n#4=PRE_DEFINED_POINT_MARKER_SYMBOL('dot');\n#5=SYMBOL_TARGET('',#3,1.,1.);\n#6=DEFINED_SYMBOL('',#4,#5);\n#7=STYLED_ITEM('',(),#6);\n#8=PRESENTATION_LAYER_ASSIGNMENT('L1','',(#7));");
    const pts = doc.entities().filter((e: any) => e instanceof CadPoint);
    expect(pts.length).toBe(1);
    expect(pts[0].properties().layerName).toBe('L1');
  });
  test('SXF-5 外部定義シンボルの名前の文字は用紙の上の大きさ (部分図の縮尺を受けない)', async () => {
    const doc: any = await SfcReader.parse(enc(HEAD + F(1, "drawing_sheet_feature(\\'s\\','3','1','420','297')") + F(2, "layer_feature(\\'L\\','1')") +
      F(3, "externally_defined_symbol_feature('1','0','1',\\'sym\\','5','5','0','1')") + F(4, "sfig_org_feature(\\'P\\','1')") +
      F(5, "sfig_locate_feature('1',\\'P\\','100','100','0','0.01','0.01')") + "ENDSEC;\nEND-ISO-10303-21;\n"), 'a.sfc');
    const ins = doc.entities().find((e: any) => e instanceof CadInsert);
    const { DocumentPostProcessor } = await import('../../src/cad-engine/index');
    const out = DocumentPostProcessor.transformInsertEntities(ins, doc.blocks()[ins.blockName()], doc.blocks(), 0);
    const t = out.find((e: any) => e instanceof CadText) as CadText;
    expect(t.h).toBeCloseTo(1);
  });
});

describe('画面 (CAD の描画)', () => {
  test('APP-2 WIPEOUT は定義の順に描く (後ろの別のレイヤの文字を隠さない)', async () => {
    const doc = await DxfReader.parse(dxf([
      '0', 'LINE', '8', 'TXT', '10', '0', '20', '5', '11', '10', '21', '5',
      '0', 'WIPEOUT', '8', 'MASK', '10', '0', '20', '0', '11', '10', '21', '0', '12', '0', '22', '10', '13', '1', '23', '1',
      '70', '7', '280', '1', '71', '1', '91', '2', '14', '-0.5', '24', '-0.5', '14', '0.5', '24', '0.5',
      '0', 'TEXT', '8', 'TXT', '10', '2', '20', '4', '40', '1', '1', 'ONTOP',
    ]), 'a.dxf');
    const log: string[] = [];
    const r: any = new CadRenderer(fakeCanvas(log), true);
    r.render(doc); log.length = 0;
    r.renderEntitiesByLayer(r._byLayerCache, 1);
    const iFill = log.indexOf('fill'), iText = log.indexOf('fillText:ONTOP');
    expect(iFill).toBeGreaterThanOrEqual(0);
    expect(iText).toBeGreaterThan(iFill);
  });
  test('APP-3 SXF: 非表示のレイヤに置いた部分図の配置のレイヤを一覧に出す', () => {
    const P = (l: string) => EntityProperties.of('1', l, CadColor.byIndex(1), 'CONTINUOUS', 0.25);
    const blk = new CadBlock('SFIG', new Point2D(0, 0), [new CadLine(new Point2D(0, 0), new Point2D(10, 10), P('A'))]);
    const layers = { A: new CadLayer('A', CadColor.byIndex(7), true), H: new CadLayer('H', CadColor.byIndex(7), false) };
    const doc: any = new CadDocument({} as any, layers as any, { SFIG: blk } as any, [new CadInsert('SFIG', new Point2D(0, 0), 1, 1, 0, P('H')), new CadLine(new Point2D(0, 5), new Point2D(5, 5), P('A'))], [], {} as any);
    doc._sxfOrder = true;
    const r: any = new CadRenderer(fakeCanvas([]), true);
    r.render(doc);
    const info = r.layerInfo().map((i: any) => [i.name, i.count, i.visible]);
    expect(info).toEqual([['A', 2, true], ['H', 1, false]]);
    expect(r.drawableCount()).toBe(2);
  });
});
