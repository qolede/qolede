// DGN の 3D の円弧・楕円の向き (四元数は共役で読む)。要素の範囲 (回した図形を XY に投影した広がり) と合うことを確かめる
import { describe, expect, test } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { DgnReader } from '../../src/cad-engine/dgn/v8';
import { DgnV7Reader } from '../../src/cad-engine/dgn/v7';
import { CadPolyline, CadText, type CadEntity } from '../../src/cad-engine/common/model';
// @ts-ignore 試験用の見本を作る道具 (.mjs)
import { buildDgnV8, gfx } from '../fixtures/dgn-v8-make.mjs';

type V3 = [number, number, number];
/** 軸 n のまわりに th 回す (ロドリゲスの式)。図形はこの向きに置かれている */
function rotate(v: V3, n: V3, th: number): V3 {
  const c = Math.cos(th), s = Math.sin(th), d = (1 - c) * (n[0] * v[0] + n[1] * v[1] + n[2] * v[2]);
  const x: V3 = [n[1] * v[2] - n[2] * v[1], n[2] * v[0] - n[0] * v[2], n[0] * v[1] - n[1] * v[0]];
  return [0, 1, 2].map(i => v[i]! * c + x[i]! * s + n[i]! * d) as V3;
}
/** ファイルに書いてある四元数 (置かれた向きの共役) */
const stored = (n: V3, th: number) => [Math.cos(th / 2), ...n.map(x => -x * Math.sin(th / 2))];
const A = 10, B = 5, SWEEP = Math.PI / 2;
const range = (pts: number[][]) => [0, 1].flatMap(i => [Math.min(...pts.map(p => p[i]!)), Math.max(...pts.map(p => p[i]!))]);
const steps = [...Array(721).keys()].map(k => k / 720);
const expected = (n: V3, th: number, sweep: number) => range(steps.map(u => rotate([A * Math.cos(u * sweep), B * Math.sin(u * sweep), 0], n, th)));
/** 読んだ弧 (折れ線になる) の範囲 */
function got(e: CadEntity[]) {
  const line = e.find((x): x is CadPolyline => x instanceof CadPolyline)!;
  return range(line.verticesArr.map(v => [v.point.x, v.point.y]));
}
const CASES: [string, V3, number][] = [['図面の面の中で 30 度回した', [0, 0, 1], Math.PI / 6], ['傾けた', [1 / 3, 2 / 3, 2 / 3], 100 * Math.PI / 180]];

const i32 = (v: number) => [(v >>> 16) & 255, v >>> 24, v & 255, (v >>> 8) & 255];
function vax(v: number) {
  if (v === 0) return [0, 0, 0, 0, 0, 0, 0, 0];
  const dv = new DataView(new ArrayBuffer(8)); dv.setFloat64(0, v);
  const hi = dv.getUint32(0), lo = dv.getUint32(4), e = ((hi >>> 20) & 0x7ff) - 1023 + 129;
  const vh = ((((hi << 3) | (lo >>> 29)) & 0x7fffff) | (e << 23) | (hi & 0x80000000)) >>> 0, vl = (lo << 3) >>> 0;
  return [(vh >>> 16) & 255, vh >>> 24, vh & 255, (vh >>> 8) & 255, (vl >>> 16) & 255, vl >>> 24, vl & 255, (vl >>> 8) & 255];
}
function v7(n: V3, th: number, sweep: number) {
  const fx = new Uint8Array(fs.readFileSync(path.resolve(__dirname, '../fixtures/dgn/v7-3d.dgn')));
  const head = fx.subarray(0, 4 + 2 * (fx[2]! | (fx[3]! << 8)));
  const q = stored(n, th).flatMap(x => i32(Math.round(x * 0x7fffffff)));
  // 型 16: 開始角・掃引角・長軸・短軸・四元数・中心 (UOR。1 マスター = 1000 UOR)
  const body = [...i32(0), ...i32(Math.round(sweep * 180 / Math.PI * 360000)), ...vax(A * 1000), ...vax(B * 1000), ...q, ...vax(0), ...vax(0), ...vax(0)];
  const words = 36 + body.length;
  const el = [1, 16, (words / 2 - 2) & 255, 0, ...new Array(24).fill(0), 0, 0, (words - 32) / 2, 0, 0, 0, 0, 0, ...body];
  const u = new Uint8Array([...head, ...el, 0xff, 0xff]);
  return (DgnV7Reader.parse(u.buffer as ArrayBuffer) as unknown as { _entities: CadEntity[] })._entities;
}
async function v8(n: V3, th: number, sweep: number) {
  const g = gfx(16, 0xc0, (b: Buffer) => {
    // この見本の器は 10 UOR = 1、原点は (1, 1)。長さは 10 倍、中心は (10, 10)
    [0, sweep, A * 10, B * 10, ...stored(n, th), 10, 10, 0].forEach((v, i) => b.writeDoubleLE(v, 0x68 + i * 8));
  }, { props: 0x800 });
  const u = new Uint8Array(buildDgnV8([], [g]));
  return (await DgnReader.parse(u.buffer as ArrayBuffer)).entities() as CadEntity[];
}

describe('3D の文字の向き', () => {
  // 図面の面の中で 90 度回した文字は、下から上へ読む向きになる (高さと長さの欄は角度ではない)
  const n: V3 = [0, 0, 1], angle = (e: CadEntity[]) => e.find((x): x is CadText => x instanceof CadText)!.rot;
  test('V7', () => {
    const fx = new Uint8Array(fs.readFileSync(path.resolve(__dirname, '../fixtures/dgn/v7-3d.dgn')));
    const head = fx.subarray(0, 4 + 2 * (fx[2]! | (fx[3]! << 8)));
    const q = stored(n, Math.PI / 2).flatMap(x => i32(Math.round(x * 0x7fffffff)));
    const body = [0, 0, ...i32(1000), ...i32(1000), ...q, ...i32(0), ...i32(0), ...i32(0), 2, 0, 0x41, 0x42];
    const words = 36 + body.length;
    const el = [1, 17, (words / 2 - 2) & 255, 0, ...new Array(24).fill(0), 0, 0, (words - 32) / 2, 0, 0, 0, 0, 0, ...body];
    const u = new Uint8Array([...head, ...el, 0xff, 0xff]);
    expect(angle((DgnV7Reader.parse(u.buffer as ArrayBuffer) as unknown as { _entities: CadEntity[] })._entities)).toBeCloseTo(90, 3);
  });
  test('V8', async () => {
    const g = gfx(17, 0xcc, (b: Buffer) => {
      b.writeUInt16LE(2, 0x6e);
      [1000, 1000, 5000, 6, ...stored(n, Math.PI / 2), 10, 10, 0].forEach((v, i) => b.writeDoubleLE(v, 0x70 + i * 8));
      b.write('AB', 0xca, 'latin1');
    }, { props: 0x800 });
    const doc = await DgnReader.parse(new Uint8Array(buildDgnV8([], [g])).buffer as ArrayBuffer);
    expect(angle(doc.entities() as CadEntity[])).toBeCloseTo(90, 3);
  });
});

describe('3D の円弧の向き', () => {
  for (const [name, n, th] of CASES) for (const [ver, read] of [['V7', v7], ['V8', v8]] as const) test(`${ver}: ${name}円弧が要素の範囲に合う`, async () => {
    const want = expected(n, th, SWEEP);
    got(await read(n, th, SWEEP)).forEach((v, i) => expect(v).toBeCloseTo(want[i]!, 1));
  });
});
