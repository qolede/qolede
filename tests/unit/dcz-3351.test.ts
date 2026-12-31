// 【追加 0.3351】DynaCAD の貼り付けた物 (OLE): 最初の物の型の名前・番号は並びの順・EMF を包んだ注釈 (WMFC) を外す
import { buildCfb } from '../fixtures/msg-make.mjs';
import * as Ref from './ref/dcz-ts';
import { expect, test } from 'vitest';
import { DczReader } from '../../src/cad-engine/dcz/reader';
import { dczPickPaper } from '../../src/cad-engine/dcz/paper';
import { Bounds2D, CadColor, CadPolyline, Point2D } from '../../src/cad-engine/common/model';
import { CadRenderer } from '../../src/app/formats/cad/cad-renderer';
import { iconNameBand } from '../../src/app/formats/cad/sxf-raster';

const u32 = (v: number) => [v & 255, (v >> 8) & 255, (v >> 16) & 255, (v >>> 24) & 255];
const u16 = (v: number) => [v & 255, (v >> 8) & 255];
/** WMF (頭 18 バイト + 命令)。wmfc = 先頭に EMF を包んだ注釈を 1 つ入れる。命令は LineTo 1 つと終わり */
function wmf(wmfc: boolean): number[] {
  const recs: number[] = [];
  if (wmfc) {
    const emf = new Array(16).fill(7);
    const body = [...u16(0x0f), ...u16(44 - 10 + emf.length), 0x57, 0x4d, 0x46, 0x43, ...u32(1), ...u32(0x10000), ...u16(0), ...u32(0), ...u32(1), ...u32(emf.length), ...u32(0), ...u32(emf.length), ...emf];
    recs.push(...u32((6 + body.length) / 2), ...u16(0x626), ...body);
  }
  recs.push(...u32(5), ...u16(0x213), ...u16(10), ...u16(20));   // LineTo
  recs.push(...u32(3), ...u16(0));
  const size = (18 + recs.length) / 2;
  return [1, 0, 9, 0, 0, 3, ...u32(size), ...u16(1), ...u32(5), ...u16(0), ...recs];
}
/** 貼り付けた物 1 つ: 型の印 (first = 型の名前そのもの)、番号、複合文書の頭、見た目の WMF */
function item(first: boolean, no: number, mark: number): number[] {
  const tag = first ? [0xff, 0xff, ...u16(0), ...u16(16), ...new TextEncoder().encode('CDynaCADCntrItem')] : [0x01, 0x80];
  const cfb = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, ...new Array(24).fill(0)];
  const w = wmf(mark === 2);
  return [...tag, 0, 1, ...u16(0), ...u16(no), ...u32(0), ...u32(1), ...u32(1), ...u16(0), ...u16(0), ...cfb,
    ...u32(0xffffffff), ...u32(2), ...u32(0), ...u32(1000 + mark), ...u32(500), ...u32(w.length), ...w];
}

test('最初の物 (型の名前つき) も拾い、番号は並びの順 (消した物の番号は詰める)', () => {
  const bytes = [...new Array(40).fill(0), ...item(true, 1, 0), ...item(false, 2, 1), ...item(false, 4, 2)];
  const m = DczReader.oleImages(new Uint8Array(bytes), 0);
  expect([...m.keys()]).toEqual([1, 2, 3]);
  // 3 番目 (頭の番号は 4) の幅 1002
  const v = new DataView(m.get(3)!.buffer);
  expect(v.getUint32(36, true)).toBe(1002);
});

test('EMF を包んだ注釈 (WMFC) は外し、頭の大きさも直す', () => {
  const bytes = [...new Array(40).fill(0), ...item(true, 1, 2)];
  const data = DczReader.oleImages(new Uint8Array(bytes), 0).get(1)!;
  const v = new DataView(data.buffer, data.byteOffset);
  expect(String.fromCharCode(...data.subarray(0, 8))).toBe('METAFILE');
  expect(v.getUint16(48 + 18 + 4, true)).toBe(0x213);   // 最初の命令は LineTo
  expect(v.getUint32(48 + 6, true) * 2).toBe(data.length - 48);
});

test('型の名前の判定: FF FF・版・長さ・英数字', () => {
  const ok = new Uint8Array([0, 0, 0, 0, 0xff, 0xff, 0, 0, 4, 0, 0x43, 0x41, 0x42, 0x43]);
  expect(DczReader.isOleClassName(ok, ok.length)).toBe(true);
  const bad = ok.slice(); bad[8] = 5;
  expect(DczReader.isOleClassName(bad, bad.length)).toBe(false);
});

test('図形全体が左下を原点に置いた用紙にほぼ重なれば、F 値が全体と同じでも左下の用紙 (外ケーブル①②)', () => {
  const paper = new Bounds2D(-420.5, -297, 420.5, 297);
  expect(dczPickPaper({ paper: 0.16, corner: 0.72, extents: 0.72 }, paper, new Bounds2D(0, 0, 841, 594))).toBe('corner');
  // 全体が用紙からはみ出す図面は今までどおり全体
  expect(dczPickPaper({ paper: 0.16, corner: 0.72, extents: 0.72 }, paper, new Bounds2D(-200, 0, 841, 594))).toBe(null);
});

