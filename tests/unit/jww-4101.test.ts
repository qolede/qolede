// 【追加 0.4101】JWW の点の矢印・点マーカー (点コード) と、文字の書体名
import { describe, expect, test } from 'vitest';
import { JwwReader } from '../../src/cad-engine/jww/reader';
import { CadCircle, CadLine, CadPoint, CadSolid, CadText, CadWipeout } from '../../src/cad-engine/common/model';
import { CadRenderer } from '../../src/app/formats/cad/cad-renderer';
import { ascii, base, buf, d, dw, header, newClass, text, w } from './jww-make';

const allEntities = (doc: any): any[] => doc._paperLayouts?.length ? doc._paperLayouts.flatMap((p: any) => p.entitiesArr) : doc._entities;
/** 点 (線種 100 なら点コード・表示角・表示倍率つき) */
const ten = (x: number, y: number, opt: { code?: number; rad?: number; scale?: number; kari?: number } = {}) =>
  opt.code === undefined ? [...base({ style: 1 }), ...d(x), ...d(y), ...dw(opt.kari ?? 0)]
    : [...base({ style: 100 }), ...d(x), ...d(y), ...dw(opt.kari ?? 0), ...dw(opt.code >>> 0), ...d(opt.rad ?? 0), ...d(opt.scale ?? 1)];
const parseTen = async (bytes: number[]) => allEntities(await JwwReader.parse(buf([...header(), ...w(1), ...newClass('CDataTen'), ...bytes, ...w(0)])));

describe('点の矢印・点マーカー', () => {
  test('6 (塗った矢印) は塗った三角、先は点の位置で表示角の向き', async () => {
    const es = await parseTen(ten(10, 20, { code: 6, rad: Math.PI / 2 }));
    expect(es.length).toBe(1);
    const s = es[0] as CadSolid;
    expect(s).toBeInstanceOf(CadSolid);
    const pts = [s.p1, s.p2, s.p3].map((p: any) => [Math.round(p.x * 100) / 100, Math.round(p.y * 100) / 100]);
    expect(pts[0]).toEqual([10, 20]);
    expect(pts[1][1]).toBeLessThan(20);   // 上向きの矢印なので、後ろの角は下
  });
  test('1 (白抜きの矢印) は下を隠す三角、−2 (円) は丸、倍率が大きさに効く', async () => {
    expect((await parseTen(ten(0, 0, { code: 1 })))[0]).toBeInstanceOf(CadWipeout);
    const c = (await parseTen(ten(5, 5, { code: -2, scale: 2 })))[0] as CadCircle;
    expect(c).toBeInstanceOf(CadCircle);
    expect(c.radius()).toBeCloseTo(2.5);
    expect((await parseTen(ten(0, 0, { code: -7 }))).every((e: any) => e instanceof CadLine)).toBe(true);
  });
  test('コード 0・知らないコードは今までどおり点、仮点は描かない、ふつうの点はそのまま', async () => {
    expect((await parseTen(ten(1, 2, { code: 0 })))[0]).toBeInstanceOf(CadPoint);
    expect((await parseTen(ten(1, 2, { code: 50 })))[0]).toBeInstanceOf(CadPoint);
    expect((await parseTen(ten(1, 2, { code: 6, kari: 1 }))).length).toBe(0);
    expect((await parseTen(ten(1, 2)))[0]).toBeInstanceOf(CadPoint);
  });
  test('矢印は線色の画面の色を持つ', async () => {
    const s = (await parseTen(ten(0, 0, { code: 6 })))[0];
    expect(s.properties().penNumber).toBe(1);
    expect(s.properties().jwwScreenColor).toBeTruthy();
  });
});

describe('文字の書体', () => {
  test('JWW の文字は図面の書体名で描く (大きさは em のまま)', () => {
    expect(CadRenderer.jwwFace('ＭＳ ゴシック')).toBe(CadRenderer.DEFAULT_FACE);
    expect(CadRenderer.jwwFace('')).toBe(CadRenderer.DEFAULT_FACE);
    const m = CadRenderer.jwwFace('ＭＳ 明朝');
    expect(m.k).toBe(1);
    expect(m.css).toBe("'MS Mincho', 'ＭＳ 明朝', serif");
    expect(CadRenderer.jwwFace('メイリオ').css).toBe("'メイリオ', 'MS Gothic', sans-serif");
  });
  test('描くときの font に書体名が入る', async () => {
    const t = allEntities(await JwwReader.parse(buf([...header(), ...w(1), ...newClass('CDataMoji'), ...text(ascii('AB'), { ex: 2.5, font: 'MS Mincho' }), ...w(0)])))[0] as CadText;
    const fonts: string[] = [];
    const ctx: any = new Proxy({}, { get: (o: any, k: string) => k in o ? o[k] : (k === 'measureText' ? () => ({ width: 10 }) : (..._a: any[]) => { if (k === 'fillText') fonts.push(o.font); }), set: (o: any, k: string, v: any) => { o[k] = v; return true; } });
    const r: any = Object.create(CadRenderer.prototype);
    r.ctx = ctx; r.view = { scale: 10 }; r.theme = 'white'; r.doc = null;
    r.toScreen = (x: number, y: number) => [x * 10, -y * 10];
    r._minFontPx = () => 1;
    r._paintText(t, 10);
    expect(fonts.length).toBeGreaterThan(0);
    expect(fonts[0]).toContain("'MS Mincho'");
    expect(fonts[0]).toContain('25px');
  });
});
