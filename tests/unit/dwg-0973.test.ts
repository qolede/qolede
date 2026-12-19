// 【追加 0.973】DWG の注記の図形の読み取り (仕様書 20.4.48 MLEADER・20.4.86・20.4.4 の埋め込みの MTEXT・20.4.68 DIMSTYLE・2.11 CMC)
import { describe, expect, test } from 'vitest';
import { DwgBitReader } from '../../src/cad-engine/dwg-bits';
import { readDwgCmc } from '../../src/cad-engine/dwg-annot';
import type { DwgMLeader } from '../../src/cad-engine/dwg-annot';
import { Dwg2000Parser } from '../../src/cad-engine/dwg-2000';
import { Dwg2007Parser } from '../../src/cad-engine/dwg-2007';
import { Dwg2010Parser } from '../../src/cad-engine/dwg-2010';

/** ビットを順に書く道具 (dwg-0580.test.ts と同じ) */
class W {
  bits: number[] = [];
  strs: string[] = [];
  b(v: number | boolean) { this.bits.push(v ? 1 : 0); return this; }
  n(v: number, c: number) { for (let i = c - 1; i >= 0; i--) this.bits.push((v >> i) & 1); return this; }
  rc(v: number) { return this.n(v & 255, 8); }
  bb(v: number) { return this.n(v, 2); }
  bs(v: number) { this.n(0, 2); this.rc(v & 255); return this.rc((v >> 8) & 255); }
  bl(v: number) { this.n(0, 2); for (let i = 0; i < 4; i++) this.rc((v >>> (8 * i)) & 255); return this; }
  rd(v: number) { const u = new Uint8Array(new Float64Array([v]).buffer); for (const x of u) this.rc(x); return this; }
  bd(v: number) { this.n(0, 2); return this.rd(v); }
  p3(x: number, y: number, z = 0) { return this.bd(x).bd(y).bd(z); }
  /** 文字は別の流れ (R2007 以降と同じ) に積む */
  t(s: string) { this.strs.push(s); return this; }
  reader() {
    const u = new Uint8Array(Math.ceil(this.bits.length / 8) + 8);
    this.bits.forEach((b, i) => { if (b) u[i >> 3] |= 0x80 >> (i & 7); });
    return new DwgBitReader(u, 0, u.length * 8);
  }
  T() { let i = 0; const s = this.strs; return () => s[i++] ?? ''; }
}

describe('CMC (仕様書 2.11)', () => {
  test('R2004 からは 番号・値・種類 (1 色の名前・2 色見本の名前が続く)。実 RGB (0xC2) は RGB', () => {
    const w = new W().bs(0).bl(0xC2102030 | 0).rc(3).t('名前').t('見本').bd(9.5);
    const r = w.reader(), T = w.T();
    expect(readDwgCmc(r, T, 24)).toEqual({ index: 0, rgb: 0x102030, raw: 0xC2102030 });
    expect(r.readBD()).toBe(9.5);
  });
  test('番号の色 (0xC3) は下の 1 バイトが番号。R2000 までは BS だけ', () => {
    const w = new W().bs(0).bl(0xC3000005 | 0).rc(0).bs(3);
    const r = w.reader(), T = w.T();
    expect(readDwgCmc(r, T, 18)).toEqual({ index: 5, rgb: null, raw: 0xC3000005 });
    expect(readDwgCmc(r, T, 15)).toEqual({ index: 3, rgb: null });
  });
});

// 【変更 0.10821】埋め込みの複数行の文字の読みは rust/kernels の dwg_ent.rs (readDwgEmbeddedMtext は消した)。地理位置の印の読み手を通す
describe('埋め込みの複数行の文字 (地理位置の印・R2018 の複数行の属性)', () => {
  test('図形の共通の部分を飛ばして、挿入点・幅・高さ・付き方・文字を読む', () => {
    const w = new W().bl(0).p3(1, 2).bd(0).t('メモ').bd(0).b(1).rc(0).b(1)
      .bb(0).bl(0).b(1).b(0).bs(256).bd(1).bb(0).bb(0).rc(0).bb(0).b(0).b(0).b(0).bs(0).rc(29)
      .p3(10, 20).p3(0, 0, 1).p3(1, 0).bd(50).bd(12).bd(2.5).bs(1).bs(1).bd(5).bd(48).t('一行目\\P二行目');
    const { out } = runEnt(w, 32, '_entPositionMarker', 1015);
    const mt = out.find((e: any) => e.txt !== undefined);
    expect(mt.txt).toBe('一行目\\P二行目');
    expect([mt.pos.x, mt.pos.y, mt.h, mt.refW, mt.ap]).toEqual([10, 20, 2.5, 50, 1]);
  });
});

