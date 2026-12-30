// 【追加 0.1091】DWF・DWFx の中の画像を描く (cad-engine/dwf-image.ts・dwf-w2d.ts・dwf.ts) の試験。
// W2D の画像の記録・DWFx の ImageBrush は手で組み立てる (見本はリポジトリに入れない)。
import { deflateRawSync, inflateSync } from 'node:zlib';
import { describe, expect, test } from 'vitest';
import { dwfImageBytes } from '../../src/cad-engine/dwf/image';
import { decodeW2d } from '../../src/cad-engine/dwf/w2d';
import { DwfReader } from '../../src/cad-engine/dwf/reader';
import { CadPolyline, ParseWarn } from '../../src/cad-engine/common/model';
import { TiffDecoder } from '../../src/tiff/tiff-decoder';

/** PNG を塊に分け、IHDR・PLTE・tRNS と、IDAT を展開した行 (先頭の filter を除く) を返す */
function readPng(u: Uint8Array) {
  const dv = new DataView(u.buffer, u.byteOffset, u.byteLength);
  expect(Array.from(u.subarray(0, 8))).toEqual([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const chunks: Record<string, Uint8Array> = {};
  let idat: Uint8Array[] = [];
  for (let p = 8; p < u.length;) {
    const n = dv.getUint32(p), t = String.fromCharCode(...u.subarray(p + 4, p + 8));
    const body = u.subarray(p + 8, p + 8 + n);
    if (t === 'IDAT') idat.push(body); else chunks[t] = body;
    p += 12 + n;
  }
  const raw = inflateSync(Buffer.concat(idat));
  const ih = new DataView(chunks.IHDR.buffer, chunks.IHDR.byteOffset);
  return { w: ih.getUint32(0), h: ih.getUint32(4), depth: chunks.IHDR[8], type: chunks.IHDR[9], plte: chunks.PLTE, trns: chunks.tRNS, raw: new Uint8Array(raw), end: !!chunks.IEND };
}

describe('画像の形 (dwfImageBytes)', () => {
  test('PNG・JPEG はそのまま。頭の合わないものは描かない', () => {
    const png = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2]);
    expect(dwfImageBytes('png', 1, 1, [], png).bytes).toBe(png);
    const jpg = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0]);
    expect(dwfImageBytes('jpeg', 1, 1, [], jpg).bytes).toBe(jpg);
    expect(() => dwfImageBytes('png', 1, 1, [], jpg)).toThrow(RangeError);
    expect(() => dwfImageBytes('group3x_mapped', 8, 1, [], new Uint8Array(4))).toThrow(RangeError);
  });
  test('RGB・RGBA の生の画素を PNG に包む (上の行から)', () => {
    const rgb = Uint8Array.from([255, 0, 0, 0, 255, 0, 0, 0, 255, 9, 9, 9]);
    const r = readPng(dwfImageBytes('rgb', 2, 2, [], rgb).bytes);
    expect([r.w, r.h, r.depth, r.type, r.end]).toEqual([2, 2, 8, 2, true]);
    expect(Array.from(r.raw)).toEqual([0, 255, 0, 0, 0, 255, 0, 0, 0, 0, 255, 9, 9, 9]);
    expect(() => dwfImageBytes('rgb', 2, 2, [], rgb.subarray(0, 11))).toThrow(RangeError);
    const a = readPng(dwfImageBytes('rgba', 1, 1, [], Uint8Array.from([1, 2, 3, 4])).bytes);
    expect([a.type, ...a.raw]).toEqual([6, 0, 1, 2, 3, 4]);
  });
  test('色表の画像 (mapped・indexed) と 2 色 (bitonal_mapped) は色表付きの PNG。色表の外の色は描かない', () => {
    const map = [10, 20, 30, 255, 40, 50, 60, 128];
    const r = readPng(dwfImageBytes('mapped', 3, 1, map, Uint8Array.from([0, 1, 1])).bytes);
    expect([r.type, r.depth, ...r.plte, ...r.trns]).toEqual([3, 8, 10, 20, 30, 40, 50, 60, 255, 128]);
    expect(() => dwfImageBytes('indexed', 1, 1, map, Uint8Array.from([2]))).toThrow(RangeError);
    const b = readPng(dwfImageBytes('bitonal_mapped', 10, 2, [], Uint8Array.from([0xa0, 0x40, 0xff, 0xc0])).bytes);
    expect([b.type, b.depth, ...b.plte]).toEqual([3, 1, 255, 255, 255, 0, 0, 0]);
    expect(Array.from(b.raw)).toEqual([0, 0xa0, 0x40, 0, 0xff, 0xc0]);
  });
  test('大きな画像は 65535 バイトごとの塊に分ける', () => {
    const w = 300, h = 300, px = new Uint8Array(w * h * 3).map((_, i) => i % 251);
    const r = readPng(dwfImageBytes('rgb', w, h, [], px).bytes);
    expect(r.raw.length).toBe(h * (w * 3 + 1));
    expect(r.raw[1 + 5]).toBe(px[5]);
    expect(r.raw[(w * 3 + 1) * 299 + 1 + 7]).toBe(px[w * 3 * 299 + 7]);
  });
  test('Group 4 は TIFF に包み、暗いほうの色を点の色にする (色表の 1 番が暗ければ WhiteIsZero)', async () => {
    // 8×2 の白 (V0 だけの行 2 つ = ビット 1 が 2 つ)
    const g4 = Uint8Array.from([0xc0]);
    const out = dwfImageBytes('group4', 8, 2, [], g4);
    expect(out.ink).toEqual([0, 0, 0]);
    const page = await TiffDecoder.decode(out.bytes.slice().buffer, 0);
    expect([page.width, page.height, page.rgba[0]]).toEqual([8, 2, 255]);
    // 色表の 0 番が暗い (黒い地に白い線) ときは BlackIsZero にして、ビット 0 の点を描く
    const inv = dwfImageBytes('group4', 8, 2, [0, 0, 128, 255, 255, 255, 255, 255], g4);
    expect(inv.ink).toEqual([0, 0, 128]);
    expect((await TiffDecoder.decode(inv.bytes.slice().buffer, 0)).rgba[0]).toBe(0);
    // group4x_mapped の TIFF は色の決まりだけを書き換える
    const again = dwfImageBytes('group4x_mapped', 8, 2, [0, 0, 128, 255, 255, 255, 255, 255], out.bytes);
    expect((await TiffDecoder.decode(again.bytes.slice().buffer, 0)).rgba[0]).toBe(0);
    expect(out.bytes[0]).toBe(0x49);
  });
});

