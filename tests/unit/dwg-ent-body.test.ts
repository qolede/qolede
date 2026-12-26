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
import { DwgPos } from '../../src/cad-engine/dwg-kernel';   // 【変更 0.11001】DwgBitReader は本体から外した
import { DwgKernel } from '../../src/cad-engine/dwg-kernel';
import { DwgHelpers } from '../../src/cad-engine/dwg-helpers';
import { CadInsert, CadWipeout } from '../../src/cad-engine/model';

const REF = path.resolve(__dirname, 'ref/dwg-ts/dwg-base.ts');
const has = fs.existsSync(REF);
const pick = (m: any, v: number) => v <= 15 ? m.Dwg2000Parser : v === 18 ? m.Dwg2004Parser : v === 21 ? m.Dwg2007Parser : m.Dwg2010Parser;
const N = Number(process.env.QD_DWG_BODY_N || 4000);   // 1 つの版・種類・種あたりの位置の数
const ONLY = process.env.QD_DWG_BODY_KINDS ? new Set(process.env.QD_DWG_BODY_KINDS.split(',').map(Number)) : null;   // 【追加 0.11541】比べる種類を絞る (変異を回すとき)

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
  [44, '_entMtext'],   // 【追加 0.10601】
  [40, '_entXline'],   // 【追加 0.10641】RAY
  [41, '_entXline'],   // 【追加 0.10641】XLINE
  [46, '_entTolerance'],   // 【追加 0.10641】
  [36, '_entSpline'],   // 【追加 0.10642】
  [1012, '_entSpline'],   // 【追加 0.10642】HELIX
  [20, '_entDimension'], [21, '_entDimension'], [22, '_entDimension'], [23, '_entDimension'],   // 【追加 0.10661】
  [24, '_entDimension'], [25, '_entDimension'], [26, '_entDimension'], [1003, '_entDimension'], [1013, '_entDimension'],
  [45, '_entLeader'], [47, '_entMline'],   // 【追加 0.10662】
  [1004, '_entMultiLeader'],   // 【追加 0.10721】
  [78, '_entHatch'],   // 【追加 0.10722】
  [1006, '_entMPolygon'],   // 【追加 0.10723】
  [1001, '_entImageFrame'], [1002, '_entImageFrame'], [1007, '_entUnderlay'], [1008, '_entUnderlay'], [1009, '_entUnderlay'],   // 【追加 0.10761】
  [1011, '_entMesh'], [33, '_entShape'],   // 【追加 0.10762】
  [74, '_entOleFrame'], [43, '_entOleFrameR13'],   // 【追加 0.10763】
  [1014, '_entArcText'],   // 【追加 0.10801】
  [1015, '_entPositionMarker'],   // 【追加 0.10802】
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
        if (ONLY && !ONLY.has(type)) continue;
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
          const b = run(make(Now, ver, data), DwgPos, ver, method, type, data, at);
          for (let i = 0; i < a.length; i++) { expect(b[i], method + ' 種 ' + seed + ' 位置 ' + at[i]).toBe(a[i]); same++; }
        }
      }
      expect(same).toBeGreaterThan((ONLY ? KINDS.filter(k => ONLY.has(k[0])).length : KINDS.length) * 4 * N);
    });
  }
});

// 【追加 0.10601】MTEXT の後ろの欄 (行送り・背景の色・R2018 の段組みと段ごとの高さ) は乱数ではまず通らないので、並びどおりに書いた
// バイト列を、終わりを 1 ビットずつ縮めながら (どこで止まっても) 凍結した TypeScript と比べる
class W {
  bits: number[] = [];
  b(v: number | boolean) { this.bits.push(v ? 1 : 0); return this; }
  n(v: number, c: number) { for (let i = c - 1; i >= 0; i--) this.bits.push((v >> i) & 1); return this; }
  rc(v: number) { return this.n(v & 255, 8); }
  bs(v: number) { this.n(0, 2); this.rc(v & 255); return this.rc((v >> 8) & 255); }
  bl(v: number) { this.n(0, 2); for (let i = 0; i < 4; i++) this.rc((v >>> (8 * i)) & 255); return this; }
  rd(v: number) { const u = new Uint8Array(new Float64Array([v]).buffer); for (const x of u) this.rc(x); return this; }
  bd(v: number) { this.n(0, 2); return this.rd(v); }
  p3(x: number, y: number, z: number) { return this.bd(x).bd(y).bd(z); }
  text(s: string, v: number) { if (v >= 21) return this; this.bs(s.length); for (const c of s) this.rc(c.charCodeAt(0)); return this; }
}
function mtextBits(v: number, cmFlags: number) {
  const w = new W();
  w.p3(1, 2, 0).p3(0, 0, 1).p3(1, 0, 0).bd(50);
  if (v >= 21) w.bd(12);
  w.bd(2.5).bs(1).bs(1).bd(0).bd(0).text('ab', v);
  w.bs(1).bd(2);   // 行送り
  w.b(0).bl(v >= 32 ? 17 : 1).bd(1.25).bs(5).bl(0xC2112233).rc(cmFlags).text('BOOK', v).text('NAME', v).bl(0);   // 背景と色
  if (cmFlags & 1) { /* 名前は上で書いた */ }
  if (v >= 32) {
    w.b(1).bs(1).b(0).bl(0).p3(1, 0, 0).p3(0, 0, 0).bd(30).bd(40).bd(0).bd(0).bs(2).bl(3).bd(10).bd(2).b(0).b(1).bd(5).bd(-1).bd(7);
  }
  const u = new Uint8Array(Math.ceil(w.bits.length / 8) + 64);
  w.bits.forEach((x, i) => { if (x) u[i >> 3] |= 0x80 >> (i & 7); });
  // 文字の流れ (R2007 から): 先頭の文字列と、色見本の名前 2 つ (UTF-16)
  const at = Math.ceil(w.bits.length / 8) + 8;
  const sw = new W();
  for (const s of ['ab', 'BOOK', 'NAME']) { sw.bs(s.length); for (const c of s) { sw.rc(c.charCodeAt(0)); sw.rc(0); } }
  sw.bits.forEach((x, i) => { if (x) u[at + (i >> 3)] |= 0x80 >> (i & 7); });
  return { u, n: w.bits.length, sAt: at * 8, sN: sw.bits.length };
}
describe.skipIf(!has)('MTEXT の後ろの欄 (0.10601)', () => {
  for (const ver of [15, 18, 21, 24, 32]) {
    test('版 ' + ver, async () => {
      const M = { ...(await import('./ref/dwg-ts/dwg-2000')), ...(await import('./ref/dwg-ts/dwg-2004')), ...(await import('./ref/dwg-ts/dwg-2007')), ...(await import('./ref/dwg-ts/dwg-2010')) };
      const { DwgBitReader: RefReader } = await import('./ref/dwg-ts/dwg-bits');
      const Ref = pick(M, ver), Now = pick({ Dwg2000Parser, Dwg2004Parser, Dwg2007Parser, Dwg2010Parser }, ver);
      let full = 0;
      for (const cm of [0, 3]) {
        const { u, n, sAt, sN } = mtextBits(ver, cm);
        const one = (P: any, Rd: any, end: number, send: number) => {
          const p = make(P, ver, u);
          const r = new Rd(u, 0, end), sr = new Rd(u, 0, send);
          sr.positionSet(sAt);
          p._pend = null;
          let ent: unknown;
          try { ent = p._entMtext({ r, type: 44, sr, info: {} }); } catch (e) { ent = 'E:' + (e as Error).message; }
          return show([ent, p._pend, r.position(), sr.position()]);
        };
        for (let end = 0; end <= n + 8; end++) {
          const send = end >= n ? sAt + sN : sAt + Math.min(sN, end);
          const a = one(Ref, RefReader, end, send), b = one(Now, DwgPos, end, send);
          expect(b, 'cm ' + cm + ' 終わり ' + end).toBe(a);
          if (end >= n && a.includes('"cols"')) full++;
        }
      }
      if (ver >= 32) expect(full).toBeGreaterThan(0);   // 段組みまで読めた場合を通した
    });
  }
});

