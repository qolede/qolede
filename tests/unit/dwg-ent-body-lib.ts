// dwg-ent-body*.test.ts が分け合う部品 (読み手の組み立て・乱数・ビット列の書き手)。
import fs from 'node:fs';
import path from 'node:path';
import { DwgKernel } from '../../src/cad-engine/dwg/kernel';

export const REF = path.resolve(__dirname, 'ref/dwg-ts/dwg-base.ts');
export const has = fs.existsSync(REF);
export const pick = (m: any, v: number) => v <= 15 ? m.Dwg2000Parser : v === 18 ? m.Dwg2004Parser : v === 21 ? m.Dwg2007Parser : m.Dwg2010Parser;
export const N = Number(process.env.QD_DWG_BODY_N || 4000);   // 1 つの版・種類・種あたりの位置の数
export const ONLY = process.env.QD_DWG_BODY_KINDS ? new Set(process.env.QD_DWG_BODY_KINDS.split(',').map(Number)) : null;   // 【追加 0.11541】比べる種類を絞る (変異を回すとき)

/** 移した種類: [型の番号, 読み手の名前] */
export const KINDS: [number, string][] = [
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
export function rng(seed: number) { let s = seed >>> 0 || 1; return () => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s; }; }
// 数は -0・NaN も区別して文字にする
export const show = (x: unknown) => JSON.stringify(x, (_k, v) => typeof v === 'number' ? (Object.is(v, -0) ? '-0' : String(v)) : typeof v === 'bigint' ? 'h' + v.toString(16) : v);
export function make(P: any, ver: number, data: Uint8Array) {
  const p = Object.create(P.prototype);
  Object.assign(p, { ver, objectsData: data, data, objectMap: new Map(), textDecoder: null, _prev: 0n, _next: 0n });
  if (typeof p._kern === 'function') p._kern();
  return p;
}
export function run(p: any, R: any, ver: number, method: string, type: number, data: Uint8Array, at: [number, number][]) {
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
// 【追加 0.10601】MTEXT の後ろの欄 (行送り・背景の色・R2018 の段組みと段ごとの高さ) は乱数ではまず通らないので、並びどおりに書いた
// バイト列を、終わりを 1 ビットずつ縮めながら (どこで止まっても) 凍結した TypeScript と比べる
export class W {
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
export function mtextBits(v: number, cmFlags: number) {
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
// 【追加 0.10642】SPLINE の制御点・重み (場合 1) と通過点・接線 (場合 2) も、乱数ではまず件数が合わないので、並びどおりに書いて
// 終わりを 1 ビットずつ縮めながら比べる。R2013 からは旗と媒介変数の取り方で場合が決まる
export function splineBits(v: number, sc: number, flags: number, kp: number) {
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
// 【追加 0.10662】LEADER の後ろの欄と MLINE の頂点・線ごとの媒介変数も、並びどおりに書いて終わりを 1 ビットずつ縮めながら比べる
export function bitsOf(w: W) {
  const u = new Uint8Array(Math.ceil(w.bits.length / 8) + 16);
  w.bits.forEach((x, i) => { if (x) u[i >> 3] |= 0x80 >> (i & 7); });
  return { u, n: w.bits.length };
}
// 【変更 0.11541】注記の種類・線の種類・最後の点・X の向き・引っかけ線の向きの印も変えられるように (引っかけ線の計算を dwg_ent.rs に移した)
export function leaderBits(v: number, at: number, o: { ann?: number; path?: number; last?: number[]; xd?: number[]; same?: number } = {}) {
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
export function mlineBits() {
  const w = new W();
  w.bd(1).rc(0).p3(0, 0, 0).p3(0, 0, 1).bs(3).rc(2).bs(3);
  for (let i = 0; i < 3; i++) {
    w.p3(i * 10, i, 0).p3(1, 0, 0).p3(0, 1, 0);
    for (let j = 0; j < 2; j++) { w.bs(2).bd(j * 0.5).bd(0); w.bs(1).bd(9); }
  }
  return bitsOf(w);
}
// 【追加 0.10721】MULTILEADER の根・線・内容 (文字かブロック)・色 (CMC) も、並びどおりに書いて終わりを 1 ビットずつ縮めながら比べる。
// R2007 からの文字は文字の流れに UTF-16 で書く
export function mleaderBits(v: number, block: boolean) {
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
// 【追加 0.10722】HATCH のグラデーション・折れ線と辺 (線・円弧・楕円の弧・スプライン) の境界・文字の枠・模様の線の組も、
// 並びどおりに書いて終わりを 1 ビットずつ縮めながら比べる
export function hatchBits(v: number, solid: boolean, hs: number, patW?: (w: W) => void) {   // patW: 模様の定義を書く (【追加 0.11222】)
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
// 【追加 0.11002】ハッチングの境界の辺を点の列にする所 (rust/kernels の cad_geom.rs) の答え合わせ。辺の値を乱数にし (NaN・無限大・-0・
// とても大きい値・ふくらみの小さい値・合わない結び目・負の重み・次数 0〜5)、凍結した TypeScript (辺を点にする所は dwg-hatch.ts) と点を比べる
export function hatchEdgeBits(v: number, rnd: () => number) {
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
// 【追加 0.10723】MPOLYGON の境界・模様・塗りの色・ずらしも、並びどおりに書いて終わりを 1 ビットずつ縮めながら比べる
// (後ろの欄が途中で切れたときの扱い (模様の線を残す・塗りの色を持たない・ずらさない) も前と同じか)
export function mpolygonBits(v: number, solid: boolean) {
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
// 【追加 0.10761】IMAGE・WIPEOUT の切り抜き (四角と多角形) と下敷きの切り抜きも、並びどおりに書いて終わりを 1 ビットずつ縮めながら比べる
export function imageBits(v: number, ct: number, dp: number) {
  const w = new W();
  w.bl(0).p3(10, 20, 0).p3(0.5, 0, 0).p3(0, 0.5, 0).rd(200).rd(100);
  w.bs(dp).b(1).rc(50).rc(50).rc(0);
  if (v >= 24) w.b(0);
  w.bs(ct);
  if (ct === 1) w.rd(-0.5).rd(-0.5).rd(99.5).rd(49.5);
  else { w.bl(4); for (const [x, y] of [[0, 0], [100, 0], [50, 80], [0, 0]]) w.rd(x).rd(y); }
  return bitsOf(w);
}
export function underlayBits() {
  const w = new W();
  w.p3(0, 0, 1).p3(5, 6, 0).bd(0.3).bd(2).bd(3).bd(1).rc(0).rc(80).rc(0).bl(3).rd(0).rd(0).rd(1).rd(0).rd(1).rd(1);
  return bitsOf(w);
}
// 【追加 0.10762】MESH の頂点・面・辺も、並びどおりに書いて終わりを 1 ビットずつ縮めながら比べる
export function meshBits(withEdges: boolean) {
  const w = new W();
  w.bs(2).b(1).bl(0).bl(4);
  for (const [x, y, z] of [[0, 0, 0], [4, 0, 1], [4, 3, 2], [0, 3, 0]]) w.p3(x, y, z);
  w.bl(5).bl(4).bl(0).bl(1).bl(2).bl(3);
  if (withEdges) w.bl(2).bl(0).bl(2).bl(1).bl(3); else w.bl(0);
  return bitsOf(w);
}
// 【追加 0.10763】OLE の枠も、並びどおりに書いて終わりを 1 ビットずつ縮めながら比べる (OLEFRAME は長方形のときだけ描く所も)
export function oleBits(ver: number, size: number, rect: boolean) {
  const w = new W();
  w.bs(2);
  if (ver >= 15) w.bs(1);
  w.bl(size).rc(0x34).rc(0x12);
  const c = [[1, 9, 0], [7, 9, 0], [7, rect ? 2 : 2.5, 0], [1, 2, 0]];
  for (const q of c) for (const x of q) w.rd(x);
  return bitsOf(w);
}
// 【追加 0.10801】円弧に沿う文字も、並びどおりに書いて終わりを 1 ビットずつ縮めながら比べる (数を文字で持つ欄の読み替えも)
export function arcTextBits(ver: number) {
  const w = new W();
  for (const s of ['3.5', '0.8', 'x', 'ST', 'f', 'bf', 'ABC', '1.5', '0.25', '-2']) w.text(s, ver);
  w.p3(10, 20, 0).bd(30).bd(0.5).bd(2.5).p3(0, 0, 1).bl(7);
  for (let i = 0; i < 6; i++) w.bs(i);
  w.bs(2).bs(1).bs(0).bs(1).bs(2);
  return bitsOf(w);
}
// 【追加 0.10802】地理位置の印も、並びどおりに書いて終わりを 1 ビットずつ縮めながら比べる (埋め込みの MTEXT の途中で止まる所も)
export function markerBits(ver: number, framed: boolean) {
  const w = new W();
  w.bl(0).p3(100, 200, 0).bd(5).text('MEMO', ver).bd(1).b(1).rc(0).b(framed);
  if (framed) {
    w.n(0, 2).bl(0).b(1).b(0).bs(256).bd(1).n(0, 2).n(0, 2).rc(0).n(0, 2).b(0).b(0).b(0).bs(0).rc(29);
    w.p3(110, 210, 0).p3(0, 0, 1).p3(1, 0, 0).bd(40).bd(10).bd(3).bs(5).bs(1).bd(9).bd(30).text('GEO', ver);
  }
  return bitsOf(w);
}
// 【追加 0.10821】R2018 の複数行の属性 (埋め込みの MTEXT・後ろの欄・タグ) も、並びどおりに書いて終わりを 1 ビットずつ縮めながら比べる。
// 後ろの欄は 段組み 2 (高さを数だけ)・注釈の尺度の版が大きすぎる・段の数が大きすぎる・隠す印を試す
export function attribBits(kind: 'ok' | 'hidden' | 'scale' | 'cols') {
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
// 【追加 0.10892】表のオブジェクト (段 4) を、開いた結果 (getObjectReaderAndType) を乱数の位置で差して、凍結した TypeScript と比べる。
// 名前の解決 (resolveLineTypeName など) は、ハンドルから決まる名前を返す同じ差し替えを両方に入れる
export function tblInfo(R: any, data: Uint8Array, ver: number, rnd: () => number, type: number) {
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
export const tblKern = new WeakMap<Uint8Array, DwgKernel>();
export function tblRun(P: any, Rd: any, ver: number, data: Uint8Array, seed: number, type: number, call: (p: any) => unknown) {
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
// 【追加 0.10902】保存時の画面 (ビューポートの表の *ACTIVE) は乱数では名前が合わないので、R2000 と R2010 の並びどおりに書いた表のオブジェクトを、
// 終わりを 1 ビットずつ縮めながら凍結した TypeScript と比べる
export function vportObj(v: number, nm: string) {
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
// 【追加 0.10903】地理位置 (GEODATA) も、版 1 と版 2 の並びどおりに書いて 1 ビットずつ縮めて比べる
export function geoObj(v: number, gv: number) {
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
