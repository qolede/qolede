// 【追加 0.585】DGN V7 の読み取り。見本は tests/fixtures/dgn-make.mjs が作る。
// 環境変数 QD_DGN_DIR に別の見本のフォルダを渡すと、読めて図形が出るかだけを確かめる (repo に入れない見本のため)。
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, test } from 'vitest';
import { dgnReadVax, dgnReadI32, tightenDgnArcs } from '../../src/cad-engine/dgn/v7';
import { DgnReader } from '../../src/cad-engine/dgn/v8';
import { CadArc, CadLine, EntityProperties, ParseWarn, Point2D } from '../../src/cad-engine/common/model';

const DIR = path.resolve(__dirname, '../fixtures/dgn');
const ab = (full: string) => { const u = fs.readFileSync(full); return u.buffer.slice(u.byteOffset, u.byteOffset + u.byteLength) as ArrayBuffer; };
const read = (name: string) => DgnReader.parse(ab(path.join(DIR, name)), name);
const kinds = (doc: any) => {
  const k: Record<string, number> = {};
  for (const e of doc.entities()) k[e.constructor.name] = (k[e.constructor.name] || 0) + 1;
  return k;
};
const only = (doc: any, kind: string) => doc.entities().filter((e: any) => e.constructor.name === kind);

describe('数の読み方', () => {
  test('中端の整数と VAX の実数', () => {
    expect(dgnReadI32(new Uint8Array([0xff, 0xff, 0xff, 0xff]), 0)).toBe(-1);
    expect(dgnReadI32(new Uint8Array([0x12, 0x34, 0x56, 0x78]), 0)).toBe(0x34127856);
    const v = (a: number[]) => dgnReadVax(new Uint8Array([...a, 0, 0, 0, 0, 0, 0]), 0);
    expect(v([0x80, 0x40])).toBe(1);
    expect(v([0x80, 0xc0])).toBe(-1);
    expect(v([0x00, 0x40])).toBe(0.5);
    expect(v([0x00, 0x41])).toBe(2);
    expect(v([0, 0])).toBe(0);
  });
});

describe('V7 2D', () => {
  test('図形の種類と数、消された要素は描かない', async () => {
    ParseWarn.reset();
    const doc = await read('v7-2d.dgn');
    expect(kinds(doc)).toEqual({ CadLine: 4, CadPoint: 1, CadPolyline: 4, CadHatch: 1, CadCircle: 1, CadEllipse: 1, CadArc: 2, CadText: 1 });
    expect(ParseWarn.count).toBe(0);
    expect(Object.keys(doc.layers()).sort()).toEqual(['Lv02', 'Lv03', 'Lv04', 'Lv05', 'Lv06', 'Lv07', 'Lv08']);
  });
  test('座標はマスター単位、色表・線種・太さ', async () => {
    const doc = await read('v7-2d.dgn');
    const l: any = only(doc, 'CadLine')[0];
    expect(l.end().x).toBe(100);
    const p = l.properties();
    expect([p.color.r, p.color.g, p.color.b]).toEqual([10, 20, 30]);
    expect(p.lineTypeName).toBe('DGN_2');
    expect(p.lineWeightMm).toBeCloseTo(0.45);   // 段階 3
    expect(1 + (p.lineWeightMm - doc.header().variable('$LWPXBASEMM')) * doc.header().variable('$LWPXPERMM')).toBeCloseTo(1.75);   // 画面では 1.75 画素
    expect(doc.header().variable('$DGNMASTERUNIT')).toBe('m');
    expect(doc.header().variable('$MMPERUNIT')).toBeGreaterThan(0);
  });
  test('塗り: 形の塗りの色、塗りの後に輪郭', async () => {
    const doc = await read('v7-2d.dgn');
    const h: any = only(doc, 'CadHatch')[0];
    expect(h.hatchType()).toBe(0);
    expect(h.properties().color.g).toBe(20);
    const i = doc.entities().indexOf(h);
    expect(doc.entities()[i + 1].constructor.name).toBe('CadPolyline');
  });
  test('円・楕円・円弧の幾何', async () => {
    const doc = await read('v7-2d.dgn');
    const c: any = only(doc, 'CadCircle')[0];
    expect([c.center().x, c.center().y, c.radius()]).toEqual([20, 30, 5]);
    const e: any = only(doc, 'CadEllipse')[0];
    expect(e.majorAxisEndpoint().x).toBeCloseTo(0);
    expect(e.majorAxisEndpoint().y).toBeCloseTo(8);
    expect(e.minorRatio()).toBeCloseTo(0.5);
    const [a, b]: any[] = only(doc, 'CadArc');
    expect([a.startAngle(), a.endAngle()]).toEqual([0, 90]);
    expect([b.startAngle(), b.endAngle()]).toEqual([0, 90]);   // 逆回りは端を入れ替える
  });
  test('文字は cp932、高さと回転', async () => {
    const doc = await read('v7-2d.dgn');
    const t: any = only(doc, 'CadText')[0];
    expect(t.text()).toBe('図面');
    expect(t.height()).toBeCloseTo(2.5, 2);
    expect(t.rotation()).toBeCloseTo(30);
    expect(t.widthFactor()).toBe(1);
  });
  test('曲線は控えの点を通らない・B スプラインは端の極を通る', async () => {
    const doc = await read('v7-2d.dgn');
    const ps: any[] = only(doc, 'CadPolyline');
    const curve = ps.find(p => p.properties().layerName === 'Lv07');
    expect(curve.vertices()[0].point.x).toBe(42);
    expect(curve.vertices()[curve.vertices().length - 1].point.x).toBeCloseTo(50);
    const bs = ps.find(p => p.properties().layerName === 'Lv08');
    const v = bs.vertices();
    expect(v[0].point.x).toBeCloseTo(60);
    expect(v[v.length - 1].point.x).toBeCloseTo(80);
    expect(v[Math.floor(v.length / 2)].point.y).toBeCloseTo(70);   // 2 次の中央は (60 + 2*80 + 60) / 4
  });
});

