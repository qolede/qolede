// @vitest-environment happy-dom
// 【追加 0.3441】DynaCAD の壊れた所の後ろを読み直す (dczRepair)
import { describe, expect, test } from 'vitest';
import { DczReader, ParseWarn } from '../../src/cad-engine/index';
import { dczRepair } from '../../src/cad-engine/dcz/reader';

// 見本の作り (tests/unit/dcz-1342.test.ts と同じ)
const ROW = 32;
type Row = Uint8Array;
const row = (): Row => new Uint8Array(ROW);
const u32 = (r: Row, o: number, v: number) => { new DataView(r.buffer).setUint32(o, v >>> 0, true); return r; };
const f64 = (r: Row, x: number, y: number) => { const dv = new DataView(r.buffer); dv.setFloat64(16, x, true); dv.setFloat64(24, y, true); return r; };
const bytes = (r: Row, o: number, b: number[]) => { r.set(b, o); return r; };
// Shift_JIS (見本で使う字だけ)
const SJ: Record<string, number[]> = { 'テ': [0x83, 0x65], 'ス': [0x83, 0x58], 'ト': [0x83, 0x67], '図': [0x90, 0x7d], '面': [0x96, 0xca], '画': [0x89, 0xe6], '像': [0x91, 0x9c], '測': [0x91, 0xaa] };
const sj = (s: string) => { const out: number[] = []; for (const ch of s) out.push(...(SJ[ch] || [ch.charCodeAt(0)])); return out; };

/** 見出しの行 (種類・行数・色・線種・線幅・レイヤ・範囲の最小) と 2 行目 (番号・範囲の最大) */
let nextId = 1;
const head = (t: number, n: number, pen: number, layer: number, min: [number, number], max: [number, number], part = false): Row[] => [
  f64(bytes(u32(bytes(row(), 0, [t, 0, part ? 0x20 : 0, 0xc0]), 4, n), 8, [pen, 0, 1, 1, layer]), min[0], min[1]),
  f64(bytes(u32(row(), 4, nextId++), 12, [0xff, 0xff, 0xff, 0xff]), max[0], max[1])
];
const P = (t: number, x: number, y: number) => f64(bytes(row(), 0, [t]), x, y);
const line = (a: [number, number], b: [number, number], pen = 1, layer = 1, part = false) => head(0x81, 2, pen, layer, a, b, part);
const circle = (c: [number, number], r: number) => [...head(0x8a, 4, 2, 1, [c[0] - r, c[1] - r], [c[0] + r, c[1] + r]), P(0x8a, c[0], c[1]), P(0x8a, r, 0)];
const arc = (c: [number, number], r: number, a0: number, sw: number) => [...head(0x8b, 7, 1, 2, [c[0] - r, c[1] - r], [c[0] + r, c[1] + r]), P(0x8b, c[0], c[1]), P(0x8b, r, 0), P(0x8b, a0, sw), P(0x8b, 0, 0), P(0x8b, 0, 0)];
const pline = (closed: boolean, pts: [number, number][]) => [...head(closed ? 0x83 : 0x82, 2 + pts.length, 1, 1, [0, 0], [1, 1]), ...pts.map(p => P(closed ? 0x83 : 0x82, p[0], p[1]))];
/** 文字 (版 12 以降の形): 5〜8 行目の四隅、u32 5 の行に字の幅と高さ、書体名、本文 */
const text = (s: string, x: number, y: number, h: number, w: number) => {
  const rs: Row[] = [...head(0x8e, 17, 5, 2, [x, y], [x + w, y + h])];
  rs.push(bytes(u32(bytes(row(), 0, [0x8e]), 4, 0xffffffff), 0, [0x8e]));
  rs.push(bytes(row(), 0, [0x8e]), bytes(row(), 0, [0x8e]));
  rs.push(P(0x8e, x, y + h), P(0x8e, x + w, y + h), P(0x8e, x + w, y), P(0x8e, x, y));
  rs.push(bytes(row(), 0, [0x8e]), bytes(row(), 0, [0x8e]));
  rs.push(f64(u32(row(), 4, 5), h * 1.1, h), row(), row());
  rs.push(bytes(u32(row(), 4, 1), 8, [0x82, 0x6c, 0x82, 0x72]), row());
  rs.push(bytes(u32(bytes(row(), 0, [0x8e]), 4, 1), 8, sj(s)));
  return rs;
};
const layers = (names: string[]) => names.flatMap((n, k) => [bytes(u32(row(), 4, 3), 8, [k + 2, 0, 1, 1, 1]), bytes(u32(row(), 4, 2), 8, sj(n)), row()]);