// 【追加 0.10642】SPLINE の制御点・重み (場合 1) と通過点・接線 (場合 2) も、乱数ではまず件数が合わないので、並びどおりに書いて
// 終わりを 1 ビットずつ縮めながら比べる。R2013 からは旗と媒介変数の取り方で場合が決まる
function splineBits(v: number, sc: number, flags: number, kp: number) {
  const w = new W();
  w.bl(sc);
  if (v >= 27) w.bl(flags).bl(kp);
  w.bl(3);
  const two = v >= 27 ? (flags & 1 ? true : kp === 15 ? false : sc === 2) : sc === 2;
  if (two) {
    w.bd(1e-10).p3(1, 0.5, 0).p3(0, 1, 0.25).bl(4);
    for (const [x, y, z] of [[0, 0, 0], [3, 1, 0.5], [6, -1, 1], [9, 0, 0]]) w.p3(x, y, z);
  } else {
    w.b(1).b(0).b(1).bd(1e-10).bd(1e-10).bl(8).bl(4).b(1);
    for (const k of [0, 0, 0, 0, 1, 1, 1, 1]) w.bd(k);
    for (const [x, y, z, wt] of [[0, 0, 0, 1], [1, 2, 0, 0.7071], [3, 2, 0, 0.7071], [4, 0, 0, 1]]) w.p3(x, y, z).bd(wt);
  }
  const u = new Uint8Array(Math.ceil(w.bits.length / 8) + 16);
  w.bits.forEach((x, i) => { if (x) u[i >> 3] |= 0x80 >> (i & 7); });
  return { u, n: w.bits.length };
}
describe.skipIf(!has)('SPLINE の場合 1・2 (0.10642)', () => {
  for (const ver of [14, 15, 24, 27, 32]) {
    test('版 ' + ver, async () => {
      const M = { ...(await import('./ref/dwg-ts/dwg-2000')), ...(await import('./ref/dwg-ts/dwg-2004')), ...(await import('./ref/dwg-ts/dwg-2007')), ...(await import('./ref/dwg-ts/dwg-2010')) };
      const { DwgBitReader: RefReader } = await import('./ref/dwg-ts/dwg-bits');
      const Ref = pick(M, ver), Now = pick({ Dwg2000Parser, Dwg2004Parser, Dwg2007Parser, Dwg2010Parser }, ver);
      let full = 0;
      for (const [sc, fl, kp] of [[1, 0, 0], [2, 0, 0], [2, 5, 1], [1, 0, 15], [2, 4, 2]]) {
        const { u, n } = splineBits(ver, sc, fl, kp);
        const one = (P: any, Rd: any, end: number) => {
          const p = make(P, ver, u);
          const r = new Rd(u, 0, end);
          r.preR2000 = ver <= 14;
          let ent: unknown;
          try { ent = p._entSpline({ r, type: 36, info: {} }); } catch (e) { ent = 'E:' + (e as Error).name + ':' + (e as Error).message; }
          return show([ent, r.position()]);
        };
        for (let end = 0; end <= n + 8; end++) {
          const a = one(Ref, RefReader, end), b = one(Now, DwgPos, end);
          expect(b, '場合 ' + sc + ' 旗 ' + fl + ' 終わり ' + end).toBe(a);
          if (end >= n && !a.startsWith('"E:')) full++;
        }
      }
      expect(full).toBeGreaterThan(0);
    });
  }
});

// 【追加 0.10662】LEADER の後ろの欄と MLINE の頂点・線ごとの媒介変数も、並びどおりに書いて終わりを 1 ビットずつ縮めながら比べる
function bitsOf(w: W) {
  const u = new Uint8Array(Math.ceil(w.bits.length / 8) + 16);
  w.bits.forEach((x, i) => { if (x) u[i >> 3] |= 0x80 >> (i & 7); });
  return { u, n: w.bits.length };
}
// 【変更 0.11541】注記の種類・線の種類・最後の点・X の向き・引っかけ線の向きの印も変えられるように (引っかけ線の計算を dwg_ent.rs に移した)
function leaderBits(v: number, at: number, o: { ann?: number; path?: number; last?: number[]; xd?: number[]; same?: number } = {}) {
  const w = new W(), last = o.last || [8, 5.5], xd = o.xd || [1, 0.2];
  w.b(0).bs(o.ann ?? 0).bs(o.path ?? 0).bl(3).p3(0, 0, 0).p3(5, 5, 0).p3(last[0], last[1], 0);
  w.p3(0, 0, 0).p3(0, 0, 1).p3(xd[0], xd[1], 0).p3(0, 0, 0);
  if (v >= 14) w.p3(0, 0, 0);
  if (v <= 14) w.bd(0.5);
  if (v <= 21) w.bd(2).bd(4);
  w.b(o.same ?? 1).b(1).bs(at);
  if (v <= 14) w.bd(1.5);
  return bitsOf(w);
}
function mlineBits() {
  const w = new W();
  w.bd(1).rc(0).p3(0, 0, 0).p3(0, 0, 1).bs(3).rc(2).bs(3);
  for (let i = 0; i < 3; i++) {
    w.p3(i * 10, i, 0).p3(1, 0, 0).p3(0, 1, 0);
    for (let j = 0; j < 2; j++) { w.bs(2).bd(j * 0.5).bd(0); w.bs(1).bd(9); }
  }
  return bitsOf(w);
}
describe.skipIf(!has)('LEADER・MLINE の並び (0.10662)', () => {
  for (const ver of [14, 15, 21, 24]) {
    test('版 ' + ver, async () => {
      const M = { ...(await import('./ref/dwg-ts/dwg-2000')), ...(await import('./ref/dwg-ts/dwg-2004')), ...(await import('./ref/dwg-ts/dwg-2007')), ...(await import('./ref/dwg-ts/dwg-2010')) };
      const { DwgBitReader: RefReader } = await import('./ref/dwg-ts/dwg-bits');
      const Ref = pick(M, ver), Now = pick({ Dwg2000Parser, Dwg2004Parser, Dwg2007Parser, Dwg2010Parser }, ver);
      let full = 0;
      const cases: [string, number, { u: Uint8Array; n: number }, boolean?][] = [['_entLeader', 45, leaderBits(ver, 0)], ['_entLeader', 45, leaderBits(ver, 8)], ['_entMline', 47, mlineBits()]];
      // 【追加 0.11541】引っかけ線: スプライン・注記の種類 1・2・向きの印 0・X の向きが Y だけ・最後の区間が X と平行・鈍角・長さ 0
      for (const at of [0, 8]) {
        for (const o of [{ path: 1 }, { ann: 1 }, { ann: 2 }, { ann: 3 }, { same: 0 }, { xd: [0, 1] }, { xd: [0, -2], last: [5, 9] }, { last: [9, 5] }, { last: [1, 4] }, { last: [5, 5] }, { xd: [0, 0] }, { last: [5 + Math.cos(Math.PI / 12), 5 + Math.sin(Math.PI / 12)], xd: [1, 0] }]) {
          cases.push(['_entLeader', 45, leaderBits(ver, at, o), true]);   // 終わりは読み切る所の前後だけ (全部縮めると時間がかかる)
        }
      }
      for (const [method, type, { u, n }, tail] of cases) {
        const one = (P: any, Rd: any, end: number) => {
          const p = make(P, ver, u);
          const r = new Rd(u, 0, end);
          r.preR2000 = ver <= 14;
          p._pend = null;
          let ent: unknown;
          try { ent = p[method]({ r, type, info: {} }); } catch (e) { ent = 'E:' + (e as Error).name + ':' + (e as Error).message; }
          return show([ent, p._pend, r.position()]);
        };
        for (let end = tail ? n - 8 : 0; end <= n + 8; end++) {
          const a = one(Ref, RefReader, end), b = one(Now, DwgPos, end);
          expect(b, method + ' 終わり ' + end).toBe(a);
          if (end >= n && a.includes('"kind"')) full++;
        }
      }
      expect(full).toBeGreaterThan(0);
    });
  }
});

// 【追加 0.10721】MULTILEADER の根・線・内容 (文字かブロック)・色 (CMC) も、並びどおりに書いて終わりを 1 ビットずつ縮めながら比べる。
// R2007 からの文字は文字の流れに UTF-16 で書く
function mleaderBits(v: number, block: boolean) {
  const w = new W(), sw = new W();
  const T = (s: string) => { if (v >= 21) { sw.bs(s.length); for (const c of s) { sw.rc(c.charCodeAt(0)); sw.rc(0); } } else w.text(s, v); };
  const cmc = (fl: number) => { w.bs(7); if (v >= 18) { w.bl(0xC2102030).rc(fl); if (fl & 1) T('C1'); if (fl & 2) T('BK'); } };
  if (v >= 24) w.bs(2);
  w.bl(1).b(1).b(1).p3(10, 5, 0).p3(1, 0, 0).bl(0).bl(0).bd(2.5).bl(2);
  for (let j = 0; j < 2; j++) {
    w.bl(2).p3(0, j, 0).p3(10, 5, 0).bl(0).bl(j);
    if (v >= 24) { w.bs(1); cmc(1); w.bl(0).bd(1.5).bl(0); }
  }
  if (v >= 24) w.bs(0);
  w.bd(1).p3(0, 0, 0).bd(2.5).bd(3).bd(0.5).bs(1).bs(1).bs(2).bs(0);
  if (!block) {
    w.b(1); T('Hi');
    w.p3(0, 0, 1).p3(11, 6, 0).p3(1, 0, 0).bd(0).bd(20).bd(5).bd(1).bs(1); cmc(3); w.bs(1).bs(1); cmc(0);
    w.bd(1.5).bl(0).b(0).b(0).bs(0).b(0).bd(0).bd(0).b(0).bl(2).bd(1).bd(2).b(0).b(0);
  } else {
    w.b(0).b(1).p3(0, 0, 1).p3(11, 6, 0).p3(2, 2, 1).bd(0.5); cmc(0);
    for (let k = 0; k < 16; k++) w.bd(k === 0 || k === 5 || k === 10 || k === 15 ? 1 : 0);
  }
  w.p3(0, 0, 0).p3(1, 0, 0).p3(0, 1, 0).b(0);
  if (v >= 24) w.bs(0).bs(0);
  w.bl(0).bs(1); cmc(2); w.bl(0).b(1).b(1).bd(2).bd(3);
  const { u: u0, n } = bitsOf(w);
  const at = u0.length + 8, u = new Uint8Array(at + Math.ceil(sw.bits.length / 8) + 16);
  u.set(u0);
  sw.bits.forEach((x, i) => { if (x) u[at + (i >> 3)] |= 0x80 >> (i & 7); });
  return { u, n, sAt: at * 8, sN: sw.bits.length };
}
describe.skipIf(!has)('MULTILEADER の並び (0.10721)', () => {
  for (const ver of [15, 18, 21, 24, 32]) {
    test('版 ' + ver, async () => {
      const M = { ...(await import('./ref/dwg-ts/dwg-2000')), ...(await import('./ref/dwg-ts/dwg-2004')), ...(await import('./ref/dwg-ts/dwg-2007')), ...(await import('./ref/dwg-ts/dwg-2010')) };
      const { DwgBitReader: RefReader } = await import('./ref/dwg-ts/dwg-bits');
      const Ref = pick(M, ver), Now = pick({ Dwg2000Parser, Dwg2004Parser, Dwg2007Parser, Dwg2010Parser }, ver);
      let full = 0;
      for (const block of [false, true]) {
        const { u, n, sAt, sN } = mleaderBits(ver, block);
        const one = (P: any, Rd: any, end: number, send: number) => {
          const p = make(P, ver, u);
          const r = new Rd(u, 0, end), sr = new Rd(u, 0, send);
          sr.positionSet(sAt);
          p._pend = null;
          let ent: unknown;
          try { ent = p._entMultiLeader({ r, type: 1004, sr, info: {} }); } catch (e) { ent = 'E:' + (e as Error).name + ':' + (e as Error).message; }
          return show([ent, p._pend, r.position(), sr.position()]);
        };
        for (let end = 0; end <= n + 8; end++) {
          const send = end >= n ? sAt + sN : sAt + Math.min(sN, end);
          const a = one(Ref, RefReader, end, send), b = one(Now, DwgPos, end, send);
          expect(b, (block ? 'ブロック' : '文字') + ' 終わり ' + end).toBe(a);
          if (end >= n && a.includes('"mleader"')) full++;
        }
      }
      expect(full).toBeGreaterThan(1);
    });
  }
});

