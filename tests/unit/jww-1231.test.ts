// 【追加 0.1231】JWW のソリッドの任意色を既定の描き方でも RGB で塗る・見出しの描く順 (JwwExchange・jwdatafmt.txt の見出しの並び)
import { JwwReader as JwwRef } from './ref/jww-9851-ts'
import { describe, expect, test } from 'vitest';
import { CadColor, CadLine, CadSolid, CadText, EntityProperties, Point2D } from '../../src/cad-engine/common/model';
import { JwwReader } from '../../src/cad-engine/jww/reader';
import { CadRenderer } from '../../src/app/formats/cad/cad-renderer';
import { buf, fullHeader } from './jww-make';

const solidProps = (rgb: string) => {
  const p = EntityProperties.of('0-0', CadColor.fromHex('#000000', CadColor.RGB), '', 0.18);
  p.penNumber = 10;
  p.jwwScreenColor = CadColor.fromHex(rgb, CadColor.RGB);
  return p;
};

describe('ソリッドの任意色', () => {
  test('印刷向けの色でも RGB で塗る (薄い灰色が黒くならない)', () => {
    expect(CadRenderer.entityColor(solidProps('#c0c0c0'), null, 'white', 'print').toLowerCase()).toBe('#c0c0c0');
    expect(CadRenderer.entityColor(solidProps('#ab5612'), null, 'black', 'print').toLowerCase()).toBe('#ab5612');
  });
  test('真っ白は背景の色 (白抜き)、真っ黒は線と同じに背景に合わせる', () => {
    expect(CadRenderer.entityColor(solidProps('#ffffff'), null, 'white', 'print').toLowerCase()).toBe('#ffffff');
    expect(CadRenderer.entityColor(solidProps('#ffffff'), null, 'black', 'print').toLowerCase()).toBe(CadRenderer.themeBg('black'));
    expect(CadRenderer.entityColor(solidProps('#000000'), null, 'black', 'print').toLowerCase()).toBe('#ffffff');
    expect(CadRenderer.entityColor(solidProps('#000000'), null, 'white', 'print').toLowerCase()).toBe('#000000');
  });
  test('任意色でない図形は今までどおり印刷向けの色', () => {
    const p = EntityProperties.of('0-0', CadColor.fromHex('#000000', CadColor.RGB), '', 0.18);
    p.penNumber = 3;
    p.jwwScreenColor = CadColor.fromHex('#00c000', CadColor.RGB);
    expect(CadRenderer.entityColor(p, null, 'white', 'print').toLowerCase()).toBe('#000000');
  });
});

describe('見出しの描く順', () => {
  const read = (opt: { drawFirst?: number; mojiBG?: number }) => {
    const b = Uint8Array.from(fullHeader({ lineTypes: { 2: [0x99999999, 4, 5, 5] }, ...opt }));
    return (JwwRef as any).readHeader(b.buffer as ArrayBuffer).order;
  };
  test('BitMap・ソリッドを最初に描画 (一位) と中の順 (十位)、文字を最後に (文字の描画状態の十位)', () => {
    expect(read({ drawFirst: 1, mojiBG: 11 })).toEqual({ first: 1, solidOrder: 0, textLast: true });
    expect(read({ drawFirst: 32, mojiBG: 1 })).toEqual({ first: 2, solidOrder: 3, textLast: false });
    expect(read({ drawFirst: 0, mojiBG: 0 })).toEqual({ first: 0, solidOrder: 0, textLast: false });
  });
  test('線種の形がでたらめな見出し (並びがずれた) では使わない', () => {
    const b = Uint8Array.from(fullHeader({ lineTypes: { 2: [0x99999999, 99, 5, 5] }, drawFirst: 1 }));
    expect((JwwRef as any).readHeader(b.buffer as ArrayBuffer).order).toBeUndefined();
  });

  const sol = (layer: string, pen: number) => {
    const p = EntityProperties.of(layer, CadColor.fromHex('#000000', CadColor.RGB), '', 0.18);
    p.penNumber = pen;
    return new CadSolid(new Point2D(0, 0), new Point2D(1, 0), new Point2D(1, 1), new Point2D(0, 1), p);
  };
  const ln = (layer: string) => new CadLine(new Point2D(0, 0), new Point2D(1, 1), EntityProperties.of(layer, CadColor.fromHex('#000000', CadColor.RGB), '', 0.18));
  const tx = (layer: string) => new CadText(new Point2D(0, 0), 2.5, 'A', 0, 1, 'MS Gothic', 0, 0, new Point2D(0, 0), EntityProperties.of(layer, CadColor.fromHex('#000000', CadColor.RGB), '', 0.18));
  test('ソリッドを先に (レイヤ順)、ほかは並びの順、文字は最後', () => {
    const l0 = ln('0-0'), t0 = tx('0-0'), s1 = sol('0-1', 10), s0 = sol('0-0', 10), l1 = ln('0-1'), sF = sol('1-F', 2);
    const cache = { '0-1': [l1, s1], '0-0': [t0, l0, s0], '1-F': [sF] } as any;
    expect(CadRenderer.jwwSequence(cache, { first: 1, solidOrder: 0, textLast: true })).toEqual([s0, s1, sF, l1, l0, t0]);
    expect(CadRenderer.jwwSequence(cache, { first: 2, solidOrder: 3, textLast: false })).toEqual([sF, s1, s0, l1, t0, l0]);   // レイヤ逆順
    expect(CadRenderer.jwwSequence(cache, { first: 1, solidOrder: 1, textLast: false })).toEqual([s0, s1, sF, l1, t0, l0]);   // 【変更 0.14101】レイヤ順が先、同じレイヤの中を色順
    expect(CadRenderer.jwwSequence(cache, { first: 0, solidOrder: 0, textLast: true })).toEqual([l1, s1, l0, s0, sF, t0]);   // 先に描かない
  });
  test('画像の枠は一位 1 なら先頭、2 ならソリッドの次', () => {
    const img = ln('0-1'); img.properties().rasterIdx = 0;
    const s = sol('0-0', 10), l = ln('0-0');
    const cache = { '0-0': [l, s], '0-1': [img] } as any;
    expect(CadRenderer.jwwSequence(cache, { first: 1, solidOrder: 0, textLast: false })).toEqual([img, s, l]);
    expect(CadRenderer.jwwSequence(cache, { first: 2, solidOrder: 0, textLast: false })).toEqual([s, img, l]);   // 【変更 0.14101】2 はソリッド → 画像 → ほか
  });
  test('図面全体: 見出しの設定が doc._jww.order に入る', async () => {
    const { w, dw } = await import('./jww-make');
    const h = fullHeader({ lineTypes: { 2: [0x99999999, 4, 5, 5] }, drawFirst: 1, mojiBG: 11 });
    const doc: any = await JwwReader.parse(buf([...h, ...w(0), ...w(0), ...dw(0)]));
    expect(doc._jww.order).toEqual({ first: 1, solidOrder: 0, textLast: true });
  });
});