test('物の中身に先に WMF の形の並びがあっても、直前に決まった頭を持つ図を見た目にする', () => {
  const inner = wmf(false), head = [...u32(2), ...u32(0), ...u32(7), ...u32(7), ...u32(0)];   // 2 と 0 はあるが、0xFF の印と長さが合わない
  const it = item(true, 1, 0), at = it.length - (24 + wmf(false).length);
  const bytes = [...new Array(40).fill(0), ...it.slice(0, at), ...head, ...inner, ...it.slice(at)];
  const v = new DataView(DczReader.oleImages(new Uint8Array(bytes), 0).get(1)!.buffer);
  expect(v.getUint32(36, true)).toBe(1000);   // 中の図の幅 7 ではない
});

test('貼り付けた物は複合ファイルの流れ OlePres000 を読む (バイトが飛び飛びでもよい。rust と ref)', () => {
  const inner = wmf(false), pad = new Array(6000).fill(0);   // 4096 バイト以上にして、ふつうのセクタに置く
  const w = [...inner.slice(0, inner.length), ...pad];
  const pres = [...u32(0xffffffff), ...u32(3), ...u32(4), ...u32(1), ...u32(0xffffffff), ...u32(2), ...u32(0), ...u32(2000), ...u32(900), ...u32(w.length), ...w];
  const cfb = [...buildCfb({ '\u0002OlePres000': Buffer.from(pres), '\u0001CompObj': Buffer.from(new Array(9000).fill(7)) })];
  const tag = [0xff, 0xff, ...u16(0), ...u16(16), ...new TextEncoder().encode('CDynaCADCntrItem')];
  const bytes = new Uint8Array([...new Array(40).fill(0), ...tag, 0, 1, ...u16(0), ...u16(1), ...u32(0), ...u32(1), ...u32(1), ...u16(0), ...u16(0), ...cfb, ...new Array(33).fill(5)]);
  for (const R of [DczReader, Ref.DczReader]) {
    const data = R.oleImages(bytes, 0).get(1)!;
    const v = new DataView(data.buffer, data.byteOffset);
    expect(v.getUint32(36, true)).toBe(2000);
    expect(data.length).toBe(48 + w.length);
  }
});

test('画像の番号は BMP も同じ列で、ファイルの順に数える (rust と ref)', () => {
  const bmp = [0x42, 0x4d, ...u32(58), ...u32(0), ...u32(54), ...u32(40), ...u32(1), ...u32(1), ...u16(1), ...u16(24), ...new Array(24).fill(0), 1, 2, 3, 0];
  const jpg = [0xff, 0xd8, 0xff, 0xd9];
  const bytes = new Uint8Array([...new Array(40).fill(0), ...bmp, ...new Array(8).fill(0), ...jpg, ...new Array(12).fill(0)]);
  for (const R of [DczReader, Ref.DczReader]) {
    const got = R.images(bytes, 0);
    expect(got.map(d => d[0])).toEqual([0x42, 0xff]);
    expect([...got[0]!]).toEqual(bmp);
  }
});

test('アイコンで貼った物は、倍率に関係なく決まった画素の大きさで枠の中央に描く。印刷は枠のまま', () => {
  const ent = new CadPolyline([[0, 0], [0, 10], [20, 10], [20, 0]].map(([x, y]) => new CadPolyline.Vertex(new Point2D(x!, y!))), true, { rasterIdx: 0, color: CadColor.of('#000000') });
  const run = (scale: number, pxPerUnit?: number) => {
    let m: number[] = [];
    const ctx = { pxPerUnit, save() {}, restore() {}, setLineDash() {}, drawImage() {}, transform: (...a: number[]) => { m = a; } };
    const self = { ctx, _cullRect: null, doc: { _sxfRasters: [{ figId: '', name: '', file: '', px: [30, 40] }] }, theme: undefined, toScreen: (x: number, y: number) => [x * scale, -y * scale] };
    CadRenderer.prototype._drawRasterEnt.call(self as never, ent, { color: CadColor.of('#000000') } as never, new Map([[0, { cv: { width: 8, height: 8 }, mono: false }]]) as never);
    return m;
  };
  // transform(横の x, y, 縦の x, y, 左上の x, y)
  expect(run(1)).toEqual([30, 0, 0, 40, -5, -25]);
  expect(run(8)).toEqual([30, 0, 0, 40, 65, -60]);
  expect(run(8, 2)).toEqual([160, 0, 0, 80, 0, -80]);
});

test('アイコンの名前の帯: 絵と名前の間の空きより下だけを白くする範囲にする', () => {
  const w = 100, h = 60, d = new Uint8ClampedArray(w * h * 4);
  const fill = (x0: number, x1: number, y0: number, y1: number) => { for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) d[(y * w + x) * 4 + 3] = 255; };
  fill(35, 65, 0, 36);
  expect(iconNameBand(d, w, h)).toBeNull();
  fill(10, 90, 44, 49); fill(20, 80, 51, 56);   // 名前は 2 行
  expect(iconNameBand(d, w, h)).toEqual([7, 41, 86, 18]);
});