// ---- W2D ----------------------------------------------------------------------------------------
function le(n: number, k: number) { const a: number[] = []; for (let i = 0; i < k; i++) a.push((n >>> (8 * i)) & 255); return a; }
/** 拡張バイナリの記録 { 長さ 命令 中身 } */
const ext = (op: number, body: number[]) => [0x7b, ...le(body.length + 3, 4), ...le(op, 2), ...body, 0x7d];
/** 2×1 の RGB の画像を (100,200)〜(300,400) に置く */
const rgbImage = () => ext(6, [...le(2, 2), ...le(1, 2), ...le(100, 4), ...le(200, 4), ...le(200, 4), ...le(200, 4), ...le(7, 4), ...le(6, 4), 255, 0, 0, 0, 0, 255]);
const w2d = (...recs: number[][]) => Uint8Array.from([...Buffer.from('(W2D V06.00)'), ...recs.flat(), ...Buffer.from('(EndOfDWF)')]);

describe('W2D の画像の記録', () => {
  test('命令 0x06 (RGB) を画像の形として読む (左下・右上は相対の点)', () => {
    const r = decodeW2d(w2d(rgbImage()));
    expect(r.images).toBe(0);
    const s: any = r.shapes[0];
    expect([s.k, s.format, s.cols, s.rows, ...s.p, s.data.length]).toEqual(['image', 'rgb', 2, 1, 100, 200, 300, 400, 6]);
  });
  test('大きさが記録と合わない画像は描かずに数える', () => {
    const bad = rgbImage(); bad[7 + 4 + 16 + 4] = 9;   // 大きさ 6 → 9 ({ 長さ 命令 の 7 バイト・列と行・2 点・番号の後ろ)
    const r = decodeW2d(w2d(bad));
    expect([r.shapes.length, r.images]).toEqual([0, 1]);
  });
  test('拡張 ASCII の (Image …) も読む', () => {
    const r = decodeW2d(w2d([...Buffer.from("(Image rgb 1 1 1 0 0 10 10 (3 'ff0000'))")]));
    const s: any = r.shapes[0];
    expect([s.k, s.format, ...s.p, ...s.data]).toEqual(['image', 'rgb', 0, 0, 10, 10, 255, 0, 0]);
  });
  test('W2D の画像は枠 (左下・左上・右上・右下) と中身 (_sxfRasters) になる', async () => {
    ParseWarn.reset();
    const doc: any = await DwfReader.parse(w2d(rgbImage(), [0x0c, ...le(0, 2), ...le(0, 2), ...le(50, 2), ...le(50, 2)]).buffer);
    const frames = doc.entities().filter((e: any) => e instanceof CadPolyline && e.properties().rasterIdx !== undefined);
    expect(frames.length).toBe(1);
    const v = frames[0].vertices().map((x: any) => [x.point.x, x.point.y]);
    expect(v).toEqual([[100, 200], [100, 400], [300, 400], [300, 200]]);
    expect(frames[0].closed()).toBe(true);
    expect(doc._sxfRasters.length).toBe(1);
    expect(doc._sxfRasters[0].embedded).toBe(true);
    expect(readPng(doc._sxfRasters[0].data).w).toBe(2);
    expect(ParseWarn.samples.filter((s: string) => /画像/.test(s))).toEqual([]);
  });
});

