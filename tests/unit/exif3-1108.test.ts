// 【追加 0.1108】Exif 3.0 の UTF-8 の型 (129)・新しいタグ (表題・撮影者など)・GPS の高度基準 2・3、撮影時刻の時差 (OffsetTime*)
import { describe, expect, test } from 'vitest';
import { Exif } from '../../src/app/formats/image/exif';

type Ent = { tag: number; type: number; bytes?: Uint8Array; vals?: number[] };
const utf8 = (s: string) => new TextEncoder().encode(s + '\0');
/** IFD0・Exif・GPS の IFD を持つ TIFF のメタデータ (II)。文字 (bytes) は 4 バイトを超えれば後ろに置く */
function tiff(ifd0: Ent[], exif: Ent[] = [], gps: Ent[] = []) {
  const le = true, buf = new ArrayBuffer(8192), dv = new DataView(buf), u8 = new Uint8Array(buf);
  dv.setUint8(0, 0x49); dv.setUint8(1, 0x49); dv.setUint16(2, 42, le); dv.setUint32(4, 8, le);
  let data = 2048;
  const ifd = (at: number, ents: Ent[]) => {
    dv.setUint16(at, ents.length, le);
    ents.forEach((e, i) => {
      const o = at + 2 + i * 12;
      dv.setUint16(o, e.tag, le); dv.setUint16(o + 2, e.type, le);
      if (e.bytes) {
        dv.setUint32(o + 4, e.bytes.length, le);
        if (e.bytes.length <= 4) u8.set(e.bytes, o + 8); else { dv.setUint32(o + 8, data, le); u8.set(e.bytes, data); data += e.bytes.length + 1; }
      } else if (e.type === 5) {
        dv.setUint32(o + 4, e.vals!.length / 2, le); dv.setUint32(o + 8, data, le);
        for (const v of e.vals!) { dv.setUint32(data, v, le); data += 4; }
      } else if (e.type === 1) { dv.setUint32(o + 4, 1, le); dv.setUint8(o + 8, e.vals![0]); }
      else { dv.setUint32(o + 4, 1, le); dv.setUint32(o + 8, e.vals![0], le); }
    });
  };
  const ptrs: Ent[] = [];
  if (exif.length) ptrs.push({ tag: 0x8769, type: 4, vals: [600] });
  if (gps.length) ptrs.push({ tag: 0x8825, type: 4, vals: [1200] });
  ifd(8, [...ifd0, ...ptrs]);
  if (exif.length) ifd(600, exif);
  if (gps.length) ifd(1200, gps);
  return buf;
}

describe('UTF-8 の型 (129)', () => {
  test('作成者・著作権・画像の説明を UTF-8 で読む (後ろに置いた値・4 バイト以内の値)', () => {
    const r = Exif.fromTiff(tiff([
      { tag: 0x013B, type: 129, bytes: utf8('現場代理人 山') }, { tag: 0x8298, type: 129, bytes: utf8('©工事') },
      { tag: 0x010E, type: 129, bytes: utf8('橋') },   // 3 バイト + 0 = 4 バイトで、欄の中に入る
    ]))!;
    expect(r['作成者']).toBe('現場代理人 山');
    expect(r['著作権']).toBe('©工事');
    expect(r['画像の説明']).toBe('橋');
  });
  test('Exif 3.0 の表題・撮影者など', () => {
    const r = Exif.fromTiff(tiff([], [
      { tag: 0xA436, type: 129, bytes: utf8('掘削状況') }, { tag: 0xA437, type: 129, bytes: utf8('監督員') },
      { tag: 0xA439, type: 2, bytes: utf8('Ver.1.02') }, { tag: 0xA43B, type: 129, bytes: utf8('写真編集ソフト') },
    ]))!;
    expect(r['表題']).toBe('掘削状況');
    expect(r['撮影者']).toBe('監督員');
    expect(r['カメラのファームウェア']).toBe('Ver.1.02');
    expect(r['画像編集ソフト']).toBe('写真編集ソフト');
  });
  test('撮影日時の時差 (Exif 2.31 の OffsetTimeOriginal)。撮影日時そのものは変えない', () => {
    const r = Exif.fromTiff(tiff([], [{ tag: 0x9003, type: 2, bytes: utf8('2026:12:05 10:20:30') }, { tag: 0x9011, type: 2, bytes: utf8('+09:00') }]))!;
    expect(r['撮影日時']).toBe('2026:12:05 10:20:30');
    expect(r['撮影日時の時差']).toBe('+09:00');
  });
});

describe('GPS の高度基準', () => {
  const gps = (ref: number) => [{ tag: 0x0005, type: 1, vals: [ref] }, { tag: 0x0006, type: 5, vals: [4250, 100] }];
  test('0・1 は今までどおり、2・3 は楕円体高 (Exif 3.0)', () => {
    expect(Exif.fromTiff(tiff([], [], gps(0)))!['GPS高度']).toBe('42.5 m');
    expect(Exif.fromTiff(tiff([], [], gps(1)))!['GPS高度']).toBe('-42.5 m (海面下)');
    expect(Exif.fromTiff(tiff([], [], gps(2)))!['GPS高度']).toBe('42.5 m (楕円体高)');
    expect(Exif.fromTiff(tiff([], [], gps(3)))!['GPS高度']).toBe('-42.5 m (楕円体高)');
  });
});
