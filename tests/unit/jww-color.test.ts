// JWW の線の色 (0.758)。見出しの色の表 (画面表示色・SXF の拡張線色) の読みと、図形ごとの色の決め方を、
// 見本の .jww (版違いのすべて) と、jwdatafmt.txt のとおりに作った列で確かめる。
import fs from 'node:fs';
import path from 'node:path';
import { JwwBinaryReader, JwwReader as JwwRef } from './ref/jww-9851-ts'
import { describe, expect, test } from 'vitest';
import { JwwReader } from '../../src/cad-engine/jww/reader';
import { CadColor, EntityProperties } from '../../src/cad-engine/common/model';
import { CadRenderer } from '../../src/app/formats/cad/cad-renderer';

const w = (v: number) => [v & 255, (v >> 8) & 255];
const d = (v: number) => Array.from(new Uint8Array(new Float64Array([v]).buffer));
const dw = (v: number) => [v & 255, (v >> 8) & 255, (v >> 16) & 255, (v >>> 24) & 255];
const base = (color: number, style = 1) => [...dw(0), style, ...w(color), ...w(0), ...w(0), ...w(0), ...w(0)];   // 15 バイト (Ver3.51 以降)
const reader = (bytes: number[]) => new JwwBinaryReader(new Uint8Array(bytes).buffer);
const hexOf = (p: any, key: 'color' | 'jwwScreenColor') => p[key] ? p[key].toHex().toLowerCase() : null;