// 【追加 0.10722】HATCH のグラデーション・折れ線と辺 (線・円弧・楕円の弧・スプライン) の境界・文字の枠・模様の線の組も、
// 並びどおりに書いて終わりを 1 ビットずつ縮めながら比べる
function hatchBits(v: number, solid: boolean, hs: number, patW?: (w: W) => void) {   // patW: 模様の定義を書く (【追加 0.11222】)
  const w = new W(), sw = new W();
  const T = (s: string) => { if (v >= 21) { sw.bs(s.length); for (const c of s) { sw.rc(c.charCodeAt(0)); sw.rc(0); } } else w.text(s, v); };
  const cmc = (val: number, fl: number) => { w.bs(0); w.bl(val).rc(fl); if (fl & 1) T('CN'); };
  if (v >= 18) { w.bl(1).bl(0).bd(0.5).bd(0.1).bl(0).bd(0.3).bl(2); w.bd(0); cmc(0xC2FF8000, 1); w.bd(1); cmc(0xC3000005, 0); T('LINEAR'); }
  w.bd(1.5).p3(0, 0, 1); T(solid ? 'SOLID' : 'ANSI31');
  w.b(solid).b(0).bl(3);
  w.bl(2 | 1).b(1).b(1).bl(3).rd(0).rd(0).bd(0.5).rd(10).rd(0).bd(0).rd(10).rd(10).bd(0).bl(0);
  w.bl(8).bl(1).rc(1).rd(2).rd(2).rd(4).rd(4).bl(0);
  w.bl(0).bl(4);
  w.rc(1).rd(0).rd(0).rd(5).rd(0);
  w.rc(2).rd(5).rd(2).bd(2).bd(-Math.PI / 2).bd(Math.PI / 2).b(1);
  w.rc(3).rd(3).rd(4).rd(2).rd(0).bd(0.5).bd(0).bd(Math.PI).b(0);
  w.rc(4).bl(3).b(1).b(0).bl(8).bl(4);
  for (const k of [0, 0, 0, 0, 1, 1, 1, 1]) w.bd(k);
  for (const [x, y, wt] of [[0, 4], [1, 6], [3, 6], [3, 4]].map(([x, y], i) => [x, y, i === 1 || i === 2 ? 0.7 : 1])) w.rd(x).rd(y).bd(wt);
  if (v >= 24) w.bl(0).rd(1).rd(0).rd(0).rd(1);
  w.bl(0);
  w.bs(hs).bs(1);
  if (!solid && patW) patW(w);
  else if (!solid) { w.bd(0.25).bd(2).b(0).bs(2); w.bd(Math.PI / 4).bd(0).bd(0).bd(-1).bd(1).bs(2).bd(1).bd(-0.5); w.bd(-Math.PI / 4).bd(0).bd(0).bd(1).bd(1).bs(0); }
  const { u: u0, n } = bitsOf(w);
  const at = u0.length + 8, u = new Uint8Array(at + Math.ceil(sw.bits.length / 8) + 16);
  u.set(u0);
  sw.bits.forEach((x, i) => { if (x) u[at + (i >> 3)] |= 0x80 >> (i & 7); });
  return { u, n, sAt: at * 8, sN: sw.bits.length };
}
describe.skipIf(!has)('HATCH の並び (0.10722)', () => {
  for (const ver of [15, 18, 21, 24, 32]) {
    test('版 ' + ver, async () => {
      const M = { ...(await import('./ref/dwg-ts/dwg-2000')), ...(await import('./ref/dwg-ts/dwg-2004')), ...(await import('./ref/dwg-ts/dwg-2007')), ...(await import('./ref/dwg-ts/dwg-2010')) };
      const { DwgBitReader: RefReader } = await import('./ref/dwg-ts/dwg-bits');
      const Ref = pick(M, ver), Now = pick({ Dwg2000Parser, Dwg2004Parser, Dwg2007Parser, Dwg2010Parser }, ver);
      let full = 0;
      for (const [solid, hs] of [[false, 0], [true, 0], [false, 1]] as [boolean, number][]) {
        const { u, n, sAt, sN } = hatchBits(ver, solid, hs);
        const one = (P: any, Rd: any, end: number, send: number) => {
          const p = make(P, ver, u);
          const r = new Rd(u, 0, end), sr = new Rd(u, 0, send);
          sr.positionSet(sAt);
          let ent: unknown;
          try { ent = p._entHatch({ r, type: 78, sr, info: {} }); } catch (e) { ent = 'E:' + (e as Error).name + ':' + (e as Error).message; }
          return show([ent, r.position(), sr.position()]);
        };
        for (let end = 0; end <= n + 8; end++) {
          const send = end >= n ? sAt + sN : sAt + Math.min(sN, end);
          const a = one(Ref, RefReader, end, send), b = one(Now, DwgPos, end, send);
          expect(b, (solid ? '塗り' : '模様') + ' 方式 ' + hs + ' 終わり ' + end).toBe(a);
          if (end >= n && !a.startsWith('"E:')) full++;
        }
      }
      expect(full).toBeGreaterThan(2);
    }, 300000);   // 【変更 0.12471】1 つ 20〜30 秒かかり、全試験の中では 60 秒を超えて時間切れになることがあった
  }
});
// 【追加 0.11222】模様の線の間隔・角度 (度)・使えるかの見分けを dwg_ent.rs の hatch_pattern に移した答え合わせ。乱数の模様の定義
// (角度・尺度 0 と非数・ずれ・破線・無限・非数、線の組 0〜4) で、凍結した TypeScript と同じハッチングになるか。KERNELS_FUZZ で回数
describe.skipIf(!has)('HATCH の模様の間隔と角度 (0.11222)', () => {
  test('乱数の模様の定義', async () => {
    const M = { ...(await import('./ref/dwg-ts/dwg-2000')), ...(await import('./ref/dwg-ts/dwg-2004')) };
    const { DwgBitReader: RefReader } = await import('./ref/dwg-ts/dwg-bits');
    let seed = Number(process.env.KERNELS_SEED || 11844) >>> 0;
    const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed >>> 8; };
    const VAL = [0, -0, 1, -1, 0.5, 2, 1e-300, 1e300, Math.PI / 2, Math.PI, -Math.PI / 4, 1e16, NaN, Infinity, -Infinity, 3.175, 1 / 3];
    const val = () => (rnd() % 3 === 0 ? VAL[rnd() % VAL.length] : (rnd() / 2 ** 24 - 0.5) * 20);
    const N = Number(process.env.KERNELS_FUZZ || 400);
    let lines = 0, spaced = 0;
    for (let i = 0; i < N; i++) {
      const ver = rnd() % 2 ? 15 : 18;
      const nl = rnd() % 5, ds: number[][] = [];
      const patW = (w: W) => {
        w.bd(val()).bd(rnd() % 4 === 0 ? VAL[rnd() % 2 ? 0 : 12] : val()).b(rnd() % 2).bs(nl);
        for (let k = 0; k < nl; k++) {
          w.bd(val()).bd(val()).bd(val()).bd(val()).bd(val());
          const nd = rnd() % 4; w.bs(nd);
          for (let j = 0; j < nd; j++) w.bd(val());
          ds.push([nd]);
        }
      };
      const { u, n, sAt, sN } = hatchBits(ver, false, rnd() % 3, patW);
      const one = (P: any, Rd: any) => {
        const p = make(P, ver, u);
        const r = new Rd(u, 0, n), sr = new Rd(u, 0, sAt + sN);
        sr.positionSet(sAt);
        let ent: any;
        try { ent = p._entHatch({ r, type: 78, sr, info: {} }); } catch (e) { ent = 'E:' + (e as Error).name + ':' + (e as Error).message; }
        return { ent, s: show([ent, r.position(), sr.position()]) };
      };
      const Ref = ver === 15 ? M.Dwg2000Parser : M.Dwg2004Parser, Now = ver === 15 ? Dwg2000Parser : Dwg2004Parser;
      const a = one(Ref, RefReader), b = one(Now, DwgPos);
      expect(b.s, '#' + i).toBe(a.s);
      const h = a.ent && (a.ent.entity || a.ent);
      if (h && h.patLines) lines += h.patLines.length;
      if (h && h.patternSpacing && Number.isFinite(h.patternSpacing)) spaced++;
    }
    expect(lines).toBeGreaterThan(N / 2);
  });
});