// 【変更 0.10895】寸法スタイルの読みは rust/kernels の dwg_tbl.rs (readDwgDimStyleSizes は消した)。表のオブジェクト全体を書いて _dimStyleSizes を通す
function runDimStyle(data: W, v: number) {
  const u8 = (w: W, extra = 0) => { const u = new Uint8Array(Math.ceil(w.bits.length / 8) + 8 + extra); w.bits.forEach((b, i) => { if (b) u[i >> 3] |= 0x80 >> (i & 7); }); return u; };
  const hw = new W();
  const H = (code: number, val: number) => hw.n(code, 4).n(1, 4).rc(val);
  const w = new W();
  if (v <= 18) {   // R2000: 大きさ RL (終わりを越える値 = ハンドルは読み終えた所から)・自分のハンドル・拡張データ無し・反応 0・名前 T
    for (const x of [0xFF, 0xFF, 0, 0]) w.rc(x);
    w.n(0, 4).n(1, 4).rc(1).bs(0).bl(0).bs(3);
    for (const c of 'DIM') w.rc(c.charCodeAt(0));
    w.b(0).bs(0).b(0);
    for (const s of data.strs) { w.bs(s.length); for (const c of s) w.rc(c.charCodeAt(0)); }
    w.bits.push(...data.bits);
    H(3, 0); H(3, 0); H(5, 0); H(5, 0x21); H(5, 0x30);   // 親・外部辞書・外部参照・DIMTXSTY・DIMLDRBLK
    w.bits.push(...hw.bits);
  } else {         // R2010: 大きさと自分のハンドルは読み済み。反応 0・外部辞書無し、名前と文字は文字の流れ (UTF-16)、ハンドルは別の流れ
    w.bl(0).b(1).b(0).b(0);
    w.bits.push(...data.bits);
    H(3, 0); H(5, 0); H(5, 0x21); H(5, 0x30);
  }
  const sw = new W();
  for (const s of ['DIM', ...data.strs]) { sw.bs(s.length); for (const c of s) { const k = c.charCodeAt(0); sw.rc(k & 255); sw.rc(k >> 8); } }
  const body = u8(w), at = body.length, hat = at + Math.ceil(sw.bits.length / 8) + 8;
  const u = new Uint8Array(hat + Math.ceil(hw.bits.length / 8) + 8);
  u.set(body);
  sw.bits.forEach((b, i) => { if (b) u[at + (i >> 3)] |= 0x80 >> (i & 7); });
  hw.bits.forEach((b, i) => { if (b) u[hat + (i >> 3)] |= 0x80 >> (i & 7); });
  const P: any = v >= 24 ? Dwg2010Parser : Dwg2000Parser;
  const p = Object.create(P.prototype);
  Object.assign(p, { ver: v, objectsData: u, data: u, objectMap: new Map([[0x10n, 0], [0x30n, 1]]), textDecoder: null, _prev: 0n, _next: 0n });
  if (typeof p._kern === 'function') p._kern();
  p.readBlockHeaderName = (h: bigint) => 'BLK' + h.toString(16);
  const mk = (from: number, to: number) => { const r = new DwgBitReader(u, 0, to); r.positionSet(from); return r; };
  p.getObjectReaderAndType = () => v >= 24
    ? { type: 69, reader: mk(0, w.bits.length), stringReader: mk(at * 8, hat * 8), handleReader: mk(hat * 8, u.length * 8), dsAlreadyConsumed: true, selfHandleAndEedConsumed: true }
    : { type: 69, reader: mk(0, w.bits.length), stringReader: null, handleReader: null, dsAlreadyConsumed: false, selfHandleAndEedConsumed: false, start: 0 };
  return p._dimStyleSizes(0x10n);
}
describe('寸法スタイル (仕様書 20.4.68) の文字の高さ', () => {
  test('R2000: DIMPOST・DIMAPOST の後の DIMSCALE、DIMTXT、DIMGAP と DIMLDRBLK', () => {
    const w = new W().t('').t('').bd(100);
    for (let i = 0; i < 8; i++) w.bd(1);
    for (let i = 0; i < 6; i++) w.b(0);
    w.bs(0).bs(0).bs(0).bd(2.5);
    for (let i = 0; i < 6; i++) w.bd(0);
    w.bd(0.625);
    // 【変更 0.1211】8 つの BD の 1 つ目は DIMASZ (引出線の矢印の大きさ) で、これも返す
    expect(runDimStyle(w, 15)).toEqual({ scale: 100, txt: 2.5, gap: 0.625, asz: 1, ldrBlk: 'BLK30' });
  });
  test('R2007 から DIMFXL・DIMJOGANG・DIMTFILL・DIMTFILLCLR と DIMARCSYM が入る', () => {
    const w = new W().t('').t('').bd(2);
    for (let i = 0; i < 8; i++) w.bd(1);
    w.bd(1).bd(0.7).bs(0).bs(0).bl(0xC1000000 | 0).rc(0);
    for (let i = 0; i < 6; i++) w.b(0);
    w.bs(0).bs(0).bs(0).bs(0).bd(3.5);
    for (let i = 0; i < 6; i++) w.bd(0);
    w.bd(1);
    expect(runDimStyle(w, 24)).toEqual({ scale: 2, txt: 3.5, gap: 1, asz: 1, ldrBlk: 'BLK30' });
  });
});