/** 行を XOR して 0 を省き、先頭を付けてファイルにする */
const build = (rows: Row[], opts: { title?: string; decoy?: boolean; declare?: boolean; after?: number[]; palette?: number[][]; bg?: number[]; pzd?: boolean } = {}) => {
  const flat = new Uint8Array(rows.length * ROW);
  rows.forEach((r, i) => flat.set(r, i * ROW));
  const x = flat.slice();
  for (let i = flat.length - 1; i >= ROW; i--) x[i] = flat[i] ^ flat[i - ROW];
  const packed: number[] = [];
  for (let g = 0; g < x.length; g += 32) {
    const masks: number[] = [], data: number[] = [];
    for (let k = 0; k < 4; k++) {
      let m = 0;
      // DynaCAD は最初の 32 バイトを省かずに書く (本体の始まりの目印になる)
      for (let b = 0; b < 8; b++) { const v = x[g + k * 8 + b]; if (v || g === 0) { m |= 1 << b; data.push(v); } }
      masks.push(m);
    }
    packed.push(...masks, ...data);
  }
  const headBytes = [...Array.from('DynaCAD16 Ver.0.00\r\n').map(c => c.charCodeAt(0)), 0x1a, 0, opts.pzd ? 2 : 1, 0, 0, 0, ...sj(opts.title || 'テスト図面'), 0];
  const pad = new Array(0x500).fill(0);
  // ペンの色の表 (黒・赤・緑・青 …)
  const pens = [0, 0, 0, 0, 0, 0xff, 0, 0, 0, 0, 0xff, 0, 0, 0, 0, 0xff, 0, 0xff, 0xff, 0, 0, 0xff, 0, 0xff, 0, 0, 0xff, 0xff, 0, 0xff, 0xff, 0xff];
  pad.splice(0x440, pens.length, ...pens);
  // 誤った候補: FF × 32 + 00000000 03000000 の後にでたらめな中身
  const decoy = opts.decoy ? [...new Array(40).fill(0xff), 0, 0, 0, 0, 3, 0, 0, 0, ...new Array(64).fill(0).map((_, i) => (i * 37 + 11) & 0xff)] : [];
  // 【追加 0.1343】declare: 初期行の 154 バイト前 (版 16) に戻した後の大きさを書き、本体の後ろに 10 バイト空けて「画面設定1」、さらにでたらめな続き
  if (opts.declare) { const at = pad.length - 154 + 36, L = rows.length * ROW; pad.splice(at, 4, L & 0xff, (L >> 8) & 0xff, (L >> 16) & 0xff, L >>> 24); }
  const tail = opts.declare ? [...new Array(10).fill(0), 0x89, 0xe6, 0x96, 0xca, 0x90, 0xdd, 0x92, 0xe8, 0x31, 0, ...new Array(96).fill(0).map((_, i) => (i * 53 + 7) & 0xff)] : [];
  // 【追加 0.1676】色の表 (77 BB BB 00、256 色、66 BB CC 00、FF 55 88 00、背景、?、77 BB BB 00)
  const pal = opts.palette ? [0x77, 0xbb, 0xbb, 0, ...Array.from({ length: 256 }, (_, k) => [...(opts.palette![k] || [0, 0, 0]), 0]).flat(),
    0x66, 0xbb, 0xcc, 0, 0xff, 0x55, 0x88, 0, ...(opts.bg || [0, 0, 0]), 0, 0, 0, 0, 0, 0x77, 0xbb, 0xbb, 0] : [];
  const out = new Uint8Array([...headBytes, ...pad, ...pal, ...decoy, ...new Array(32).fill(0xff), ...packed, ...tail, ...(opts.after || [])]);
  return out.buffer;
};


/** 線・円・円弧・折れ線を混ぜた 1,500 個の図面 (並びが周期的だと記録の鎖でずれが見分けられないので、実物のように不揃いに) */
const bigDoc = () => {
  nextId = 1;
  const rows: Row[] = [...layers(['テスト'])];
  let s = 12345;
  const rnd = () => { s = (s * 1103515245 + 12345) & 0x7fffffff; return s / 0x80000000; };
  for (let i = 0; i < 1500; i++) {
    const x = rnd() * 3000, y = rnd() * 200, k = rnd();
    if (k < 0.55) rows.push(...line([x, y], [x + rnd() * 50, y + rnd() * 50]));
    else if (k < 0.75) rows.push(...circle([x, y], 1 + rnd() * 9));
    else if (k < 0.9) rows.push(...arc([x, y], 1 + rnd() * 9, rnd() * 3, 1 + rnd() * 2));
    else rows.push(...pline(false, Array.from({ length: 2 + Math.floor(rnd() * 5) }, () => [x + rnd() * 30, y + rnd() * 30] as [number, number])));
  }
  return rows;
};
/** 0 の省略の印 (4 バイト) の位置を並べる */
const maskPositions = (u8: Uint8Array) => {
  const c = DczReader.candidates(u8)[0];
  const out: number[] = [];
  for (let p = c; p + 4 <= u8.length;) {
    out.push(p);
    let m = (u8[p] | (u8[p + 1] << 8) | (u8[p + 2] << 16) | (u8[p + 3] << 24)) >>> 0, n = 0;
    while (m) { n++; m &= m - 1; }
    p += 4 + n;
  }
  return out;
};
const parse = (b: ArrayBuffer) => { ParseWarn.reset(); const d = DczReader.parse(b); return { n: d._entities.length, warn: ParseWarn.samples.map(String).join(' | ') }; };

describe('DynaCAD の壊れた所の後ろを読み直す (0.3441)', () => {
  test('壊れていない図面は動かさない', () => {
    const u8 = new Uint8Array(build(bigDoc()));
    const r = parse(u8.slice().buffer);
    expect(r.n).toBe(1500);
    expect(r.warn).not.toContain('壊れた所');
    const c = DczReader.candidates(u8)[0];
    const data = DczReader.unpack(u8, c, 1 << 24).data;
    expect(dczRepair(data.slice()).fixes).toBe(0);
  });
  test('0 の省略の印が 1 バイト壊れても、後ろの図形を読む (0.3437 までは壊れた所から後ろが描けなかった)', () => {
    const u8 = new Uint8Array(build(bigDoc()));
    const ms = maskPositions(u8);
    let ok = 0, fixed = 0;
    for (const at of [0.3, 0.45, 0.6]) {
      const b = u8.slice();
      const p = ms[Math.floor(ms.length * at)];
      b[p] ^= 0x5a;
      const r = parse(b.buffer);
      if (r.n >= 1500 * 0.9) ok++;
      if (r.warn.includes('壊れた所を')) fixed++;
    }
    expect(fixed).toBeGreaterThanOrEqual(2);
    expect(ok).toBeGreaterThanOrEqual(2);
  });
});