// 【追加 0.14031】0x18 の文字の枠の後ろの予備の並びは 06.00 から。00.55 は枠のすぐ後ろに次の命令が来る
describe('W2D の 2 進の文字 (0x18) の末尾', () => {
  const i32 = (n: number) => le(n, 4);
  const text = (x: number, tail: number[]) => [0x18, ...i32(x), ...i32(0), 0x27, 0x41, 0x27, 1, 1, ...[0, 0, 5, 0, 0, 5, -5, 0].flatMap(i32), ...tail];
  const read = (ver: string, tail: number[]) => decodeW2d(Uint8Array.from([...Buffer.from('(W2D V' + ver + ')'), ...text(100, tail), ...text(10, tail), ...Buffer.from('(EndOfDWF)')]));
  test.each([['00.55', []], ['06.00', [1]]] as [string, number[]][])('%s の文字を続けて 2 つ読む', (ver, tail) => {
    const r = read(ver, tail);
    expect(r.complete).toBe(true);
    expect((r.shapes as any[]).map(s => s.text)).toEqual(['A', 'A']);
  });
});

// ---- DWFx ---------------------------------------------------------------------------------------
function makeZip(files: [string, Uint8Array | string][]) {
  const locals: Buffer[] = [], centrals: Buffer[] = [];
  let off = 0;
  for (const [name, v] of files) {
    const nm = Buffer.from(name, 'utf8'), data = Buffer.from(v as any), body = deflateRawSync(data);
    const lh = Buffer.alloc(30); lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(20, 4); lh.writeUInt16LE(0x800, 6); lh.writeUInt16LE(8, 8);
    lh.writeUInt32LE(body.length, 18); lh.writeUInt32LE(data.length, 22); lh.writeUInt16LE(nm.length, 26);
    const ch = Buffer.alloc(46); ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt16LE(20, 4); ch.writeUInt16LE(20, 6); ch.writeUInt16LE(0x800, 8); ch.writeUInt16LE(8, 10);
    ch.writeUInt32LE(body.length, 20); ch.writeUInt32LE(data.length, 24); ch.writeUInt16LE(nm.length, 28); ch.writeUInt32LE(off, 42);
    locals.push(lh, nm, body); centrals.push(ch, nm); off += 30 + nm.length + body.length;
  }
  const cd = Buffer.concat(centrals), eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0); eocd.writeUInt16LE(files.length, 8); eocd.writeUInt16LE(files.length, 10); eocd.writeUInt32LE(cd.length, 12); eocd.writeUInt32LE(off, 16);
  const u = Buffer.concat([...locals, cd, eocd]);
  return u.buffer.slice(u.byteOffset, u.byteOffset + u.byteLength) as ArrayBuffer;
}
const PNG = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
const dwfx = (page: string) => makeZip([
  ['F.fdseq', '<FixedDocumentSequence xmlns="http://schemas.microsoft.com/xps/2005/06"><DocumentReference Source="/Documents/1/F.fdoc"/></FixedDocumentSequence>'],
  ['Documents/1/F.fdoc', '<FixedDocument xmlns="http://schemas.microsoft.com/xps/2005/06"><PageContent Source="Pages/1.fpage"/></FixedDocument>'],
  ['Documents/1/Resources/a.png', PNG],
  ['Documents/1/Pages/1.fpage', `<FixedPage Width="960" Height="960" xmlns="http://schemas.microsoft.com/xps/2005/06" xmlns:x="http://schemas.microsoft.com/xps/2005/06/resourcedictionary-key">${page}</FixedPage>`]]);
const rect = 'M 96,96 L 288,96 288,192 96,192 Z';

