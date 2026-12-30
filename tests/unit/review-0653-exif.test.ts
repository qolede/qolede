// 【追加 0.696】0.653 のレビューの X10・X11・X12 と、0.680 のレビューの EXIF 露出時間・JPEG マーカー。写真の属性と STEP の文字。
// 入力はレビューの台本 (reports/review-0653-crosscheck.cjs・review-0680-exif-exposure-check.cjs・jpeg-marker-fill-check.cjs) と同じ形。
import { describe, expect, test } from 'vitest';
import { Exif } from '../../src/app/formats/image/exif';
import { p21DecodeStepString } from '../../src/cad-engine/sxf/p21-text';

type Ent = { tag: number; type: number; vals: number[] };   // type 3 = SHORT・5 = RATIONAL (vals は分子・分母の並び)・1 = BYTE
/** IFD0 (と Exif・GPS の IFD) を持つ TIFF のメタデータ。le なら II、そうでなければ MM */
function tiff(le: boolean, ifd0: Ent[], exif: Ent[] = [], gps: Ent[] = []) {
  const buf = new ArrayBuffer(4096), dv = new DataView(buf);
  dv.setUint8(0, le ? 0x49 : 0x4d); dv.setUint8(1, le ? 0x49 : 0x4d); dv.setUint16(2, 42, le); dv.setUint32(4, 8, le);
  let data = 1024;
  const ifd = (at: number, ents: Ent[]) => {
    dv.setUint16(at, ents.length, le);
    ents.forEach((e, i) => {
      const o = at + 2 + i * 12;
      dv.setUint16(o, e.tag, le); dv.setUint16(o + 2, e.type, le);
      const n = e.type === 5 ? e.vals.length / 2 : e.vals.length;
      dv.setUint32(o + 4, n, le);
      if (e.type === 5) { dv.setUint32(o + 8, data, le); for (let k = 0; k < e.vals.length; k++) { dv.setUint32(data, e.vals[k], le); data += 4; } }
      else if (e.type === 3) dv.setUint16(o + 8, e.vals[0], le);
      else if (e.type === 1) dv.setUint8(o + 8, e.vals[0]);
      else dv.setUint32(o + 8, e.vals[0], le);
    });
    return at + 2 + ents.length * 12 + 4;
  };
  const ptrs: Ent[] = [];
  if (exif.length) ptrs.push({ tag: 0x8769, type: 4, vals: [300] });
  if (gps.length) ptrs.push({ tag: 0x8825, type: 4, vals: [600] });
  ifd(8, [...ifd0, ...ptrs]);
  if (exif.length) ifd(300, exif);
  if (gps.length) ifd(600, gps);
  return buf;
}
const gps = (alt: number, ref: number) => [
  { tag: 0x0001, type: 2, vals: [0x4e] }, { tag: 0x0002, type: 5, vals: [35, 1, 30, 1, 0, 1] },
  { tag: 0x0003, type: 2, vals: [0x45] }, { tag: 0x0004, type: 5, vals: [139, 1, 45, 1, 0, 1] },
  { tag: 0x0005, type: 1, vals: [ref] }, { tag: 0x0006, type: 5, vals: [alt, 1] },
];

describe('X10・X11 GPS', () => {
  test('緯度・経度を度分秒の数から計算する (LE・BE)', () => {
    for (const le of [true, false]) {
      const r = Exif.fromTiff(tiff(le, [], [], gps(125, 0))) as Record<string, string>;
      expect(r['GPS緯度']).toBe('N 35.5°');
      expect(r['GPS経度']).toBe('E 139.75°');
      expect(r['GPS高度']).toBe('125 m');
    }
  });
  test('高度基準が 1 なら海面下 (負)', () => {
    for (const le of [true, false]) expect((Exif.fromTiff(tiff(le, [], [], gps(125, 1))) as Record<string, string>)['GPS高度']).toBe('-125 m (海面下)');
  });
});

describe('EXIF 露出時間', () => {
  const exp = (a: number, b: number) => (Exif.fromTiff(tiff(true, [], [{ tag: 0x829a, type: 5, vals: [a, b] }])) as Record<string, string>)['露出時間'];
  test('分子・分母のまま約分して出す。1 秒以上は秒', () => {
    expect([exp(2, 5), exp(4, 5), exp(1, 100), exp(10, 1000), exp(2, 1), exp(3, 2)]).toEqual(['2/5 秒', '4/5 秒', '1/100 秒', '1/100 秒', '2 秒', '1.5 秒']);
  });
});

describe('JPEG マーカーの前の FF', () => {
  test('APP1 の前に詰め物の FF があっても Exif を読む', () => {
    const t = new Uint8Array(tiff(true, [{ tag: 0x010f, type: 2, vals: [0] }], [{ tag: 0x829a, type: 5, vals: [1, 100] }]));
    const app1 = new Uint8Array(2 + 2 + 6 + t.length);
    app1.set([0xff, 0xe1, (app1.length - 2) >> 8, (app1.length - 2) & 255, 0x45, 0x78, 0x69, 0x66, 0, 0]); app1.set(t, 10);
    for (const fill of [0, 1, 3]) {
      const j = new Uint8Array(2 + fill + app1.length + 2);
      j.set([0xff, 0xd8]); j.fill(0xff, 2, 2 + fill); j.set(app1, 2 + fill); j.set([0xff, 0xd9], j.length - 2);
      const r = Exif.fromJpeg(j.buffer) as Record<string, string> | null;
      expect(r && r['露出時間']).toBe('1/100 秒');
    }
  });
});

describe('X12 STEP の \\X4\\', () => {
  test('8 桁の 16 進を 1 文字にする (\\X2\\ と同じ結果)', () => {
    expect(p21DecodeStepString('\\X4\\000065E50000672C\\X0\\')).toBe('日本');
    expect(p21DecodeStepString('\\X2\\65E5672C\\X0\\')).toBe('日本');
    expect(p21DecodeStepString('\\X4\\0001F600\\X0\\')).toBe('😀');
  });
});