// 【追加 0.11002】ハッチングの境界の辺を点の列にする所 (rust/kernels の cad_geom.rs) の答え合わせ。辺の値を乱数にし (NaN・無限大・-0・
// とても大きい値・ふくらみの小さい値・合わない結び目・負の重み・次数 0〜5)、凍結した TypeScript (辺を点にする所は dwg-hatch.ts) と点を比べる
function hatchEdgeBits(v: number, rnd: () => number) {
  const w = new W(), sw = new W();
  const T = (s: string) => { if (v >= 21) { sw.bs(s.length); for (const c of s) { sw.rc(c.charCodeAt(0)); sw.rc(0); } } else w.text(s, v); };
  const odd = [NaN, Infinity, -Infinity, -0, 0, 1e-11, -1e-11, 1e300, -1e300, 2 * Math.PI, -7 * Math.PI, 1e-300];
  const num = (scale: number) => rnd() % 6 === 0 ? odd[rnd() % odd.length] : ((rnd() % 20001) - 10000) / 10000 * scale;
  const ang = () => rnd() % 5 === 0 ? odd[rnd() % odd.length] : ((rnd() % 20001) - 10000) / 1000;
  if (v >= 18) { w.bl(0).bl(0).bd(0).bd(0).bl(0).bd(0).bl(0); T(''); }
  w.bd(0).p3(0, 0, 1); T('SOLID');
  const np = 1 + (rnd() % 3);
  w.b(1).b(0).bl(np);
  for (let i = 0; i < np; i++) {
    if (rnd() % 3 === 0) {
      const hb = rnd() % 2, n = rnd() % 6;
      w.bl(2 | (rnd() % 2 ? 8 : 0)).b(hb).b(rnd() % 2).bl(n);
      for (let j = 0; j < n; j++) { w.rd(num(10)).rd(num(10)); if (hb) w.bd(rnd() % 3 === 0 ? odd[rnd() % odd.length] : ((rnd() % 4001) - 2000) / 1000); }
    } else {
      const ne = rnd() % 5;
      w.bl(rnd() % 2 ? 1 : 0).bl(ne);
      for (let k = 0; k < ne; k++) {
        const ty = 1 + (rnd() % 4);
        w.rc(ty);
        if (ty === 1) w.rd(num(10)).rd(num(10)).rd(num(10)).rd(num(10));
        else if (ty === 2) w.rd(num(10)).rd(num(10)).bd(num(5)).bd(ang()).bd(ang()).b(rnd() % 2);
        else if (ty === 3) w.rd(num(10)).rd(num(10)).rd(num(5)).rd(num(5)).bd(num(1)).bd(ang()).bd(ang()).b(rnd() % 2);
        else {
          const deg = rnd() % 6, rat = rnd() % 2, nc = rnd() % 7, nk = rnd() % 3 === 0 ? rnd() % 12 : nc + deg + 1;
          w.bl(deg).b(rat).b(0).bl(nk).bl(nc);
          let t = 0;
          for (let q = 0; q < nk; q++) { if (rnd() % 7 === 0) w.bd(odd[rnd() % odd.length]); else { t += rnd() % 3 === 0 ? 0 : (rnd() % 100) / 50; w.bd(rnd() % 9 === 0 ? -t : t); } }
          for (let q = 0; q < nc; q++) { w.rd(num(10)).rd(num(10)); if (rat) w.bd(rnd() % 4 === 0 ? -(rnd() % 3) : (rnd() % 30) / 10); }
          if (v >= 24) { const nf = rnd() % 4; w.bl(nf); for (let q = 0; q < nf; q++) w.rd(num(10)).rd(num(10)); if (nf) w.rd(1).rd(0).rd(0).rd(1); }
        }
      }
    }
    w.bl(0);
  }
  w.bs(rnd() % 3).bs(1);
  const { u: u0, n } = bitsOf(w);
  const at = u0.length + 8, u = new Uint8Array(at + Math.ceil(sw.bits.length / 8) + 16);
  u.set(u0);
  sw.bits.forEach((x, i) => { if (x) u[at + (i >> 3)] |= 0x80 >> (i & 7); });
  return { u, n, sAt: at * 8, sN: sw.bits.length };
}
describe.skipIf(!has)('ハッチングの境界の辺を点に (0.11002)', () => {
  for (const ver of [15, 18, 24]) {
    test('版 ' + ver, async () => {
      const M = { ...(await import('./ref/dwg-ts/dwg-2000')), ...(await import('./ref/dwg-ts/dwg-2004')), ...(await import('./ref/dwg-ts/dwg-2007')), ...(await import('./ref/dwg-ts/dwg-2010')) };
      const { DwgBitReader: RefReader } = await import('./ref/dwg-ts/dwg-bits');
      const Ref = pick(M, ver), Now = pick({ Dwg2000Parser, Dwg2004Parser, Dwg2007Parser, Dwg2010Parser }, ver);
      const rnd = rng(11825 + ver);
      let pts = 0;
      for (let i = 0; i < 300; i++) {
        const { u, n, sAt, sN } = hatchEdgeBits(ver, rnd);
        const one = (P: any, Rd: any) => {
          const p = make(P, ver, u);
          const r = new Rd(u, 0, n + 64), sr = new Rd(u, 0, sAt + sN);
          sr.positionSet(sAt);
          let ent: any;
          try { ent = p._entHatch({ r, type: 78, sr, info: {} }); } catch (e) { ent = 'E:' + (e as Error).name + ':' + (e as Error).message; }
          return { s: show([ent, r.position(), sr.position()]), k: ent && ent.boundaries ? ent.boundaries().reduce((a: number, l: unknown[]) => a + l.length, 0) : 0 };
        };
        const a = one(Ref, RefReader), b = one(Now, DwgPos);
        expect(b.s, '回 ' + i).toBe(a.s);
        pts += a.k;
      }
      expect(pts).toBeGreaterThan(3000);
    });
  }
});

// 【追加 0.10723】MPOLYGON の境界・模様・塗りの色・ずらしも、並びどおりに書いて終わりを 1 ビットずつ縮めながら比べる
// (後ろの欄が途中で切れたときの扱い (模様の線を残す・塗りの色を持たない・ずらさない) も前と同じか)
function mpolygonBits(v: number, solid: boolean) {
  const w = new W(), sw = new W();
  const T = (s: string) => { if (v >= 21) { sw.bs(s.length); for (const c of s) { sw.rc(c.charCodeAt(0)); sw.rc(0); } } else w.text(s, v); };
  w.bs(1);
  if (v >= 18) { w.bl(1).bl(0).bd(0).bd(0).bl(0).bd(0).bl(1).bd(0); w.bs(0).bl(0xC2010203).rc(1); T('G'); T('GRAD'); }
  w.bd(0).p3(0, 0, -1); T(solid ? 'SOLID' : 'ANSI32');
  w.b(solid).bl(2);
  w.b(1).b(1).bl(3).rd(0).rd(0).bd(0.4).rd(6).rd(0).bd(0).rd(6).rd(6).bd(0);
  w.b(0).b(0).bl(2).rd(1).rd(1).rd(2).rd(2);
  w.bs(1);
  if (!solid) { w.bd(0).bd(1).b(0).bs(2); w.bd(Math.PI / 4).bd(0).bd(0).bd(-0.5).bd(0.5).bs(0); w.bd(0).bd(1).bd(1).bd(0).bd(2).bs(2).bd(1).bd(-1); }
  if (v >= 18) w.bs(0).bl(0xC3000003).rc(0); else w.bs(3);
  w.rd(5).rd(-2).bl(0);
  const { u: u0, n } = bitsOf(w);
  const at = u0.length + 8, u = new Uint8Array(at + Math.ceil(sw.bits.length / 8) + 16);
  u.set(u0);
  sw.bits.forEach((x, i) => { if (x) u[at + (i >> 3)] |= 0x80 >> (i & 7); });
  return { u, n, sAt: at * 8, sN: sw.bits.length };
}
describe.skipIf(!has)('MPOLYGON の並び (0.10723)', () => {
  for (const ver of [15, 18, 21, 24]) {
    test('版 ' + ver, async () => {
      const M = { ...(await import('./ref/dwg-ts/dwg-2000')), ...(await import('./ref/dwg-ts/dwg-2004')), ...(await import('./ref/dwg-ts/dwg-2007')), ...(await import('./ref/dwg-ts/dwg-2010')) };
      const { DwgBitReader: RefReader } = await import('./ref/dwg-ts/dwg-bits');
      const Ref = pick(M, ver), Now = pick({ Dwg2000Parser, Dwg2004Parser, Dwg2007Parser, Dwg2010Parser }, ver);
      let full = 0;
      for (const solid of [false, true]) {
        const { u, n, sAt, sN } = mpolygonBits(ver, solid);
        const one = (P: any, Rd: any, end: number, send: number) => {
          const p = make(P, ver, u);
          const r = new Rd(u, 0, end), sr = new Rd(u, 0, send);
          sr.positionSet(sAt);
          p._pend = null;
          let ent: unknown;
          try { ent = p._entMPolygon({ r, type: 1006, sr, info: {} }); } catch (e) { ent = 'E:' + (e as Error).name + ':' + (e as Error).message; }
          return show([ent, p._pend, r.position(), sr.position()]);
        };
        for (let end = 0; end <= n + 8; end++) {
          const send = end >= n ? sAt + sN : sAt + Math.min(sN, end);
          const a = one(Ref, RefReader, end, send), b = one(Now, DwgPos, end, send);
          expect(b, (solid ? '塗り' : '模様') + ' 終わり ' + end).toBe(a);
          if (end >= n && !a.startsWith('"E:')) full++;
        }
      }
      expect(full).toBeGreaterThan(1);
    });
  }
});

