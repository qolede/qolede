// @vitest-environment happy-dom
// 【追加 0.13051】DynaCAD の図面の描き方を DynaCAD Viewer に合わせる (版 9 以降。版 7 は今までどおり)。
//   描く順はファイルの順、明るい色は白い地でも暗くしない、版 21 の置く記録の無い部分図 (表題欄) を描く。見本はここで作る
import { describe, expect, test } from 'vitest';
import { CadColor, CadHatch, EntityProperties, Point2D } from '../../src/cad-engine/index';
import { DczReader, dczLayout } from '../../src/cad-engine/dcz/reader';
import { CadRenderer } from '../../src/app/formats/cad/cad-renderer';
import { dropTiffAlpha } from '../../src/app/formats/image/tiff-queue';

const ROW = 32;
/** 部品の表の行 (縮尺の文字) が 10 行目、塊は 11 行目の名前の行から 14 行: 区分の表 12〜14 行目 (区分 2 つ)、中身 15〜24 行目 */
const make = (label = '1:1', insert = false) => {
  const data = new Uint8Array(40 * ROW), dv = new DataView(data.buffer);
  const set = (r: number, o: number, v: number) => dv.setUint32(r * ROW + o, v >>> 0, true);
  const rec = (r: number, t: number, n: number, b2: number) => { data.set([t, 0, b2, 0xc0], r * ROW); set(r, 4, n); };
  set(4, 8, 14);   // 部品の表の 1 行目: 中身の始まり 0、行数 14
  data.set(Array.from(new TextEncoder().encode(label)), 10 * ROW + 8);
  set(11, 4, 1); set(11, 8, 0x8a8a);
  set(12, 4, 3); set(12, 8, 10);
  set(13, 8, 6); set(13, 12, 3);
  set(14, 4, 6); set(14, 8, 4); set(14, 12, 5);
  rec(15, 0x81, 3, 0x20);
  rec(21, 0x81, 3, 0x20);
  if (insert) { rec(30, 0x10, 7, 0); set(32, 4, 1); }
  return data;
};
const bodyRows = (version: string, label?: string, insert?: boolean) => dczLayout(make(label, insert), version).recs.filter(r => !r.part && r.t === 0x81).map(r => r.r);

describe('版 21 の置く記録の無い部分図', () => {
  test('中身を図面の本体として描く', () => { expect(bodyRows('21')).toEqual([15, 21]); });
  test('版 7・16 は今までどおり', () => { for (const v of ['7', '16']) expect(bodyRows(v)).toEqual([]); });
  test('置く記録 (0x10) があるものは部品のまま', () => { expect(bodyRows('21', '1:1', true)).toEqual([]); });
  test('縮尺の前に字の付く部品は描かない (0.1737)', () => { expect(bodyRows('21', 'S1:50')).toEqual([]); });
});

describe('色と塗り', () => {
  const asIs = (hex: string) => { const c = CadColor.fromHex(hex); c.asIs = true; return c; };
  test('用紙の色の分かる図面の色はそのまま。印刷とほかの図面の色は今までどおり', () => {
    expect(CadRenderer.resolveColor(CadColor.fromHex('#cccccc'), null, 'white')).not.toBe('#cccccc');
    expect(CadRenderer.resolveColor(asIs('#000040'), null, 'black')).toBe('#000040');
    expect(CadRenderer.resolveColor(asIs('#cccccc'), null, 'white')).toBe('#cccccc');
    expect(CadRenderer.resolveColor(CadColor.byLayer(), asIs('#ffffcc'), 'white')).toBe('#ffffcc');
    CadRenderer.printing = true;
    try { expect(CadRenderer.resolveColor(asIs('#000040'), null, 'black')).toBe(CadRenderer.resolveColor(CadColor.fromHex('#000040'), null, 'black')); } finally { CadRenderer.printing = false; }
    expect(CadColor.of(structuredClone(asIs('#cccccc'))).asIs).toBe(true);
  });
});

