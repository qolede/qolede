// @vitest-environment happy-dom
// 【追加 0.14381】SXF の図面確認を表示確認要件書 (R7.12) の 5-1・5-2 に合わせる
import { describe, expect, test } from 'vitest';
import { CadInsert, CadLine, CadPolyline, CadSpline, CadText, EntityProperties, Point2D } from '../../src/cad-engine/index';
import { SxfCheck } from '../../src/cad-engine/sxf/check';

const facts = (o: object) => ({ sheetSeen: true, sheetType: 9, orient: 1, sheetW: 841, sheetH: 594, layers: [], userColors: 0, userFonts: [], userWidths: [], usedWidths: [], vertHoriz: 0, nonJis: 0, version: '3.1', ...o });
const at = (o: object, item: string) => SxfCheck.atParse(facts(o) as never).find(n => n.item === item);
const P = (color = '#000000', lt = 'CONTINUOUS', w = 0.25) => EntityProperties.of('0', 'D-STR', color, lt, w);
const line = (x0: number, y0: number, x1: number, y1: number, p = P()) => new CadLine(new Point2D(x0, y0), new Point2D(x1, y1), p);
const items = (es: unknown[], bg?: number, pats?: Record<string, number[]>) => SxfCheck.afterLayout(es as never, 841, 594, bg, pats).map(n => n.item);

describe('SXF の図面確認', () => {
  test('図面の大きさ: 特別延長・例外延長は合う。協議の大きさと規定の外は確かめる', () => {
    expect(at({ sheetW: 1783, sheetH: 841 }, '図面の大きさ')).toMatchObject({ level: 'info', text: 'A1×3 1783 × 841 mm' });
    expect(at({ sheetW: 1000, sheetH: 594 }, '図面の大きさ')!.text).toContain('協議');
    expect(at({ sheetW: 1000, sheetH: 500 }, '図面の大きさ')!.text).toContain('図面の大きさではありません');
  });
  test('線幅の比率は表 11 の組合せ', () => {
    expect(at({ usedWidths: [0.13, 0.25, 0.5, 1.4] }, '線幅の比率')).toBeUndefined();
    expect(at({ usedWidths: [0.13, 0.35, 0.7] }, '線幅の比率')).toBeUndefined();
    expect(at({ usedWidths: [0.25, 0.35] }, '線幅の比率')).toBeDefined();
  });
  test('色は使っている図形で、±5 の違いは既定義色。背景同色', () => {
    expect(items([line(0, 0, 10, 0, P('#c40080'))])).not.toContain('色');
    expect(items([line(0, 0, 10, 0, P('#123456'))])).toContain('色');
    expect(items([line(0, 0, 10, 0, P('#ffffff'))])).toContain('背景同色');
    expect(items([line(0, 0, 10, 0, P('#ffffff'))], 0)).not.toContain('背景同色');
  });
  test('ユーザ定義線種は表 7 で判定する', () => {
    const e = [line(0, 0, 10, 0, P('#000000', 'SXF_USER_17'))];
    expect(items(e, 0xffffff, { SXF_USER_17: [6, -1] })).not.toContain('線種');
    expect(items(e, 0xffffff, { SXF_USER_17: [6, -1, 6, -1, 1, -1] })).not.toContain('線種');
    expect(items(e, 0xffffff, { SXF_USER_17: [6, -1, 3, -1, 1, -1] })).toContain('線種');
  });
  test('ショートベクトルは 2 つ以上続くもの。縦書きの文字の大きさは確かめない', () => {
    expect(items([line(0, 0, 0.005, 0)])).not.toContain('ショートベクトル');
    expect(items([line(0, 0, 0.005, 0), line(0.005, 0, 0.009, 0)])).toContain('ショートベクトル');
    const t = (vert: boolean) => new CadText(new Point2D(10, 10), 30, 'あ', 0, 1, '', 0, 0, null, vert, P());
    expect(items([t(true)])).not.toContain('文字の大きさ');
    expect(items([t(false)])).toContain('文字の大きさ');
  });
  test('用紙の外: 回した文字は回した矩形で、スプラインは曲線の上で確かめる', () => {
    const t = (x: number, rot: number, ha: number) => { const e = new CadText(new Point2D(x, 100), 5, '長い図面名', rot, 1, '', ha, 1, null, false, P()); e.fitW = 100; return e; };
    expect(items([t(10, 90, 0)])).not.toContain('用紙外図形');
    expect(items([t(3, 90, 0)])).toContain('用紙外図形');
    expect(items([t(30, 0, 1)])).toContain('用紙外図形');
    expect(items([t(800, 90, 0)])).not.toContain('用紙外図形');
    const sp = (y: number) => new CadSpline(3, 0, [0, 0, 0, 0, 1, 1, 1, 1], [new Point2D(10, 10), new Point2D(20, y), new Point2D(30, y), new Point2D(40, 10)], [], P());
    expect(items([sp(-8)])).toContain('用紙外図形');   // 曲線の下の端は y = -3.5
    expect(items([sp(-0.5)])).not.toContain('用紙外図形');   // 制御点は外でも曲線は中 (下の端 y = 2.1)
  });
  test('重複図形は定義ごと。配置・スプラインの重なりも数える', () => {
    const dup = (es: unknown[], defs: unknown[][]) => SxfCheck.afterLayout(es as never, 841, 594, 0xffffff, {}, defs as never).find(n => n.item === '重複図形')?.text || '';
    const l = () => line(10, 10, 20, 10);
    expect(dup([l(), l()], [[l()], [l()]])).toBe('');   // 別の定義どうしは比べない
    expect(dup([l()], [[], [l(), l()]])).toContain(' 1 個');
    const ins = () => new CadInsert('g', new Point2D(5, 5), 1, 1, 0, P());
    expect(dup([], [[ins(), ins()]])).toContain(' 1 個');
    const sp = () => new CadSpline(3, 0, [0, 0, 0, 0, 1, 1, 1, 1], [new Point2D(10, 10), new Point2D(20, 20), new Point2D(30, 20), new Point2D(40, 10)], [], P());
    expect(dup([], [[sp(), sp()]])).toContain(' 1 個');
  });
  test('画像の枠は一部でも用紙の中なら用紙の外にしない', () => {
    const frame = (x: number) => { const p = P(); p.rasterIdx = 0; return new CadPolyline([[x, 10], [x + 100, 10], [x + 100, 60], [x, 60]].map(([a, b]) => new CadPolyline.Vertex(new Point2D(a, b))), true, p); };
    expect(items([frame(800)])).not.toContain('用紙外図形');
    expect(items([frame(900)])).toContain('用紙外図形');
  });
});