// 【追加 0.10761】IMAGE・WIPEOUT の切り抜き (四角と多角形) と下敷きの切り抜きも、並びどおりに書いて終わりを 1 ビットずつ縮めながら比べる
function imageBits(v: number, ct: number, dp: number) {
  const w = new W();
  w.bl(0).p3(10, 20, 0).p3(0.5, 0, 0).p3(0, 0.5, 0).rd(200).rd(100);
  w.bs(dp).b(1).rc(50).rc(50).rc(0);
  if (v >= 24) w.b(0);
  w.bs(ct);
  if (ct === 1) w.rd(-0.5).rd(-0.5).rd(99.5).rd(49.5);
  else { w.bl(4); for (const [x, y] of [[0, 0], [100, 0], [50, 80], [0, 0]]) w.rd(x).rd(y); }
  return bitsOf(w);
}
function underlayBits() {
  const w = new W();
  w.p3(0, 0, 1).p3(5, 6, 0).bd(0.3).bd(2).bd(3).bd(1).rc(0).rc(80).rc(0).bl(3).rd(0).rd(0).rd(1).rd(0).rd(1).rd(1);
  return bitsOf(w);
}
describe.skipIf(!has)('IMAGE・WIPEOUT・下敷きの並び (0.10761)', () => {
  for (const ver of [15, 21, 24]) {
    test('版 ' + ver, async () => {
      const M = { ...(await import('./ref/dwg-ts/dwg-2000')), ...(await import('./ref/dwg-ts/dwg-2004')), ...(await import('./ref/dwg-ts/dwg-2007')), ...(await import('./ref/dwg-ts/dwg-2010')) };
      const { DwgBitReader: RefReader } = await import('./ref/dwg-ts/dwg-bits');
      const Ref = pick(M, ver), Now = pick({ Dwg2000Parser, Dwg2004Parser, Dwg2007Parser, Dwg2010Parser }, ver);
      let full = 0;
      const cases: [string, number, { u: Uint8Array; n: number }][] = [
        ['_entImageFrame', 1001, imageBits(ver, 1, 7)], ['_entImageFrame', 1001, imageBits(ver, 2, 5)], ['_entImageFrame', 1001, imageBits(ver, 2, 2)],
        ['_entImageFrame', 1002, imageBits(ver, 1, 2)], ['_entImageFrame', 1002, imageBits(ver, 2, 0)], ['_entUnderlay', 1007, underlayBits()], ['_entUnderlay', 1009, underlayBits()]];
      for (const [method, type, { u, n }] of cases) {
        const one = (P: any, Rd: any, end: number) => {
          const p = make(P, ver, u);
          const r = new Rd(u, 0, end);
          p._pend = null;
          let ent: unknown;
          try { ent = p[method]({ r, type, info: {} }); } catch (e) { ent = 'E:' + (e as Error).name + ':' + (e as Error).message; }
          return show([ent, p._pend, r.position()]);
        };
        for (let end = 0; end <= n + 8; end++) {
          const a = one(Ref, RefReader, end), b = one(Now, DwgPos, end);
          expect(b, method + ' ' + type + ' 終わり ' + end).toBe(a);
          if (end >= n && !a.startsWith('"E:') && !a.startsWith('[null')) full++;
        }
      }
      expect(full).toBeGreaterThan(5);
    });
  }
});

// 【追加 0.10762】MESH の頂点・面・辺も、並びどおりに書いて終わりを 1 ビットずつ縮めながら比べる
function meshBits(withEdges: boolean) {
  const w = new W();
  w.bs(2).b(1).bl(0).bl(4);
  for (const [x, y, z] of [[0, 0, 0], [4, 0, 1], [4, 3, 2], [0, 3, 0]]) w.p3(x, y, z);
  w.bl(5).bl(4).bl(0).bl(1).bl(2).bl(3);
  if (withEdges) w.bl(2).bl(0).bl(2).bl(1).bl(3); else w.bl(0);
  return bitsOf(w);
}
describe.skipIf(!has)('MESH の並び (0.10762)', () => {
  test('版 24', async () => {
    const M = { ...(await import('./ref/dwg-ts/dwg-2010')) };
    const { DwgBitReader: RefReader } = await import('./ref/dwg-ts/dwg-bits');
    const Ref = pick(M, 24), Now = pick({ Dwg2010Parser }, 24);
    let full = 0;
    for (const withEdges of [true, false]) {
    const { u, n } = meshBits(withEdges);
    const one = (P: any, Rd: any, end: number) => {
      const p = make(P, 24, u);
      const r = new Rd(u, 0, end);
      let ent: unknown;
      try { ent = p._entMesh({ r, type: 1011, info: {} }); } catch (e) { ent = 'E:' + (e as Error).name + ':' + (e as Error).message; }
      return show([ent, r.position()]);
    };
    for (let end = 0; end <= n + 8; end++) {
      const a = one(Ref, RefReader, end), b = one(Now, DwgPos, end);
      expect(b, '終わり ' + end).toBe(a);
      if (end >= n && !a.startsWith('"E:') && !a.startsWith('[null')) full++;
    }
    }
    expect(full).toBeGreaterThan(1);
  });
});

// 【追加 0.10763】OLE の枠も、並びどおりに書いて終わりを 1 ビットずつ縮めながら比べる (OLEFRAME は長方形のときだけ描く所も)
function oleBits(ver: number, size: number, rect: boolean) {
  const w = new W();
  w.bs(2);
  if (ver >= 15) w.bs(1);
  w.bl(size).rc(0x34).rc(0x12);
  const c = [[1, 9, 0], [7, 9, 0], [7, rect ? 2 : 2.5, 0], [1, 2, 0]];
  for (const q of c) for (const x of q) w.rd(x);
  return bitsOf(w);
}
describe.skipIf(!has)('OLE の枠の並び (0.10763)', () => {
  for (const ver of [14, 15]) {
    test('版 ' + ver, async () => {
      const M = { ...(await import('./ref/dwg-ts/dwg-2000')) };
      const { DwgBitReader: RefReader } = await import('./ref/dwg-ts/dwg-bits');
      const Ref = pick(M, ver), Now = pick({ Dwg2000Parser }, ver);
      let full = 0;
      for (const [type, method] of [[74, '_entOleFrame'], [43, '_entOleFrameR13']] as const) {
        for (const [size, rect] of [[200, true], [200, false], [100, true]] as const) {
          const { u, n } = oleBits(ver, size, rect);
          const one = (P: any, Rd: any, end: number) => {
            const p = make(P, ver, u);
            const r = new Rd(u, 0, end);
            r.preR2000 = ver <= 14;
            let ent: unknown;
            try { ent = p[method]({ r, type, info: {} }); } catch (e) { ent = 'E:' + (e as Error).name + ':' + (e as Error).message; }
            return show([ent, r.position()]);
          };
          for (let end = 0; end <= n + 8; end++) {
            const a = one(Ref, RefReader, end), b = one(Now, DwgPos, end);
            expect(b, method + ' ' + size + ' ' + rect + ' 終わり ' + end).toBe(a);
            if (end >= n && !a.startsWith('"E:') && !a.startsWith('[null')) full++;
          }
        }
      }
      expect(full).toBeGreaterThan(4);
    });
  }
});

// 【追加 0.10801】円弧に沿う文字も、並びどおりに書いて終わりを 1 ビットずつ縮めながら比べる (数を文字で持つ欄の読み替えも)
function arcTextBits(ver: number) {
  const w = new W();
  for (const s of ['3.5', '0.8', 'x', 'ST', 'f', 'bf', 'ABC', '1.5', '0.25', '-2']) w.text(s, ver);
  w.p3(10, 20, 0).bd(30).bd(0.5).bd(2.5).p3(0, 0, 1).bl(7);
  for (let i = 0; i < 6; i++) w.bs(i);
  w.bs(2).bs(1).bs(0).bs(1).bs(2);
  return bitsOf(w);
}
describe.skipIf(!has)('円弧に沿う文字の並び (0.10801)', () => {
  for (const ver of [15, 18]) {
    test('版 ' + ver, async () => {
      const M = { ...(await import('./ref/dwg-ts/dwg-2000')), ...(await import('./ref/dwg-ts/dwg-2004')) };
      const { DwgBitReader: RefReader } = await import('./ref/dwg-ts/dwg-bits');
      const Ref = pick(M, ver), Now = pick({ Dwg2000Parser, Dwg2004Parser }, ver);
      const { u, n } = arcTextBits(ver);
      let full = 0;
      const one = (P: any, Rd: any, end: number) => {
        const p = make(P, ver, u);
        const r = new Rd(u, 0, end);
        let ent: unknown;
        try { ent = p._entArcText({ r, type: 1014, info: {} }); } catch (e) { ent = 'E:' + (e as Error).name + ':' + (e as Error).message; }
        return show([ent, r.position()]);
      };
      for (let end = 0; end <= n + 8; end++) {
        const a = one(Ref, RefReader, end), b = one(Now, DwgPos, end);
        expect(b, '終わり ' + end).toBe(a);
        if (end >= n && !a.startsWith('"E:') && !a.startsWith('[null')) full++;
      }
      expect(full).toBeGreaterThan(1);
    });
  }
});