describe('色表が無いファイル', () => {
  test('V7 の既定の 256 色', async () => {
    const doc = await read('v7-3d.dgn');
    const c = (doc.entities()[0] as any).properties().color;
    expect([c.r, c.g, c.b]).toEqual([255, 255, 255]);
  });
});

describe('V7 3D は XY へ投影', () => {
  test('線・線列・円・文字', async () => {
    const doc = await read('v7-3d.dgn');
    expect(kinds(doc)).toEqual({ CadLine: 1, CadPolyline: 1, CadCircle: 1, CadEllipse: 1, CadText: 1 });
    expect(doc.header().variable('$DGNVERSION')).toContain('3D');
    const l: any = only(doc, 'CadLine')[0];
    expect([l.end().x, l.end().y]).toEqual([100, 0]);
    const c: any = only(doc, 'CadCircle')[0];
    expect([c.center().x, c.center().y]).toEqual([20, 30]);
    const t: any = only(doc, 'CadText')[0];
    expect(t.text()).toBe('図面');
    expect(t.position().y).toBe(40);
  });
  test('立てた円は線分に潰れる', async () => {
    const doc = await read('v7-3d.dgn');
    const e: any = only(doc, 'CadEllipse')[0];
    expect(Math.hypot(e.majorAxisEndpoint().x, e.majorAxisEndpoint().y)).toBeCloseTo(5, 3);
    expect(e.minorRatio()).toBeLessThan(1e-3);
  });
});

describe('円弧の範囲', () => {
  test('図面からはみ出す円弧だけ折線にする', () => {
    const pr = EntityProperties.defaults();
    const small = new CadArc(new Point2D(0, 0), 1, 0, 90, pr), far = new CadArc(new Point2D(0, 1000), 1000, 269, 271, pr), l = new CadLine(new Point2D(-1, 0), new Point2D(5, 5), pr);
    const out = tightenDgnArcs([small, far, l]);
    expect(out[0]).toBe(small);
    // 【変更 0.1362】CadArc.bounds が円弧の通る範囲だけになったので、半径の大きな短い円弧もはみ出さず、円弧のまま
    expect(out[1]).toBe(far);
    expect(out[2]).toBe(l);
  });
});

describe('守り', () => {
  test('DGN でないものは案内を出す', async () => {
    await expect(DgnReader.parse(new Uint8Array([1, 2, 3, 4]).buffer)).rejects.toThrow('DGN');
  });
  test('途中で切れたファイルでも読めた分を返す', async () => {
    const whole = new Uint8Array(ab(path.join(DIR, 'v7-2d.dgn')));
    const doc = await DgnReader.parse(whole.slice(0, whole.length - 50).buffer);
    expect(doc.entities().length).toBeGreaterThan(5);
  });
});

const ext = process.env.QD_DGN_DIR;
describe.skipIf(!ext)('外の見本', () => {
  for (const f of ext ? fs.readdirSync(ext).filter(n => /\.dgn$/i.test(n)) : []) {
    test(f, async () => {
      ParseWarn.reset();
      const doc = await DgnReader.parse(ab(path.join(ext as string, f)), f);
      console.log(f, JSON.stringify(kinds(doc)), JSON.stringify(doc.header().variables), Object.keys(doc.layers()).join(','), ParseWarn.count, ParseWarn.samples, JSON.stringify(doc.bounds()));
    });
  }
});