describe('DWFx の画像の塗り (ImageBrush)', () => {
  test('Viewport の範囲を紙の mm の枠にし、部品の中身を持つ (画像の上は紙の上)', async () => {
    const doc: any = await DwfReader.parse(dwfx(`<Path Data="${rect}"><Path.Fill><ImageBrush ImageSource="../Resources/a.png" Viewbox="0,0,2,1" ViewboxUnits="Absolute" Viewport="96,96,192,96" ViewportUnits="Absolute"/></Path.Fill></Path>`));
    const f = doc.paperLayouts()[0].entities().filter((e: any) => e.properties().rasterIdx !== undefined);
    expect(f.length).toBe(1);
    const v = f[0].vertices().map((x: any) => [+x.point.x.toFixed(3), +x.point.y.toFixed(3)]);
    // 紙 254 mm。上から 25.4〜50.8 mm、左から 25.4〜76.2 mm
    expect(v).toEqual([[25.4, 203.2], [25.4, 228.6], [76.2, 228.6], [76.2, 203.2]]);
    expect(Array.from(doc._sxfRasters[0].data)).toEqual(Array.from(PNG));
  });
  test('辞書の ImageBrush と、ブラシの変換も当てる。部品の無い画像は描かずに数える', async () => {
    ParseWarn.reset();
    const doc: any = await DwfReader.parse(dwfx(`<FixedPage.Resources><ResourceDictionary><ImageBrush x:Key="I" ImageSource="/Documents/1/Resources/a.png" Viewbox="0,0,2,1" ViewboxUnits="Absolute" Viewport="0,0,192,96" ViewportUnits="Absolute"><ImageBrush.Transform><MatrixTransform Matrix="1,0,0,1,96,96"/></ImageBrush.Transform></ImageBrush></ResourceDictionary></FixedPage.Resources>`
      + `<Path Data="${rect}" Fill="{StaticResource I}"/><Path Data="${rect}"><Path.Fill><ImageBrush ImageSource="/none.png" Viewport="96,96,192,96" ViewportUnits="Absolute"/></Path.Fill></Path>`));
    const f = doc.paperLayouts()[0].entities().filter((e: any) => e.properties().rasterIdx !== undefined);
    expect(f.length).toBe(1);
    expect(+f[0].vertices()[1].point.x.toFixed(3)).toBe(25.4);
    expect(ParseWarn.samples.some((s: string) => /画像 1 件は描いていません/.test(s))).toBe(true);
  });
  test('画像の一部を切り抜くもの (Viewbox の始まりが 0,0 でない) は、ずれた位置に描かずに数える', async () => {
    ParseWarn.reset();
    const doc: any = await DwfReader.parse(dwfx(`<Path Data="${rect}"><Path.Fill><ImageBrush ImageSource="../Resources/a.png" Viewbox="1,0,1,1" ViewboxUnits="Absolute" Viewport="96,96,192,96" ViewportUnits="Absolute"/></Path.Fill></Path>`));
    expect(doc._sxfRasters).toBeUndefined();
    expect(ParseWarn.samples.some((s: string) => /画像 1 件は描いていません/.test(s))).toBe(true);
  });
});

// ---- WHIP! 2.0 の頃 (00.30 まで) の命令の形 (ezdwf 0.0.16 との突き合わせ) ------------------------------
describe('古い W2D (00.30) の書体・文字・色', () => {
  const i32 = (v: number) => le(v >>> 0, 4), u16 = (v: number) => le(v, 2);
  const legacy = (ver: string) => Uint8Array.from([
    ...Buffer.from('(DWF V' + ver + ')'),
    0x03, 0x10, 0x20, 0x30, 0xff,                                   // 色
    0x06, 11, ...Buffer.from('Courier New'), 0x01, ...i32(0), ...i32(0x31),   // 書体 (欄の印なし)
    0x18, ...u16(0), ...i32(9135), ...i32(100), ...i32(200), 2, 0x41, 0, 0x42, 0,   // 文字 (回転・高さ・位置・UTF-16)
    0x78, ...u16(1024), ...u16(0), ...i32(0), ...u16(0), 1, 1, ...u16(0), ...i32(500), ...i32(10), ...i32(-20),
    ...[0, 7, 3, 0, 1, 2, 5, 4].flatMap(i32), 1, 0x42, 0x30,          // x の文字 (書体の形・外枠・UTF-16)
    ...Buffer.from('(EndOfDWF)')]);
  test('00.30: 色は B G R A、書体は欄の印なし、文字は回転と高さを前に持つ', () => {
    const r = decodeW2d(legacy('00.30'));
    expect(r.complete).toBe(true);
    const t = r.shapes as any[];
    expect(t.map(s => [s.k, s.text, ...s.p])).toEqual([['text', 'AB', 100, 200], ['text', 'あ', 110, 180]]);
    expect(t[0].s.color).toEqual([0x30, 0x20, 0x10, 0xff]);
    expect([t[0].s.fontH, t[1].s.fontH, t[1].s.fontWidth]).toEqual([9135, 500, 1]);
  });
});
