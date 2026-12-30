// 【追加 0.13891】Jw_cad の画面の円・円弧の点線の刻み: 模様は直線と同じ並びで、横と縦の動きの大きい方で数え、始角から通して続ける
import { describe, expect, test } from 'vitest';
import fs from 'node:fs';
import { CadRenderer } from '../../src/app/formats/cad/cad-renderer';
import { DASH_ROW, MAX_DASH } from '../../src/app/formats/cad/cad-gpu';
import { JwwReader } from '../../src/cad-engine/jww/reader';
import { base, buf, count, d, dw, fullHeader, newClass } from './jww-make';

const circle = (r: number) => (t: number) => [r * Math.cos(t), -r * Math.sin(t)];
const cut = (r: number, pattern: number[]) => CadRenderer.jwwCurveDashes(circle(r), 0, 2 * Math.PI, pattern, r * 2 * Math.PI)!;

describe('円の点線の刻み', () => {
  test('4 画素の模様は、半径 31 の円に 44 個、92 の円に 130 個 (実際の長さで刻むより少ない)', () => {
    expect(cut(31, [2, 2]).length).toBe(44);
    expect(cut(92, [2, 2]).length).toBe(131);   // 130 個と、始点の半端の 1 個
  });
  test('始角から反時計回りに、模様の先頭 (線) から始める。右端の線は縦の動きで 13 画素', () => {
    const d = cut(200, [13, 2, 2, 2]);
    expect(d[0][0]).toBe(0);
    expect(200 * Math.sin(d[0][1])).toBeCloseTo(13, 0);
    expect(200 * Math.sin(d[1][0])).toBeCloseTo(15, 0);
  });
  test('ビット 0 が長い線の途中にある模様 (空き 0 で組にする) は、半分の線から描き始める', () => {
    const d = cut(200, [13, 2, 2, 2, 13, 0]);
    expect(200 * Math.sin(d[0][1])).toBeCloseTo(13, 0);
    expect(200 * Math.sin(d[1][0])).toBeCloseTo(15, 0);
  });
  test('奇数個の模様は canvas の破線と同じく 2 回並べる', () => {
    const d = cut(100, [3, 1, 1]);
    expect(100 * (Math.sin(d[1][1]) - Math.sin(d[1][0]))).toBeCloseTo(1, 1);
  });
  test('大きすぎる弧と、長さの無い模様は分けない', () => {
    expect(cut(1e7, [2, 2])).toBeNull();
    expect(cut(10, [0, 0])).toBeNull();
  });
});

describe('直線の点線の伸び縮み', () => {
  test('長さに模様が整数個 (切り捨て、最小 1) 入るように伸ばす', () => {
    const p = [13, 2, 2, 2, 13, 0];
    expect(CadRenderer.jwwScreenFit(p, 100)).toBeCloseTo(100 / 96);
    expect(CadRenderer.jwwScreenFit(p, 63)).toBeCloseTo(63 / 32);
    expect(CadRenderer.jwwScreenFit(p, 8)).toBeCloseTo(8 / 32);
    expect(CadRenderer.jwwScreenFit(p, 0)).toBe(1);
  });
});

describe('GPU の模様の表', () => {
  // 行の幅が WebGPU と表を作る側でずれると、WebGPU だけ別の線種の模様になる
  const src = (name: string) => fs.readFileSync('src/app/formats/cad/' + name, 'utf8');
  test('1 行の数は区間の上限 + 2 で、上限と幅は 1 か所で決める', () => {
    expect(DASH_ROW).toBe(MAX_DASH + 2);
    expect(MAX_DASH).toBeGreaterThanOrEqual(34);   // 32 ビットの模様をビット 0 から並べた時の最大
    const gl = src('cad-gl.ts'), gpu = src('cad-gpu.ts');
    expect(gl).not.toMatch(/const (MAX_DASH|DASH_ROW)\b/);
    expect(gl).toMatch(/const dw = DASH_ROW\b/);
    expect(gl).toMatch(/tex2d\(gl, dashTex, gl\.R32F, DASH_ROW,/);
    // WGSL は行の番号に必ず ${DASH_ROW} を掛ける (数を直接書かない)
    const rows = gpu.match(/dash\[row \* [^ \]]+/g)!;
    expect(rows.length).toBeGreaterThanOrEqual(4);
    for (const r of rows) expect(r).toBe('dash[row * ${DASH_ROW}');
  });
});

describe('円周だけのソリッド (111) の色', () => {
  // 中心・半径・扁平率・傾き・開始角・円弧角・形の指定。任意色 (10) は後ろに RGB が付く
  const solid = async (color: number) => {
    const body = [...base({ style: 111, color }), ...[0, 0, 10, 1, 0, 0, 2 * Math.PI, 100].flatMap(d), ...(color === 10 ? dw(0x123456) : [])];
    const doc: any = await JwwReader.parse(buf([...fullHeader({ pens: [0, 3, 7] }), ...count(1), ...newClass('CDataSolid'), ...body, ...count(0)]));
    return (doc._paperLayouts?.length ? doc._paperLayouts.flatMap((p: any) => p.entitiesArr) : doc._entities)[0]._props;
  };
  test('任意色 (線色 10) は付加の RGB の色の実線で、幅は線色 1 の幅 (仕様書版 11。版 10 の「線色 1」は誤り)', async () => {
    const [one, any] = [await solid(1), await solid(10)];
    expect(any.penNumber).toBe(10);
    expect(any.jwwScreenColor?.toHex().toLowerCase()).toBe('#563412');
    expect(any.lineTypeName).toBe(one.lineTypeName);
    expect(any.lineweight).toBe(one.lineweight);
  });
});

describe('実点の画面の大きさ', () => {
  // 後ろの 11 個の指定の 0 番は画面、1 番は印刷で「実点を指定の半径で描く」
  const load = async (flags: Record<number, number>) => await JwwReader.parse(buf([...fullHeader({ flags, tenMm: [0, 2, 2] }), ...count(0), ...count(0)])) as any;
  const call = (name: '_pointRadius' | '_pointMm', doc: any, extra: object = {}) => (CadRenderer.prototype[name] as (e?: unknown) => number).call({ doc, ...extra } as never, { _props: { pointMm: 2 } });
  test('指定の無い図面は画面で直径 7 画素。印刷・一覧の絵・ほかの図面は今までどおり', async () => {
    const plain = await load({});
    expect(call('_pointRadius', plain)).toBe(3.5);
    expect(call('_pointRadius', plain, { _printing: true })).toBe(0.75);
    expect(call('_pointRadius', plain, { isThumbnail: true })).toBe(0.75);
    expect(call('_pointRadius', {})).toBe(0.75);
    expect(call('_pointRadius', { _shp: {} })).toBe(2.5);
  });
  test('指定の半径は、画面では 0 番、印刷では 1 番が立つ時だけ使う', async () => {
    const screen = await load({ 0: 1 }), print = await load({ 1: 1 });
    expect([screen._jww.pointScreen, screen._jww.pointPrint]).toEqual([true, undefined]);
    expect([print._jww.pointScreen, print._jww.pointPrint]).toEqual([undefined, true]);
    expect([call('_pointMm', screen), call('_pointMm', screen, { _printing: true })]).toEqual([2, 0]);
    expect([call('_pointMm', print), call('_pointMm', print, { _printing: true })]).toEqual([0, 2]);
    expect(call('_pointMm', {})).toBe(2);
  });
});