// 【追加 0.10802】地理位置の印も、並びどおりに書いて終わりを 1 ビットずつ縮めながら比べる (埋め込みの MTEXT の途中で止まる所も)
function markerBits(ver: number, framed: boolean) {
  const w = new W();
  w.bl(0).p3(100, 200, 0).bd(5).text('MEMO', ver).bd(1).b(1).rc(0).b(framed);
  if (framed) {
    w.n(0, 2).bl(0).b(1).b(0).bs(256).bd(1).n(0, 2).n(0, 2).rc(0).n(0, 2).b(0).b(0).b(0).bs(0).rc(29);
    w.p3(110, 210, 0).p3(0, 0, 1).p3(1, 0, 0).bd(40).bd(10).bd(3).bs(5).bs(1).bd(9).bd(30).text('GEO', ver);
  }
  return bitsOf(w);
}
describe.skipIf(!has)('地理位置の印の並び (0.10802)', () => {
  for (const ver of [15, 18]) {
    test('版 ' + ver, async () => {
      const M = { ...(await import('./ref/dwg-ts/dwg-2000')), ...(await import('./ref/dwg-ts/dwg-2004')) };
      const { DwgBitReader: RefReader } = await import('./ref/dwg-ts/dwg-bits');
      const Ref = pick(M, ver), Now = pick({ Dwg2000Parser, Dwg2004Parser }, ver);
      let full = 0;
      for (const framed of [true, false]) {
        const { u, n } = markerBits(ver, framed);
        const one = (P: any, Rd: any, end: number) => {
          const p = make(P, ver, u);
          const r = new Rd(u, 0, end);
          let ent: unknown;
          try { ent = p._entPositionMarker({ r, type: 1015, info: {} }); } catch (e) { ent = 'E:' + (e as Error).name + ':' + (e as Error).message; }
          return show([ent, r.position()]);
        };
        for (let end = 0; end <= n + 8; end++) {
          const a = one(Ref, RefReader, end), b = one(Now, DwgPos, end);
          expect(b, framed + ' 終わり ' + end).toBe(a);
          if (end >= n && !a.startsWith('"E:') && !a.startsWith('[null')) full++;
        }
      }
      expect(full).toBeGreaterThan(3);
    });
  }
});

// 【追加 0.10821】R2018 の複数行の属性 (埋め込みの MTEXT・後ろの欄・タグ) も、並びどおりに書いて終わりを 1 ビットずつ縮めながら比べる。
// 後ろの欄は 段組み 2 (高さを数だけ)・注釈の尺度の版が大きすぎる・段の数が大きすぎる・隠す印を試す
function attribBits(kind: 'ok' | 'hidden' | 'scale' | 'cols') {
  const w = new W();
  w.rc(0xFF).rd(3).rd(4).b(1).b(1).rd(2.5);   // 旗 (既定の値)・挿入点・押し出し・厚さ・高さ・文字 (流れ)
  w.rc(0).rc(2);   // 属性の版・種類 (2 = 複数行)
  w.n(0, 2).bl(0).b(1).b(0).bs(256).bd(1).n(0, 2).n(0, 2).rc(0).n(0, 2).b(0).b(0).b(0).bs(0).rc(29);
  w.p3(10, 20, 0).p3(0, 0, 1).p3(0, 1, 0).bd(50).bd(12).bd(3).bs(5).bs(1).bd(9).bd(30);   // 埋め込みの文字は流れ
  w.bs(1).bd(1).b(0).bl(17).bd(1.5).bs(0).bl(0xC2112233).rc(0).bl(0);   // 行間・背景
  w.b(1).bs(kind === 'scale' ? 11 : 1).b(0).bl(0).p3(1, 0, 0).p3(0, 0, 0).bd(1).bd(2).bd(3).bd(4);
  w.bs(2).bl(kind === 'cols' ? 9999 : 2).bd(10).bd(2).b(0).b(0).bd(5).bd(6);   // 段組み 2・高さ 2 つ
  w.bs(2).rc(0xAB).rc(0xCD).bs(0);   // 注釈のデータ
  w.bs(0).rc(kind === 'hidden' ? 1 : 0);   // タグ (流れ)・BS・属性の旗
  const u0 = Math.ceil(w.bits.length / 8);
  const at = u0 + 8;
  const sw = new W();
  for (const s of ['ONE', 'MULTI', 'TAG']) { sw.bs(s.length); for (const c of s) { sw.rc(c.charCodeAt(0)); sw.rc(0); } }
  const u = new Uint8Array(at + Math.ceil(sw.bits.length / 8) + 16);
  w.bits.forEach((x, i) => { if (x) u[i >> 3] |= 0x80 >> (i & 7); });
  sw.bits.forEach((x, i) => { if (x) u[at + (i >> 3)] |= 0x80 >> (i & 7); });
  return { u, n: w.bits.length, sAt: at * 8 };
}
describe.skipIf(!has)('R2018 の複数行の属性の並び (0.10821)', () => {
  test('版 32', async () => {
    const M = { ...(await import('./ref/dwg-ts/dwg-2010')) };
    const { DwgBitReader: RefReader } = await import('./ref/dwg-ts/dwg-bits');
    const Ref = pick(M, 32), Now = pick({ Dwg2010Parser }, 32);
    let full = 0;
    for (const kind of ['ok', 'hidden', 'scale', 'cols'] as const) {
      const { u, n, sAt } = attribBits(kind);
      const one = (P: any, Rd: any, end: number) => {
        const p = make(P, 32, u);
        const r = new Rd(u, 0, end), sr = new Rd(u, 0, u.length * 8);
        sr.positionSet(sAt);
        let ent: unknown;
        try { ent = p._entText({ r, type: 2, sr, info: {} }); } catch (e) { ent = 'E:' + (e as Error).name + ':' + (e as Error).message; }
        return show([ent, r.position(), sr.position()]);
      };
      for (let end = 0; end <= n + 8; end++) {
        const a = one(Ref, RefReader, end), b = one(Now, DwgPos, end);
        expect(b, kind + ' 終わり ' + end).toBe(a);
        if (end >= n && !a.startsWith('"E:')) full++;
      }
      if (kind === 'ok') expect(one(Now, DwgPos, n + 8)).toContain('MULTI');
    }
    expect(full).toBeGreaterThan(8);
  });
});

// 【追加 0.10891】表のオブジェクトの共通の見出し (_objHead) を、乱数の位置・読み済みの印の組み合わせごとに凍結した TypeScript と比べる
describe.skipIf(!has)('表のオブジェクトの見出し (0.10891)', () => {
  for (const ver of [14, 15, 18, 21, 24, 27, 32]) {
    test('版 ' + ver, async () => {
      const M = { ...(await import('./ref/dwg-ts/dwg-2000')), ...(await import('./ref/dwg-ts/dwg-2004')), ...(await import('./ref/dwg-ts/dwg-2007')), ...(await import('./ref/dwg-ts/dwg-2010')) };
      const { DwgBitReader: RefReader } = await import('./ref/dwg-ts/dwg-bits');
      const Ref = pick(M, ver), Now = pick({ Dwg2000Parser, Dwg2004Parser, Dwg2007Parser, Dwg2010Parser }, ver);
      let same = 0;
      for (let seed = 1; seed <= 4; seed++) {
        const rnd = rng(ver * 131 + seed);
        const n = 512 << seed, data = new Uint8Array(n);
        // 種 2・3 は 0 が多い (拡張データの数が小さく、続きまで読める)
        for (let i = 0; i < n; i++) data[i] = (seed === 2 || seed === 3) && (rnd() % 4) ? 0 : rnd() & 0xFF;
        for (let k = 0; k < N; k++) {
          const pos = rnd() % (n * 8), end = (rnd() & 3) === 0 ? pos + (rnd() % 200) : n * 8, flags = rnd() & 3;
          const one = (P: any, Rd: any) => {
            const p = make(P, ver, data), r = new Rd(data, 0, end);
            r.positionSet(pos);
            const info: any = { reader: r, dsAlreadyConsumed: !!(flags & 1), selfHandleAndEedConsumed: !!(flags & 2), ds: 7 };
            let out: unknown;
            try { out = p._objHead(info); } catch (e) { out = 'E:' + (e as Error).name + ':' + (e as Error).message; }
            return show([out, info.ds, r.position()]);
          };
          expect(one(Now, DwgPos), '種 ' + seed + ' 位置 ' + pos + ' 旗 ' + flags).toBe(one(Ref, RefReader));
          same++;
        }
      }
      expect(same).toBe(4 * N);
    });
  }
});