describe('JWW の線の色', () => {
  test('線色 1〜9: 既定は今までどおり (1〜7 黒、8 灰、9 薄灰)。jw_cad の画面の色は別に持つ', () => {
    const one = (JwwRef as any).readCDataBase(reader(base(1)), 700);
    expect(hexOf(one, 'color')).toBe('#000000');
    expect(hexOf(one, 'jwwScreenColor')).toBe('#00c0c0');   // 見出しが無いときは jw_cad の既定 (水色)
    const two = (JwwRef as any).readCDataBase(reader(base(2)), 700);
    expect(hexOf(two, 'jwwScreenColor')).toBeNull();          // 画面も黒なら持たない
    expect(hexOf((JwwRef as any).readCDataBase(reader(base(8)), 700), 'color')).toBe('#808080');
  });
  test('見出しの画面表示色があればそれを使う', () => {
    const r = reader(base(3));
    r.colors = { screen: ['#000000', '#00ffff', '#ffffff', '#00ff00', '#ffff00', '#ff00ff', '#ff0000', '#008080', '#ff0000', '#808080'], ext: null };
    expect(hexOf((JwwRef as any).readCDataBase(r, 700), 'jwwScreenColor')).toBe('#00ff00');
  });
  test('線色 100 以上 (SXF の拡張線色) は見出しの表、無ければ SXF の標準 16 色。既定の描き方でもその色', () => {
    const r = reader(base(102));
    r.colors = { screen: JwwReader.JWW_SCREEN_COLORS, ext: Array.from({ length: 257 }, (_, i) => i === 2 ? '#123456' : '#000000') };
    const p = (JwwRef as any).readCDataBase(r, 700);
    expect(hexOf(p, 'color')).toBe('#123456');
    expect(p.penNumber).toBe(102);
    expect(hexOf((JwwRef as any).readCDataBase(reader(base(102)), 700), 'color')).toBe('#ff0000');   // 表が無い: SXF の 2 は赤
    expect(hexOf((JwwRef as any).readCDataBase(reader(base(109)), 700), 'color')).toBe('#c00080');   // 9 は牡丹 (0.670 までは薄灰)
  });
  test('ソリッドの任意色 (線色 10) は RGB を jw_cad の画面の色に持つ。拡張線色 110 は RGB を読まない', () => {
    const quad = [0, 0, 1, 0, 1, 1, 0, 1].flatMap(d);
    const r = reader([...base(10), ...quad, ...dw(0x0000ff)]);   // COLORREF 0x00BBGGRR: 赤
    const s: any = (JwwRef as any).parseCDataSolid(r, 700);
    expect(r.remaining()).toBe(0);
    expect(hexOf(s._props, 'color')).toBe('#000000');
    expect(hexOf(s._props, 'jwwScreenColor')).toBe('#ff0000');
    const r2 = reader([...base(110), ...quad]);
    (JwwRef as any).parseCDataSolid(r2, 700);
    expect(r2.remaining()).toBe(0);
  });

  const DIR = path.resolve(__dirname, '../../../電子成果品CADsample');
  const files = fs.existsSync(DIR) ? fs.readdirSync(DIR).filter(f => /\.jww$/i.test(f)) : [];
  test.skipIf(!files.length)('見本の .jww (版 2.30〜7.00 のすべて) の見出しから色の表が読める', () => {
    for (const f of files) {
      const u8 = fs.readFileSync(path.join(DIR, f));
      const buf = u8.buffer.slice(u8.byteOffset, u8.byteOffset + u8.byteLength);
      const ver = new DataView(buf).getUint32(8, true);
      const c = (JwwRef as any).readHeader(buf).colors;   // 【変更 0.1691】0.1033 で readHeaderColors は readHeader に替わった (0.1033〜0.1690 はこの試験が作者の PC で落ちていた。26 回目のレビュー R2)
      expect(c, f).not.toBeNull();
      expect(c!.screen.length).toBe(10);
      if (ver >= 420) {
        expect(c!.ext, f).not.toBeNull();
        expect(c!.ext!.slice(1, 5)).toEqual(['#000000', '#ff0000', '#00ff00', '#0000ff']);   // SXF の 1 黒・2 赤・3 緑・4 青
      } else {
        expect(c!.ext).toBeNull();
      }
    }
  });

  // 線色 2・線幅 50 (base の線幅の欄を書き換える)
  const withWidth = (color: number, width: number) => { const b = base(color); b[7] = width & 255; b[8] = width >> 8; return b; };
  test('図形ごとの線幅: 見出しが 1/100mm 単位の図面で 0 でないときだけ 値 ÷ 100 mm (0.758)', () => {
    const r = reader(withWidth(2, 50));
    r.colors = { screen: JwwReader.JWW_SCREEN_COLORS, ext: null, width100: true };
    expect((JwwRef as any).readCDataBase(r, 700).lineWeightMm).toBe(0.5);
    const r0 = reader(withWidth(2, 0));
    r0.colors = { screen: JwwReader.JWW_SCREEN_COLORS, ext: null, width100: true };
    expect((JwwRef as any).readCDataBase(r0, 700).lineWeightMm).toBe(0.18);   // 0 は線色ごとの幅
    expect((JwwRef as any).readCDataBase(reader(withWidth(2, 50)), 700).lineWeightMm).toBe(0.18);   // 1/100mm 単位でない図面
    const rt = reader(withWidth(2, 50));
    rt.colors = { screen: JwwReader.JWW_SCREEN_COLORS, ext: null, width100: true };
    expect((JwwRef as any).readCDataBase(rt, 700, true).lineWeightMm).toBe(0.18);   // 文字ではこの WORD は寸法値設定の印
  });
  test('jw_cad の画面の色: ソリッドの任意色は背景に合わせた補正をかけない。線の色は今までどおり補正する (0.758)', () => {
    const solid = EntityProperties.of('L', CadColor.fromHex('#000000', CadColor.RGB), '', 0.18);
    solid.penNumber = 10;
    solid.jwwScreenColor = CadColor.fromHex('#ffffff', CadColor.RGB);
    expect(CadRenderer.entityColor(solid, null, 'white', 'screen').toLowerCase()).toBe('#ffffff');   // 白抜きは白のまま
    solid.jwwScreenColor = CadColor.fromHex('#000000', CadColor.RGB);
    expect(CadRenderer.entityColor(solid, null, 'black', 'screen').toLowerCase()).toBe('#000000');
    expect(CadRenderer.entityColor(solid, null, 'black', 'print').toLowerCase()).toBe('#ffffff');   // 既定の描き方は今までどおり
    const line = EntityProperties.of('L', CadColor.fromHex('#000000', CadColor.RGB), '', 0.18);
    line.penNumber = 2;
    line.jwwScreenColor = CadColor.fromHex('#ffffff', CadColor.RGB);
    expect(CadRenderer.entityColor(line, null, 'white', 'screen').toLowerCase()).toBe('#000000');   // 線の白は白い地で黒に
  });
});