describe('間を空けずに続く画像', () => {
  /* APP1 (中に小さい JPEG の FF D9) と走査 (FF 00・RST を含む) のある JPEG */
  const jpeg = (mark: number) => [0xff, 0xd8, 0xff, 0xe1, 0, 8, 0xff, 0xd8, 0xff, 0xd9, 0, 0, 0xff, 0xda, 0, 4, 1, 1, mark, 0xff, 0x00, 0xff, 0xd0, 5, 0xff, 0xd9];
  test('区分をたどって 1 枚ずつに分ける', () => {
    const file = new Uint8Array([9, 9, 9, ...jpeg(11), ...jpeg(22), ...jpeg(33), 0, 0, 0, 0, 0, 0]);
    expect(DczReader.images(file, 0).map(a => Array.from(a))).toEqual([jpeg(11), jpeg(22), jpeg(33)]);
  });

  test('MPF の索引のある写真は、控えの画像までを 1 枚にする', () => {
    for (const le of [true, false]) {
      const u16 = (v: number) => le ? [v & 255, v >> 8] : [v >> 8, v & 255];
      const u32 = (v: number) => le ? [...u16(v & 0xffff), ...u16(v >>> 16)] : [...u16(v >>> 16), ...u16(v & 0xffff)];
      const sub = jpeg(44);
      const set = (size0: number, size1: number, off1: number) => {
        const mpf = [...(le ? [0x49, 0x49] : [0x4d, 0x4d]), ...u16(42), ...u32(8), ...u16(1), ...u16(0xb002), ...u16(7), ...u32(32), ...u32(26), ...u32(0),
          ...u32(0), ...u32(size0), ...u32(0), ...u32(0), ...u32(0), ...u32(size1), ...u32(off1), ...u32(0)];
        return [0xff, 0xd8, 0xff, 0xe2, 0, 6 + mpf.length, 0x4d, 0x50, 0x46, 0, ...mpf, 0xff, 0xd9];
      };
      const size0 = set(0, 0, 0).length;
      const head = set(size0, sub.length, size0 - 10);   // II/MM の頭は SOI から 10 バイト目
      const file = new Uint8Array([9, 9, ...head, ...sub, ...jpeg(55), 0, 0, 0, 0, 0, 0]);
      expect(DczReader.images(file, 0).map(a => Array.from(a))).toEqual([[...head, ...sub], jpeg(55)]);
    }
  });
});

describe('画像の透明度を使わない', () => {
  test('TIFF の ExtraSamples を外す (両方のバイト順)', () => {
    for (const le of [true, false]) {
      const b = new ArrayBuffer(8 + 2 + 12 * 2 + 4), v = new DataView(b);
      v.setUint16(0, le ? 0x4949 : 0x4d4d); v.setUint16(2, 42, le); v.setUint32(4, 8, le); v.setUint16(8, 2, le);
      v.setUint16(10, 277, le); v.setUint16(22, 338, le);
      expect(dropTiffAlpha(b)).toBe(true);
      expect([v.getUint16(10, le), v.getUint16(22, le)]).toEqual([277, 65000]);
      expect(dropTiffAlpha(b)).toBe(false);
    }
    expect(dropTiffAlpha(new ArrayBuffer(3))).toBe(false);
  });
});

