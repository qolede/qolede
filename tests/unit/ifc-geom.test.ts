// 【追加 0.590】IFC の形状の取り出し (src/app/40-ifc-geom.ts)。同梱の wasm をそのまま動かす。画面は煙試験 (tests/regress/ifc-geom-smoke.mjs) で見る
import { readFileSync } from 'node:fs';
import { afterAll, beforeEach, describe, expect, test, vi } from 'vitest';
import { IfcModel, IfcScanner } from '../../src/app/35-ifc-read';
import { IFC_VERTEX_BYTES, IfcBatch, IfcElem, mainBox, readIfcGeometry } from '../../src/app/40-ifc-geom';
// @ts-ignore 試験用の見本を作る道具 (.mjs)
import { IFC_GEOM_TEXT } from '../fixtures/ifc-geom-make.mjs';

const model = () => { const s = new IfcScanner(); s.feed(IFC_GEOM_TEXT); return new IfcModel(s); };
const bytes = new TextEncoder().encode(IFC_GEOM_TEXT);

// 接続部は Web 用の組み立てで、Node を見つけると起動を断る。process を隠し、window があるふりをする
const hideProcess = () => { vi.stubGlobal('process', undefined); vi.stubGlobal('window', globalThis); };
beforeEach(hideProcess);
afterAll(() => vi.unstubAllGlobals());

const run = async (b = bytes, ids = model().products(), hasAlignment = false, alive = () => true) => {
  const batches: IfcBatch[] = [], elems: IfcElem[] = [];
  const res = await readIfcGeometry(b, ids, hasAlignment, { alive, batch: x => batches.push(x), element: e => elems.push(e), progress: () => {} });
  return { res, batches, elems };
};

describe('形を取り出す相手', () => {
  test('形状を持つ物だけ。開口と空間は除く', () => {
    expect(model().products()).toEqual([20, 30, 40]);
  });
});

describe('web-ifc', () => {
  test('物ごとの形・色・透明の分け方', async () => {
    const { res, batches, elems } = await run();
    expect(res).not.toBeNull();
    expect(elems.map(e => e.id)).toEqual([20, 30]);
    expect(res!.empty).toEqual([40]);        // 軸線だけの物は面にならない
    expect(res!.failed).toEqual([]);
    expect(res!.tris).toBeGreaterThan(12);
    const glass = batches.find(b => b.alpha), solid = batches.find(b => !b.alpha);
    expect(glass && solid).toBeTruthy();
    const color = (b: IfcBatch) => Array.from(new Uint8Array(b.data, 24, 4));
    expect(color(solid!)).toEqual([255, 0, 0, 255]);
    expect(color(glass!)[2]).toBe(255);
    expect(color(glass!)[3]).toBeLessThan(255);
    expect(new Float32Array(solid!.data, 28, 1)[0]).toBe(0);    // 物の通し番号
    expect(new Float32Array(glass!.data, 28, 1)[0]).toBe(1);
    expect(solid!.data.byteLength).toBe(solid!.nV * IFC_VERTEX_BYTES);
  });
  test('高さが z になり、大きな座標は原点の近くに寄る', async () => {
    const { elems } = await run();
    const wall = elems[0].box;
    expect(wall[5] - wall[2]).toBeCloseTo(3, 3);         // 押し出しの 3 m が高さ
    expect(wall[3] - wall[0]).toBeCloseTo(10, 3);
    expect(wall[4] - wall[1]).toBeCloseTo(0.5, 3);
    expect(Math.abs(wall[0])).toBeLessThan(1000);        // 120000 のまま Float32 に入れない
  });
  test('開口は切り抜かれる (開口のない同じ壁より面が増える)', async () => {
    const without = new TextEncoder().encode(IFC_GEOM_TEXT.replace(/#70=[^\n]*\n/, ''));
    const a = await run(), b = await run(without);
    expect(a.res!.tris).toBeGreaterThan(b.res!.tris);
  });
  test('読み止めると null', async () => {
    let n = 0;
    const { res } = await run(bytes, model().products(), false, () => n++ < 0);
    expect(res).toBeNull();
  });
  test('IFC でないものは例外か空', async () => {
    const r = await run(new TextEncoder().encode('これは IFC ではない'), [1]).catch(e => e);
    if (!(r instanceof Error)) expect(r.res!.elems).toBe(0);
  });
});

describe('最初に見せる範囲', () => {
  const e = (x: number, tris: number): IfcElem => ({ id: x, ord: 0, tris, box: [x, 0, 0, x + 1, 1, 1] });
  test('遠くの小さな印を外す', () => {
    const b = mainBox([e(0, 500), e(2, 500), e(4, 500), e(5000, 12)]);
    expect(b && b[3]).toBe(5);
  });
  test('印が無ければ全体', () => {
    expect(mainBox([e(0, 100), e(2, 100), e(4, 100), e(6, 100)])).toBeNull();
    expect(mainBox([e(0, 100), e(5000, 100)])).toBeNull();
  });
});

describe('同梱の部品', () => {
  test('全スキーマを含まない大きさに収まる', () => {
    const size = (n: string) => readFileSync('src/vendor/webifc/' + n, 'utf8').length;
    expect(size('web-ifc.wasm.gz.b64.txt')).toBeLessThan(900 * 1024);
    expect(size('web-ifc.glue.gz.b64.txt')).toBeLessThan(100 * 1024);
  });
});
