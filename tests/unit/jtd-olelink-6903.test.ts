// 【追加 0.6903】本文の目印と枠の番号で 1 対 1 に決まる埋め込みは、ほかのアプリケーションの埋め込み (Excel.Sheet.8 など) でも、
// 枠の寸法が中身と少し違っても (15% まで) 文書の位置に結ぶ。0.6902 までは本文の後ろの「文書の中の文字枠・図形」へ回していた
import { describe, expect, test } from 'vitest';
import { Jtd } from '../../src/office-core/jtd';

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
