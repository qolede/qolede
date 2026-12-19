// 【追加 DWG を Rust へ 段 2 (0.9871)】図形ごとの本体の読みを計算の部品 (rust/kernels の dwg_ent.rs) に移した答え合わせ。
// 凍結した TypeScript (tests/unit/ref/dwg-ts/、0.9840 と同じ中身) の _entLine などと、乱数のバイト列の上の乱数の位置・終わりで、
// 作った図形・読み手の位置・止まったときの文が同じかを版ごとに比べる (R13・R14・R2000・R2004・R2007・R2010・R2013・R2018)。
// 段ごとに、移した種類を下の KINDS に足す。実物での比べは dwg-ref-compare.test.ts (環境変数 QD_DWG_SAMPLES)。
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, test } from 'vitest';
import { Dwg2000Parser } from '../../src/cad-engine/dwg-2000';
import { Dwg2004Parser } from '../../src/cad-engine/dwg-2004';
import { Dwg2007Parser } from '../../src/cad-engine/dwg-2007';
import { Dwg2010Parser } from '../../src/cad-engine/dwg-2010';
import { DwgBitReader } from '../../src/cad-engine/dwg-bits';

const REF = path.resolve(__dirname, 'ref/dwg-ts/dwg-base.ts');
const has = fs.existsSync(REF);
const pick = (m: any, v: number) => v <= 15 ? m.Dwg2000Parser : v === 18 ? m.Dwg2004Parser : v === 21 ? m.Dwg2007Parser : m.Dwg2010Parser;
const N = Number(process.env.QD_DWG_BODY_N || 4000);   // 1 つの版・種類・種あたりの位置の数

/** 移した種類: [型の番号, 読み手の名前] */
const KINDS: [number, string][] = [
  [19, '_entLine'],   // 【追加 0.9871】
  [27, '_entPoint'],   // 【追加 0.9871】
  [18, '_entCircle'],   // 【追加 0.9872】
  [17, '_entArc'],   // 【追加 0.9872】
  [31, '_entSolid'],   // 【追加 0.9873】
  [32, '_entSolid'],   // 【追加 0.9873】TRACE
  [35, '_entEllipse'],   // 【追加 0.9873】
  [77, '_entLwPolyline'],   // 【追加 0.9921】
  [15, '_entPolyline'],   // 【追加 0.9922】
  [16, '_entPolyline'],   // 【追加 0.9922】
  [10, '_readVertex'],   // 【追加 0.9922】頂点は _readVertex を通す (オブジェクトを開く所は差し替える)
  [11, '_readVertex'],
  [12, '_readVertex'],
  [13, '_readVertex'],
  [14, '_readVertex'],
  [28, '_entFace3d'],   // 【追加 0.9923】
  [29, '_entPolyFaceMesh'],   // 【追加 0.9923】
  [30, '_entPolygonMesh'],   // 【追加 0.9923】
  [1, '_entText'],   // 【追加 0.9924】TEXT・ATTRIB・ATTDEF (R2007 からは文字の流れも乱数の位置に置く)
  [2, '_entText'],
  [3, '_entText'],
  [7, '_entInsert'],   // 【追加 0.9925】
  [8, '_entInsert'],
  [1005, '_entInsert'],
  [34, '_entViewport'],   // 【追加 0.9981】
];

function rng(seed: number) { let s = seed >>> 0 || 1; return () => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s; }; }
// 数は -0・NaN も区別して文字にする
const show = (x: unknown) => JSON.stringify(x, (_k, v) => typeof v === 'number' ? (Object.is(v, -0) ? '-0' : String(v)) : typeof v === 'bigint' ? 'h' + v.toString(16) : v);

function make(P: any, ver: number, data: Uint8Array) {
  const p = Object.create(P.prototype);
  Object.assign(p, { ver, objectsData: data, data, objectMap: new Map(), textDecoder: null, _prev: 0n, _next: 0n });
  if (typeof p._kern === 'function') p._kern();
  return p;
}
function run(p: any, R: any, ver: number, method: string, type: number, data: Uint8Array, at: [number, number][]) {
  const out: string[] = [];
  for (const [pos, end] of at) {
    const r = new R(data, 0, end);
    r.positionSet(pos);
    r.preR2000 = ver <= 14;
    // 【追加 0.9924】文字の流れ (R2007 から)。位置は本体の位置から決める (乱数を進めないので、前の版の試験の並びは変わらない)
    const sp = (pos * 7 + 13) % (data.length * 8), sr = new R(data, 0, (pos & 3) === 0 ? sp + 40 : data.length * 8);
    sr.positionSet(sp);
    let ent: unknown;
    p._pend = null;
    try {
      if (method === '_readVertex') {   // 【追加 0.9922】開く所・共通のハンドル・位置の確かめを差し替えて、本体の読みだけを通す
        Object.assign(p, { objectMap: new Map([[1n, 0]]), _claimOffset: () => true, _openEntity: () => ({ r, type, sr }), _commonHandles: () => ({}) });
        ent = p._readVertex(1n);
      } else ent = p[method]({ r, type, sr, mode: pos & 1, owner: 0n });
    } catch (e) { ent = 'E:' + (e as Error).name + ':' + (e as Error).message; }
    out.push(show([ent, p._pend, r.position(), sr.position()]));   // 【変更 0.9921】後で組み立てる控え (_pend) と、止まったときの種類 (FormatError・RangeError) も比べる
  }
  return out;
}

describe.skipIf(!has)('DWG の図形ごとの本体を Rust に (0.9871〜)', () => {
  for (const ver of [12, 14, 15, 18, 21, 24, 27, 32]) {
    test('版 ' + ver, async () => {
      const M = { ...(await import('./ref/dwg-ts/dwg-2000')), ...(await import('./ref/dwg-ts/dwg-2004')), ...(await import('./ref/dwg-ts/dwg-2007')), ...(await import('./ref/dwg-ts/dwg-2010')) };
      const { DwgBitReader: RefReader } = await import('./ref/dwg-ts/dwg-bits');
      const Ref = pick(M, ver), Now = pick({ Dwg2000Parser, Dwg2004Parser, Dwg2007Parser, Dwg2010Parser }, ver);
      let same = 0;
      for (const [type, method] of KINDS) {
        for (let seed = 1; seed <= 4; seed++) {
          const r = rng(ver * 7919 + type * 31 + seed);
          const n = 256 << seed;
          const data = new Uint8Array(n);
          // 種 1: 乱数、2: 0 が多い、3: 0xFF が多い (NaN・無限大)、4: 短い区画で終わりを越える
          for (let i = 0; i < n; i++) data[i] = seed === 2 && (r() & 1) ? 0 : seed === 3 && (r() & 1) ? 0xFF : r() & 0xFF;
          const at: [number, number][] = [];
          for (let k = 0; k < N; k++) {
            const pos = r() % (n * 8);
            const end = seed === 4 ? pos + (r() % 300) : (r() & 7) === 0 ? pos + (r() % 200) : n * 8;
            at.push([pos, end]);
          }
          at.push([n * 8, n * 8], [n * 8 - 1, n * 8], [0, 0]);
          const a = run(make(Ref, ver, data), RefReader, ver, method, type, data, at);
          const b = run(make(Now, ver, data), DwgBitReader, ver, method, type, data, at);
          for (let i = 0; i < a.length; i++) { expect(b[i], method + ' 種 ' + seed + ' 位置 ' + at[i]).toBe(a[i]); same++; }
        }
      }
      expect(same).toBeGreaterThan(KINDS.length * 4 * N);
    });
  }
});
