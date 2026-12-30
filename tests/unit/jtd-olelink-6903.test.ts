// 【追加 0.6903】本文の目印と枠の番号で 1 対 1 に決まる埋め込みは、ほかのアプリケーションの埋め込み (Excel.Sheet.8 など) でも、
// 枠の寸法が中身と少し違っても (15% まで) 文書の位置に結ぶ。0.6902 までは本文の後ろの「文書の中の文字枠・図形」へ回していた
import { describe, expect, test } from 'vitest';
import { Jtd } from '../../src/office-core/jtd/entry';
import { readJtd } from '../../src/office-core/jtd/read';

const le32 = (v: number) => [v & 255, v >>> 8 & 255, v >>> 16 & 255, v >>> 24 & 255];
const be16 = (v: number) => [v >> 8 & 255, v & 255];
const be32 = (v: number) => [v >>> 24 & 255, v >>> 16 & 255, v >>> 8 & 255, v & 255];
const u16le = (s: string) => [...s].flatMap(c => [c.charCodeAt(0) & 255, c.charCodeAt(0) >> 8]);
// EmbeddingInfo: u32 数、12 バイト、項目 (+8 u32 番号、+42 u32 名前の長さ、名前 (UTF-16)、u32 枠の番号、u32 幅、u32 高さ、残り)
function info(items: { index: number; name: string; ref: number; w: number; h: number }[]) {
  const out = [...le32(items.length), ...new Array(12).fill(0)];
  for (const it of items) {
    const nm = u16le(it.name);
    const head = new Array(46).fill(0);
    head.splice(8, 4, ...le32(it.index)); head.splice(42, 4, ...le32(nm.length));
    out.push(...head, ...nm, ...le32(it.ref), ...le32(it.w), ...le32(it.h), ...new Array(68).fill(0));
  }
  return new Uint8Array(out);
}
// Frame: 14 バイト、u16 枠の数 (BE)、枠ごとに 60 バイト (0x102、56、+6 番号、+26 x、+30 y、+34 幅、+38 高さ)
function frame(fs: { ref: number; w: number; h: number }[]) {
  const out = [...new Array(14).fill(0), ...be16(fs.length)];
  for (const f of fs) {
    const r = new Array(60).fill(0);
    r.splice(0, 2, ...be16(0x102)); r.splice(2, 2, ...be16(56)); r.splice(6, 2, ...be16(f.ref));
    r.splice(26, 4, ...be32(100)); r.splice(30, 4, ...be32(200)); r.splice(34, 4, ...be32(f.w)); r.splice(38, 4, ...be32(f.h));
    out.push(...r);
  }
  return new Uint8Array(out);
}
const anchor = (frameRef: number, byteStart: number) => ({ kind: 'imageAnchor', frameRef, byteStart }) as any;