// 【変更 0.10721】MULTILEADER の読みは rust/kernels の dwg_ent.rs (readDwgMLeader は消した)。図形の読み手 _entMultiLeader を通し、
// 文字は R2007 からの文字の流れ (UTF-16) に置く
function runEnt(w: W, v: number, method: string, type: number): { p: any; out: any } {
  const sw = new W();
  for (const s of w.strs) { sw.bs(s.length); for (const c of s) { const k = c.charCodeAt(0); sw.rc(k & 255); sw.rc(k >> 8); } }
  const at = Math.ceil(w.bits.length / 8) + 8, u = new Uint8Array(at + Math.ceil(sw.bits.length / 8) + 8);
  w.bits.forEach((b, i) => { if (b) u[i >> 3] |= 0x80 >> (i & 7); });
  sw.bits.forEach((b, i) => { if (b) u[at + (i >> 3)] |= 0x80 >> (i & 7); });
  const P: any = v >= 24 ? Dwg2010Parser : Dwg2007Parser;
  const p = Object.create(P.prototype);
  Object.assign(p, { ver: v, objectsData: u, data: u, objectMap: new Map(), textDecoder: null, _prev: 0n, _next: 0n });
  if (typeof p._kern === 'function') p._kern();
  const r = new DwgBitReader(u, 0, at * 8), sr = new DwgBitReader(u, 0, u.length * 8);
  sr.positionSet(at * 8);
  p._pend = null;
  const out = p[method]({ r, type, sr, info: {} });
  return { p, out };
}
function readMLeader(w: W, v: number): DwgMLeader { return runEnt(w, v, '_entMultiLeader', 1004).p._pend.ml; }
describe('MULTILEADER (仕様書 20.4.48・20.4.86)', () => {
  /** 根 1 つ・線 1 本 (点 1 つ)・文字の内容の R2010 の並び */
  const make = (v: number) => {
    const w = new W();
    if (v >= 24) w.bs(2);
    w.bl(1).b(1).b(1).p3(100, 50).p3(1, 0).bl(0).bl(0).bd(0.36).bl(1);
    w.bl(1).p3(0, 0).bl(0).bl(0);                          // 点 1 つ・区切り 0・線の番号
    if (v >= 24) w.bs(1).bs(0).bl(0).rc(0).bl(0).bd(4).bl(0);  // 種類・色 (CMC)・太さ・矢印・上書き
    if (v >= 24) w.bs(0);                                   // 付く向き
    w.bd(1).p3(100.36, 50).bd(4).bd(4).bd(2).bs(1).bs(1).bs(0).bs(1);
    w.b(1).t('文字\\P二行').p3(0, 0, 1).p3(102, 52).p3(1, 0).bd(0).bd(30).bd(9).bd(1).bs(1);
    w.bs(0).bl(0).rc(0).bs(1).bs(1).bs(0).bl(0).rc(0).bd(1).bl(0).b(0).b(0).bs(0).b(0).bd(0).bd(0).b(0).bl(0).b(0).b(0);
    w.p3(0, 0).p3(1, 0).p3(0, 1).b(0);
    if (v >= 24) w.bs(9).bs(9);
    w.bl(0).bs(1).bs(0).bl(0).rc(0).bl(0).b(1).b(1).bd(0.36).bd(4);
    return w;
  };
  for (const v of [21, 24]) {
    test(`版 ${v}: 根の接続点と向き・線の点・文字の内容と位置・高さ`, () => {
      const w = make(v);
      const m = readMLeader(w, v);
      expect(m.roots).toEqual([{ conn: [100, 50, 0], dir: [1, 0, 0], doglegLen: 0.36, lines: [[[0, 0, 0]]] }]);
      expect(m.lineHandles).toBe(v >= 24 ? 2 : 0);
      expect([m.scale, m.textHeight, m.arrowSize, m.landingGap]).toEqual([1, 4, 4, 2]);
      expect(m.text && m.text.content).toBe('文字\\P二行');
      expect(m.text && m.text.loc).toEqual([102, 52, 0]);
      expect(m.text && m.text.width).toBe(30);
      expect(m.block).toBe(null);
      expect([m.leaderType, m.landing, m.dogleg, m.landingDist, m.styleArrowSize]).toEqual([1, true, true, 0.36, 4]);
    });
  }
  test('数が大きすぎる (壊れた) ときは読むのをやめる', () => {
    const w = new W().bs(2).bl(100000);
    expect(() => readMLeader(w, 24)).toThrow(RangeError);
  });
});