// 【追加 0.10892】表のオブジェクト (段 4) を、開いた結果 (getObjectReaderAndType) を乱数の位置で差して、凍結した TypeScript と比べる。
// 名前の解決 (resolveLineTypeName など) は、ハンドルから決まる名前を返す同じ差し替えを両方に入れる
function tblInfo(R: any, data: Uint8Array, ver: number, rnd: () => number, type: number) {
  const n = data.length * 8, at = () => rnd() % n;
  const pos = at(), end = (rnd() & 3) === 0 ? pos + (rnd() % 400) : n;
  const reader = new R(data, 0, end);
  reader.positionSet(pos);
  reader.preR2000 = ver <= 14;
  const mode = ver <= 18 ? 0 : ver === 21 ? 1 : 2;
  const mk = () => { const p = at(); const r = new R(data, 0, n); r.positionSet(p); return r; };
  const sr = mode >= 1 && (rnd() & 1) ? mk() : null;
  const hr = mode === 2 ? mk() : null;
  const start = mode === 2 ? undefined : (rnd() & 1) ? pos - (rnd() % 64) : pos;
  const ds = mode === 2 ? undefined : mode === 1 ? rnd() % 4000 : 0;
  return { reader, type, dsAlreadyConsumed: mode >= 1, selfHandleAndEedConsumed: mode === 2, stringReader: sr, handleReader: hr, start, ds };
}
// 部品 (WebAssembly のインスタンス) はバイト列ごとに 1 つを使い回す (呼ぶたびに起こすと 1 つの版で 1 分を越える)
const tblKern = new WeakMap<Uint8Array, DwgKernel>();
function tblRun(P: any, Rd: any, ver: number, data: Uint8Array, seed: number, type: number, call: (p: any) => unknown) {
  const rnd = rng(seed);
  const p = Object.create(P.prototype);
  Object.assign(p, { ver, objectsData: data, data, objectMap: new Map(), textDecoder: null, _prev: 0n, _next: 0n });
  if (typeof p._kern === 'function') {
    let K = tblKern.get(data);
    if (!K) tblKern.set(data, K = new DwgKernel(data));
    p._dwgK = K;
  }
  p.objectMap = new Map([[0x10n, 1]]);
  p.getObjectReaderAndType = () => tblInfo(Rd, data, ver, rnd, type);
  const names = (h: bigint) => (h % 3n === 0n ? 'N' + h : '');
  if (type !== 57) p.resolveLineTypeName = names;
  p._lineTypeNameCache = new Map();
  p.ltypeHandles = [0x10n];
  p.classNames = new Map([[600, 'DBCOLOR']]);
  let out: unknown;
  try { out = call(p); } catch (e) { out = 'E:' + (e as Error).name + ':' + (e as Error).message; }
  return show(out);
}
describe.skipIf(!has)('表のオブジェクト (0.10892〜)', () => {
  const TABLES: [number, string, (p: any) => unknown][] = [
    [51, '画層', p => p.parseLayerObject(0x10n)],
    [57, '線種', p => [p.parseLineTypes(), p.resolveLineTypeName(0x10n)]],   // 【追加 0.10893】
    [53, '文字スタイル', p => [p.resolveTextStyle(0x10n), p._textFonts || null]],   // 【追加 0.10894】
    [69, '寸法スタイル', p => p._dimStyleSizes(0x10n)],   // 【追加 0.10895】
    [49, 'ブロックの見出しの名前', p => p.readBlockHeaderName(0x10n)],   // 【追加 0.10896】
    [73, '多重線スタイル', p => p._mlineStyle(0x10n)],   // 【追加 0.10896】
    [51, '画層の名前', p => p.resolveLayerName(0x10n)],   // 【追加 0.10897】
    [600, '色見本', p => p._dbColorRgb(0x10n)],   // 【追加 0.10897】型は図面ごとの番号 (classNames で DBCOLOR)
    [601, '下敷きの定義の名前', p => p._underlayDefName(0x10n)],   // 【追加 0.10898】
    [602, '画像の定義の名前', p => p._imageDefName(0x10n)],   // 【追加 0.10898】
    [603, '持ち主', p => p._ownerOf(0x10n)],   // 【追加 0.10899】
    [605, '描く順の表', p => {   // 【追加 0.10900】空間の名前を引いたハンドルと、並べ替えた後の図形の順を比べる
      const list: any[] = Array.from({ length: 40 }, (_, i) => ({ _props: { handle: (i * 7 % 40).toString(16) } }));
      let owner: unknown = null;
      p.sortHandles = [0x10n];
      p.readBlockHeaderName = (o: bigint) => { owner = o; return '*MODEL_SPACE'; };
      const changed = p.applySortents(list, {});
      return [changed, owner, list.map(e => e._props.handle).join(',')];
    }],
    [606, 'ブロックの切り抜き', p => {   // 【追加 0.10901】持ち主を引いたハンドルと、挿入に付いた境界を比べる
      const seen: bigint[] = [];
      p.xclipHandles = [0x10n];
      p._ownerOf = (x: bigint) => { seen.push(x); return x ? 0xABn : 0n; };
      const ins: any = Object.create(CadInsert.prototype);
      ins.properties = () => ({ handle: 'AB' });
      const n = p.applyXclips([ins], {});
      return [n, seen, ins.clip ?? null, ins.clipInv ?? null];
    }],
    [607, '地理位置', p => { p.geoHandle = 0x10n; return p.attachGeoData({})._geo ?? null; }],   // 【追加 0.10903】
    [608, '画層の表', p => { p.layerCtrl = 0x10n; return p.parseLayers(); }],   // 【追加 0.10904】
    [609, 'ブロックの表', p => {   // 【追加 0.10904】凍結した TypeScript は {hr, nEnt}、今は {nEnt, next} を返す。件数と並びを前から読む
      p.blockCtrl = 0x10n;
      const c = p._openBlockControl(), out: unknown[] = [c.nEnt];
      const next = c.next ? () => c.next() : () => DwgHelpers.resolveHandle(c.hr.readHandle(), 0x10n);
      try { for (let i = 0; i < Math.min(Math.max(c.nEnt, 0), 500) + 2; i++) out.push(next()); } catch (e) { out.push('E:' + (e as Error).message); }
      return out;
    }],
    [82, 'レイアウト', p => {   // 【追加 0.10905】用紙空間のブロックは、ハンドルが 3 で割り切れるものを「あり」とする
      class Keys extends Map<bigint, string> { get(k: bigint) { return k % 3n === 0n ? 'K' + k.toString(16) : undefined; } }
      p.layoutHandles = [0x10n];
      return [...p.parseLayoutInfos(new Keys([[0n, '']]))];
    }],
    [49, 'ブロックの見出し', p => p._readBlockHeader(0x10n, false)],   // 【追加 0.10906】
    [610, 'モデル空間の見出し', p => p._readBlockHeader(0x10n, true)],   // 【追加 0.10906】
    [49, 'R2000 までのブロックの見出し', p => (typeof p.readBlockHeader === 'function' ? p.readBlockHeader(0x10n) : 'なし')],   // 【追加 0.10921】Dwg2000Parser だけ
    [65, '保存時の画面', p => { p.vportHandles = [0x10n]; return p.activeView(); }],   // 【追加 0.10902】
    [604, 'WIPEOUT の枠', p => { const w = Object.create(CadWipeout.prototype); w.frame = null; p.wipeoutVarsHandle = 0x10n; p.applyWipeoutFrame([w], {}); return w.frame; }],   // 【追加 0.10899】
  ];
  for (const ver of [14, 15, 18, 21, 24, 27, 32]) {
    test('版 ' + ver, async () => {
      const M = { ...(await import('./ref/dwg-ts/dwg-2000')), ...(await import('./ref/dwg-ts/dwg-2004')), ...(await import('./ref/dwg-ts/dwg-2007')), ...(await import('./ref/dwg-ts/dwg-2010')) };
      const { DwgBitReader: RefReader } = await import('./ref/dwg-ts/dwg-bits');
      const Ref = pick(M, ver), Now = pick({ Dwg2000Parser, Dwg2004Parser, Dwg2007Parser, Dwg2010Parser }, ver);
      let same = 0, made = 0;
      for (const [type, what, call] of TABLES) {
        for (let seed = 1; seed <= 4; seed++) {
          const rnd = rng(ver * 977 + type * 13 + seed);
          const n = 512 << seed, data = new Uint8Array(n);
          // 種 2・3 は 0 が多い (拡張データ・反応の数が小さく、名前が短く、終わりまで読める)
          for (let i = 0; i < n; i++) data[i] = (seed === 2 || seed === 3) && (rnd() % 4) ? 0 : rnd() & 0xFF;
          for (let k = 0; k < N; k++) {
            const s = ver * 100003 + type * 7919 + seed * 131 + k;
            const a = tblRun(Ref, RefReader, ver, data, s, type, call), b = tblRun(Now, DwgPos, ver, data, s, type, call);
            expect(b, what + ' 種 ' + seed + ' ' + k).toBe(a);
            same++;
            if (a !== 'null' && !a.startsWith('"E:')) made++;
          }
        }
      }
      expect(same).toBe(TABLES.length * 4 * N);
      if (process.env.QD_SHOW_MADE) console.log("made", ver, made);
      expect(made).toBeGreaterThan(TABLES.length);
    });
  }
});