describe('部分図 "Viewport-…" の順', () => {
  const two = (names: string[]) => {
    const first = 4 + 7 * names.length;   // 部品の表 (1 つ 7 行) の後から部分図 (1 つ 14 行)
    const data = new Uint8Array((first + 14 * names.length + 14) * ROW), dv = new DataView(data.buffer);
    const set = (r: number, o: number, v: number) => dv.setUint32(r * ROW + o, v >>> 0, true);
    const text = (r: number, s: string) => data.set(Array.from(new TextEncoder().encode(s)), r * ROW + 8);
    names.forEach((_, i) => { set(4 + 7 * i, 4, 14 * i); set(4 + 7 * i, 8, 14); text(10 + 7 * i, '1:1'); });
    for (const [k, at] of names.map((_, i) => first + 14 * i).entries()) {
      set(at, 4, 1); text(at, names[k]);
      set(at + 1, 4, 3); set(at + 1, 8, 10);
      set(at + 2, 8, 6); set(at + 2, 12, 3);
      set(at + 3, 4, 6); set(at + 3, 8, 4); set(at + 3, 12, 5);
      data.set([0x81, 0, 0, 0xc0], (at + 4) * ROW); set(at + 4, 4, 3);
    }
    return data;
  };
  test('ファイルで先にある方の範囲を返す (上に描く)', () => {
    expect(dczLayout(two(['Viewport-2', 'Viewport-1']), '16').layout.front).toEqual([[22, 32]]);
  });
  test('3 つ以上はファイルの逆順に描く (最後の部分図はその場のまま)', () => {
    expect(dczLayout(two(['Viewport-3', 'Viewport-2', 'Viewport-1']), '16').layout.front).toEqual([[43, 53], [29, 39]]);
  });
  test('版 7 と、ほかの名前の部分図は順を変えない', () => {
    expect(dczLayout(two(['Viewport-2', 'Viewport-1']), '7').layout.front).toEqual([]);
    expect(dczLayout(two(['A', 'B']), '16').layout.front).toEqual([]);
  });
});

describe('用紙の色', () => {
  const make = (background: string) => { const r = Object.create(CadRenderer.prototype) as CadRenderer; r.theme = 'black'; r.doc = { _dcz: { background } } as unknown as CadRenderer['doc']; return r; };
  test('図面の色を地にし、明るさで背景の名前を決める。印刷と、色の無い図面は利用者の背景', () => {
    expect([make('#ffffee').bgColor(), make('#ffffee').theme]).toEqual(['#ffffee', 'white']);
    expect([make('#000000').bgColor(), make('#000000').theme]).toEqual(['#000000', 'black']);
    expect(make('#808080').theme).toBe('white');
    expect([make('').theme, make('').bgColor()]).toEqual(['black', CadRenderer.themeBg('black')]);
    const p = make('#000000'); (p as unknown as { _printing: boolean })._printing = true; p.theme = 'white';
    expect([p.theme, p.bgColor()]).toEqual(['white', '#ffffff']);
  });
});

describe('DynaCAD の面と塗りの印刷', () => {
  const run = (hex: string, mono: boolean, printing: boolean, level = 1) => {
    const calls: [number, string][] = [];
    const ctx = { mono, globalAlpha: 1, fillStyle: '#000000', save() {}, restore() {}, fill() { calls.push([Math.round(this.globalAlpha * 100) / 100, this.fillStyle]); }, stroke() {} };
    const r = Object.create(CadRenderer.prototype) as CadRenderer;
    Object.assign(r, { ctx, view: { scale: 1, tx: 0, ty: 0 }, _scratchPt1: [0, 0], _printing: printing, doc: { layer: () => null } });
    r.toScreen = (x: number, y: number) => [x, y] as [number, number];
    const h = new CadHatch([[new Point2D(0, 0), new Point2D(1, 0), new Point2D(1, 1)]], CadHatch.HatchType.SOLID, 'SOLID', 0, 1, EntityProperties.of('r1', '0', CadColor.fromHex(hex), '', EntityProperties.LW_BY_LAYER));
    h.opaque = true; h.printTint = level;
    const RealPath2D = globalThis.Path2D;
    globalThis.Path2D = class { moveTo() {} lineTo() {} closePath() {} rect() {} addPath() {} } as unknown as typeof Path2D;
    try { r._paintHatch(h); } finally { globalThis.Path2D = RealPath2D; }
    return calls;
  };
  test('白黒は黒を薄く (下限 6 %)、カラーは元の色を薄く、画面は今までどおり', () => {
    expect(run('#000000', true, true)).toEqual([[0.28, '#000000']]);
    expect(run('#ffffff', true, true)).toEqual([[0.08, '#000000']]);
    expect(run('#ffff00', false, true)).toEqual([[0.35, '#ffff00']]);
    expect(run('#ffff00', true, false)).toEqual([[1, '#000000']]);
    expect(run('#ffff00', true, true, 0.25)).toEqual([[0.06, '#000000']]);
  });
});