describe('埋め込みを本文の目印に結ぶ', () => {
  test('Excel の埋め込み (中身は図) を図形として結ぶ', () => {
    const v: any = { n: 3, geometry: null };
    Jtd.linkAnchors(info([{ index: 3, name: 'Excel.Sheet.8', ref: 1, w: 12650, h: 8885 }]), frame([{ ref: 1, w: 12650, h: 8885 }]), [], [anchor(1, 40)], [v]);
    expect(v.geometry).toMatchObject({ frameRef: 1, x: 100, y: 200, width: 12650, height: 8885, anchorByte: 40, vector: true });
  });
  test('枠が中身より少し大きい (0.9mm・3.7mm) ときも結び、描く大きさは枠の寸法', () => {
    const v: any = { n: 3, geometry: null };
    Jtd.linkAnchors(info([{ index: 3, name: '', ref: 2, w: 6509, h: 3201 }]), frame([{ ref: 2, w: 6600, h: 3570 }]), [], [anchor(2, 8)], [v]);
    expect(v.geometry).toMatchObject({ width: 6600, height: 3570, anchorByte: 8 });
  });
  test('大きさが 15% より違うとき、目印が 2 つあるときは結ばない', () => {
    const v: any = { n: 3, geometry: null }, w: any = { n: 4, geometry: null };
    Jtd.linkAnchors(info([{ index: 3, name: '', ref: 2, w: 5000, h: 3201 }, { index: 4, name: '', ref: 5, w: 100, h: 100 }]),
      frame([{ ref: 2, w: 6600, h: 3570 }, { ref: 5, w: 100, h: 100 }]), [], [anchor(2, 8), anchor(5, 9), anchor(5, 12)], [v, w]);
    expect(v.geometry).toBeNull();
    expect(w.geometry).toBeNull();
  });
  test('同じ埋め込みから画像と図形の両方が読めたときは、画像だけを結ぶ (二重に描かない)', () => {
    const im: any = { n: 3, placement: null }, v: any = { n: 3, geometry: null };
    Jtd.linkAnchors(info([{ index: 3, name: 'Paint.Picture', ref: 1, w: 770, h: 605 }]), frame([{ ref: 1, w: 787, h: 605 }]), [im], [anchor(1, 8)], [v]);
    expect(im.placement).toMatchObject({ width: 787, vector: false });
    expect(v.geometry).toBeNull();
  });
  test('写真 (JS.PictureCtrl.1) は今までどおり画像としてだけ結ぶ', () => {
    const v: any = { n: 3, geometry: null };
    Jtd.linkAnchors(info([{ index: 3, name: 'JS.PictureCtrl.1', ref: 1, w: 100, h: 100 }]), frame([{ ref: 1, w: 100, h: 100 }]), [], [anchor(1, 8)], [v]);
    expect(v.geometry).toBeNull();
  });
});

describe('0.12191 枠が絵より低い、貼った図の古い控え (JSSnapShot)', () => {
  const le16 = (...v: number[]) => v.flatMap(x => [x & 255, x >> 8]);
  // 控え: 400×800 (10×20 mm)、色は番号 1 だけ (値なし)、線 1 本
  const cmd = (t: number, ...v: number[]) => [...le32(4 + v.length), ...le16(t, 0, ...v)];
  const body = [...le16(4, 400, 800, 0, 0, 0, 0, 0, 0, 0x150, 2, 0, 0, 0, 0, 0), ...cmd(0x13, 1), ...cmd(0x1D, 1, 2, 3, 4)];
  const shot = new Uint8Array([...'JSSnapShot'].map(c => c.charCodeAt(0)).concat(new Array(0x504 - 10).fill(0), body));
  const mark = (ref: number) => [28, 0, 14, 0, 48, 65535, 0x507, 0x12, ref, 0, 14, 0, 0, 31, 28, 1, 7, 0, 0, 1, 29, 2, 30, 5, 0, 1, 31].flatMap(be16);
  const text = new Uint8Array([...be16(0x3042), ...mark(2), ...be16(0x3044), ...be16(10)]);
  const read = (w: number, h: number, bytes = shot) => readJtd(text, false, null, [], { info: info([{ index: 1, name: '', ref: 2, w: 1000, h: 2000 }]), frame: frame([{ ref: 2, w, h }]) }, [{ n: 1, bytes }]).vectors[0];
  test('上端をそろえ、枠の高さで切って本文の位置に置く。縮めない', () => {
    const v = read(1010, 1000);
    expect(v.geometry).toMatchObject({ frameRef: 2, width: 1010, height: 1000, anchorByte: 2 });
    expect(v.svg).toContain('width="10.00mm" height="10.00mm" viewBox="0 0 400 400"');
    expect(v.width / v.height).toBeCloseTo(1);
  });
  test('寸法の合う枠では切らない。幅の違う枠と、絵より高い枠には結ばない', () => {
    expect(read(1000, 2000).svg).toContain('viewBox="0 0 400 800"');
    expect(read(1000, 2000).geometry).toMatchObject({ height: 2000 });
    for (const [w, h] of [[500, 1000], [1000, 4000]]) { const v = read(w, h); expect(v.geometry).toBeNull(); expect(v.svg).toContain('viewBox="0 0 400 800"'); }
  });
  test('番号だけの色は、番号の色で描く', () => { expect(read(1000, 2000).svg).toContain('stroke="#0000ff"'); });
});