// 【追加 0.10902】保存時の画面 (ビューポートの表の *ACTIVE) は乱数では名前が合わないので、R2000 と R2010 の並びどおりに書いた表のオブジェクトを、
// 終わりを 1 ビットずつ縮めながら凍結した TypeScript と比べる
function vportObj(v: number, nm: string) {
  const w = new W(), sw = new W();
  if (v <= 18) {
    for (const x of [0xFF, 0xFF, 0, 0]) w.rc(x);
    w.n(0, 4).n(1, 4).rc(1).bs(0).bl(0);
    w.bs(nm.length); for (const c of nm) w.rc(c.charCodeAt(0));
    w.b(0).bs(0).b(0);
  } else {
    w.bl(0).b(1).b(0).b(0);
    sw.bs(nm.length); for (const c of nm) { sw.rc(c.charCodeAt(0)); sw.rc(0); }
  }
  w.bd(30).bd(45.5).rd(12.25).rd(-7.5).p3(1, 2, 3).p3(0, 0.6, 0.8).bd(9);
  const at = Math.ceil(w.bits.length / 8) + 8, u = new Uint8Array(at + Math.ceil(sw.bits.length / 8) + 8);
  w.bits.forEach((x, i) => { if (x) u[i >> 3] |= 0x80 >> (i & 7); });
  sw.bits.forEach((x, i) => { if (x) u[at + (i >> 3)] |= 0x80 >> (i & 7); });
  return { u, n: w.bits.length, sAt: at * 8, sEnd: u.length * 8 };
}
describe.skipIf(!has)('保存時の画面 (0.10902)', () => {
  for (const ver of [15, 24]) {
    test('版 ' + ver, async () => {
      const M = { ...(await import('./ref/dwg-ts/dwg-2000')), ...(await import('./ref/dwg-ts/dwg-2010')) };
      const { DwgBitReader: RefReader } = await import('./ref/dwg-ts/dwg-bits');
      const Ref = pick(M, ver), Now = pick({ Dwg2000Parser, Dwg2010Parser }, ver);
      let full = 0;
      for (const nm of ['*Active', 'Other']) {
        const { u, n, sAt, sEnd } = vportObj(ver, nm);
        const one = (P: any, Rd: any, end: number) => {
          const p = Object.create(P.prototype);
          Object.assign(p, { ver, objectsData: u, data: u, objectMap: new Map([[0x10n, 0]]), textDecoder: null, _prev: 0n, _next: 0n, vportHandles: [0x10n] });
          if (typeof p._kern === 'function') p._kern();
          const mk = (a: number, b: number) => { const r = new Rd(u, 0, b); r.positionSet(a); return r; };
          p.getObjectReaderAndType = () => ver >= 24
            ? { type: 65, reader: mk(0, end), stringReader: mk(sAt, sEnd), handleReader: null, dsAlreadyConsumed: true, selfHandleAndEedConsumed: true }
            : { type: 65, reader: mk(0, end), stringReader: null, handleReader: null, dsAlreadyConsumed: false, selfHandleAndEedConsumed: false, start: 0 };
          try { return show(p.activeView()); } catch (e) { return 'E:' + (e as Error).message; }
        };
        for (let end = n; end >= 0; end--) {
          const a = one(Ref, RefReader, end), b = one(Now, DwgPos, end);
          expect(b, nm + ' ' + end).toBe(a);
          if (end === n && nm === '*Active') { expect(a).toContain('"width":"45.5"'); full++; }
        }
      }
      expect(full).toBe(1);
    });
  }
});

// 【追加 0.10903】地理位置 (GEODATA) も、版 1 と版 2 の並びどおりに書いて 1 ビットずつ縮めて比べる
function geoObj(v: number, gv: number) {
  const w = new W(), sw = new W(), strs = ['JGD2011-09', ''];
  if (v <= 18) { for (const x of [0xFF, 0xFF, 0, 0]) w.rc(x); w.n(0, 4).n(1, 4).rc(1).bs(0).bl(0); } else w.bl(0).b(1);
  const T = (s: string) => { if (v <= 18) { w.bs(s.length); for (const c of s) w.rc(c.charCodeAt(0)); } else { sw.bs(s.length); for (const c of s) { sw.rc(c.charCodeAt(0)); sw.rc(0); } } };
  w.bl(gv).bs(1);
  if (gv === 1) { w.p3(135, 35, 0).bl(1).p3(100, 200, 0).p3(0, 0, 1).p3(0, 0, 1).bd(0.3).p3(0, 0, 0); T(strs[0]); T(strs[1]); w.bd(1); }
  else { w.p3(100, 200, 0).p3(-12000.5, 34000.25, 0).bd(1).bl(1).bd(1).bl(1).p3(0, 0, 1).rd(0.2).rd(0.98).bl(1).bd(1).b(0).bd(0).bd(6378137); T(strs[0]); T(strs[1]); }
  const at = Math.ceil(w.bits.length / 8) + 8, u = new Uint8Array(at + Math.ceil(sw.bits.length / 8) + 8);
  w.bits.forEach((x, i) => { if (x) u[i >> 3] |= 0x80 >> (i & 7); });
  sw.bits.forEach((x, i) => { if (x) u[at + (i >> 3)] |= 0x80 >> (i & 7); });
  return { u, n: w.bits.length, sAt: at * 8, sEnd: u.length * 8 };
}
describe.skipIf(!has)('地理位置 (0.10903)', () => {
  for (const ver of [15, 24]) {
    test('版 ' + ver, async () => {
      const M = { ...(await import('./ref/dwg-ts/dwg-2000')), ...(await import('./ref/dwg-ts/dwg-2010')) };
      const { DwgBitReader: RefReader } = await import('./ref/dwg-ts/dwg-bits');
      const Ref = pick(M, ver), Now = pick({ Dwg2000Parser, Dwg2010Parser }, ver);
      let full = 0;
      for (const gv of [1, 2]) {
        const { u, n, sAt, sEnd } = geoObj(ver, gv);
        const one = (P: any, Rd: any, end: number) => {
          const p = Object.create(P.prototype);
          Object.assign(p, { ver, objectsData: u, data: u, objectMap: new Map([[0x10n, 0]]), textDecoder: null, _prev: 0n, _next: 0n, geoHandle: 0x10n });
          if (typeof p._kern === 'function') p._kern();
          const mk = (a: number, b: number) => { const r = new Rd(u, 0, b); r.positionSet(a); return r; };
          p.getObjectReaderAndType = () => ver >= 24
            ? { type: 600, reader: mk(0, end), stringReader: mk(sAt, sEnd), handleReader: null, dsAlreadyConsumed: true, selfHandleAndEedConsumed: true }
            : { type: 600, reader: mk(0, end), stringReader: null, handleReader: null, dsAlreadyConsumed: false, selfHandleAndEedConsumed: false, start: 0 };
          try { return show(p.attachGeoData({})._geo ?? null); } catch (e) { return 'E:' + (e as Error).message; }
        };
        for (let end = n; end >= 0; end--) {
          const a = one(Ref, RefReader, end), b = one(Now, DwgPos, end);
          expect(b, gv + ' ' + end).toBe(a);
          if (end === n && a !== 'null') full++;
        }
      }
      expect(full).toBe(2);
    });
  }
});
// 【追加 0.10951】図形のハンドルの区画の続き (_hseq と _ownedHandles、rust/kernels の dwg_hseq)。乱数のバイト列の乱数の位置・終わりで、
// 凍結した TypeScript の hr.readHandle の並び (止まった所の文も) と同じかを比べる
describe.skipIf(!has)('図形の後ろのハンドル (0.10951)', () => {
  for (const ver of [15, 24]) {
    test('版 ' + ver, async () => {
      const M = { ...(await import('./ref/dwg-ts/dwg-2000')), ...(await import('./ref/dwg-ts/dwg-2010')) };
      const { DwgBitReader: RefReader } = await import('./ref/dwg-ts/dwg-bits');
      const { DwgHelpers: RefHelpers } = await import('./ref/dwg-ts/dwg-helpers');
      const Ref = pick(M, ver), Now = pick({ Dwg2000Parser, Dwg2010Parser }, ver);
      const rnd = rng(11818 + ver), u = new Uint8Array(4096);
      for (let i = 0; i < u.length; i++) u[i] = rnd() & 0xFF;
      for (let i = 0; i < u.length; i += 1 + (rnd() % 7)) u[i] = rnd() % 3 === 0 ? 0x40 : u[i] & 0x4F;   // 短いハンドルを多めに
      const p = Object.create(Now.prototype), q = Object.create(Ref.prototype);
      Object.assign(p, { ver, objectsData: u }); Object.assign(q, { ver, objectsData: u });
      const sel = 0x1234n, err = (e: unknown) => 'E:' + (e as Error).constructor.name + ':' + (e as Error).message;
      let ok = 0, stop = 0, over = 0;
      for (let t = 0; t < 3000; t++) {
        const end = 8 + (rnd() % (u.length * 8 - 8)), pos = rnd() % end, n = rnd() % 7;
        // _hseq: n 個を前から
        const a: string[] = [], b: string[] = [];
        const r1 = new RefReader(u, 0, end); r1.positionSet(pos);
        for (let i = 0; i < n; i++) { try { a.push(String(RefHelpers.resolveHandle(r1.readHandle(), sel))); } catch (e) { a.push(err(e)); break; } }
        const r2 = new DwgPos(u, 0, end); r2.positionSet(pos);
        const hs = p._hseq(r2, n, sel);
        for (let i = 0; i < n; i++) { try { b.push(String(hs.next())); } catch (e) { b.push(err(e)); break; } }
        expect(b, `${pos} ${end} ${n}`).toEqual(a);
        if (a.some(x => x.startsWith('E:'))) stop++; else { ok++; expect(r2.position()).toBe(r1.position()); }
        // _ownedHandles: 数の確かめ (残りのバイト数まで) と読み
        const owned = ver >= 18 ? (rnd() % 5 === 0 ? -1 - (rnd() % 3) : rnd() % 40) : 2;
        // 4 回に 1 回は、残りがちょうど owned バイトになる終わり (数の確かめの境目)
        const e2 = t % 4 === 0 && owned > 0 && pos + owned * 8 <= u.length * 8 ? pos + owned * 8 : end;
        const s1 = new RefReader(u, 0, e2); s1.positionSet(pos);
        const s2 = new DwgPos(u, 0, e2); s2.positionSet(pos);
        let x: string, y: string;
        try { x = JSON.stringify(q._ownedHandles(s1, sel, owned)?.map(String) ?? null); } catch (e) { x = err(e); }
        try { y = JSON.stringify(p._ownedHandles(s2, sel, owned)?.map(String) ?? null); } catch (e) { y = err(e); }
        expect(y, `owned ${pos} ${e2} ${owned}`).toBe(x);
        if (x === '[]' && owned > 0) over++;
        if (!x.startsWith('E:')) expect(s2.position()).toBe(s1.position());
      }
      expect(ok).toBeGreaterThan(100); expect(stop).toBeGreaterThan(10);
      if (ver >= 18) expect(over).toBeGreaterThan(10);
    });
  }
});
