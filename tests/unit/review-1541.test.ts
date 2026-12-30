// 【追加 0.1541】23 回目のコード全体レビューの直しの試験。
//   R1 展開 (cad-engine/common/inflate-raw): 壊れの見分けを zlib と同じに (NLEN・溢れた/足りない符号の組・使えない記号の数・塊の終わりの無い組)
//   R2 JPEG の予備 (formats/image/jpeg-decode): ハフマンの表の確かめを libjpeg と同じに (全部 1 の符号・DC の記号は 15 (可逆は 16) まで)
import crypto from 'node:crypto';
import { deflateRawSync, inflateRawSync } from 'node:zlib';
import { describe, expect, test } from 'vitest';
import { inflateRaw } from '../../src/cad-engine/common/inflate-raw';
import { decodeJpeg } from '../../src/common/jpeg-decode';

const EMPTY = new Uint8Array(0);
const sha = (b: Uint8Array) => crypto.createHash('sha256').update(b).digest('hex');
const ours = (c: Uint8Array) => { try { return 'ok ' + sha(inflateRaw(c, 0, EMPTY).bytes); } catch { return 'broken'; } };
const zlib = (c: Uint8Array) => { try { return 'ok ' + sha(inflateRawSync(c)); } catch { return 'broken'; } };

/** ビットを下の桁から詰める (DEFLATE の並び) */
class BitW {
  out: number[] = []; acc = 0; n = 0;
  put(v: number, k: number) { for (let i = 0; i < k; i++) { this.acc |= ((v >> i) & 1) << this.n; if (++this.n === 8) { this.out.push(this.acc); this.acc = 0; this.n = 0; } } return this; }
  bytes() { return Uint8Array.from(this.n ? [...this.out, this.acc] : this.out); }
}
/** 動的な塊の見出し (符号の長さの符号の長さ 19 個と、それで符号にした長さの並び)。符号の長さの符号は 18 個を 5 ビット・…の簡単な組にする */
function dynamicHeader(litLens: number[], distLens: number[], clLens?: number[]) {
  // 符号の長さの符号: 0〜15 の記号に長さ 5、16〜18 に 5 (19 個 × 5 ビットは溢れる → 0〜15 だけ 4 ビットの完全な組)
  const cl = clLens || [...Array(16).fill(4), 0, 0, 0];
  const ORDER = [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15];
  const w = new BitW();
  w.put(1, 1).put(2, 2).put(litLens.length - 257, 5).put(distLens.length - 1, 5).put(19 - 4, 4);
  for (const i of ORDER) w.put(cl[i], 3);
  // 符号の長さの符号の正規の符号 (長さ 4 の 16 個なら 記号 = 符号)。ビットは上の桁から書く
  const codes = canonical(cl);
  for (const l of [...litLens, ...distLens]) { const [c, len] = codes[l]; for (let b = len - 1; b >= 0; b--) w.put((c >> b) & 1, 1); }
  return w;
}
function canonical(lens: number[]): Array<[number, number]> {
  const count = new Array(16).fill(0); for (const l of lens) if (l) count[l]++;
  const next = new Array(16).fill(0); let code = 0;
  for (let b = 1; b < 16; b++) { code = (code + count[b - 1 >= 1 ? b - 1 : 0] * (b > 1 ? 1 : 0)) << 1; }
  // 素直に作り直す (RFC 1951 3.2.2)
  code = 0; count[0] = 0;
  for (let b = 1; b < 16; b++) { code = (code + count[b - 1]) << 1; next[b] = code; }
  return lens.map(l => (l ? [next[l]++, l] : [0, 0]) as [number, number]);
}

describe('R1 展開の壊れの見分け (zlib と同じ)', () => {
  test('無圧縮の塊の NLEN が合わなければ壊れている', () => {
    const z = Uint8Array.from(deflateRawSync(Buffer.from('abcdef'), { level: 0 }));
    expect(ours(z)).toBe(zlib(z));
    expect(ours(z)).not.toBe('broken');
    const bad = z.slice(); bad[3] ^= 1;   // NLEN の下の桁
    expect(zlib(bad)).toBe('broken');
    expect(ours(bad)).toBe('broken');
  });
  test('溢れた組・足りない組・使えない記号の数・塊の終わりの無い組', () => {
    const lit = new Array(257).fill(0); lit[65] = 1; lit[256] = 1;   // 'A' と終わりの 2 つ (完全な組)
    const ok = dynamicHeader(lit, [1]).put(0, 1).put(1, 1).bytes();   // 'A' → 終わり
    expect(zlib(ok)).not.toBe('broken');
    expect(ours(ok)).toBe(zlib(ok));
    const over = lit.slice(); over[66] = 1;   // 長さ 1 が 3 つ (溢れる)
    const incomplete = lit.slice(); incomplete[65] = 2;   // 長さ 1 と 2 (足りない、いちばん長いのが 2)
    const noEob = lit.slice(); noEob[256] = 0; noEob[66] = 1;
    const tooMany = [...lit, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];   // 288 個
    for (const [name, b] of [['溢れ', dynamicHeader(over, [1])], ['足りない', dynamicHeader(incomplete, [1])], ['終わり無し', dynamicHeader(noEob, [1])],
      ['記号 288', dynamicHeader(tooMany, [1])], ['距離 31', dynamicHeader(lit, new Array(31).fill(5))]] as const) {
      const u = b.put(0, 8).put(0, 8).bytes();
      expect([name, zlib(u)]).toEqual([name, 'broken']);
      expect([name, ours(u)]).toEqual([name, 'broken']);
    }
    // 符号の長さの符号が足りない組 (0〜15 のうち 15 個だけ長さ 4)
    const cl = [...Array(15).fill(4), 0, 0, 0, 0];
    const u = new BitW().put(1, 1).put(2, 2).put(0, 5).put(0, 5).put(15, 4);
    for (const i of [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15]) u.put(cl[i], 3);
    const b = u.put(0, 16).bytes();
    expect(zlib(b)).toBe('broken');
    expect(ours(b)).toBe('broken');
  });
  test('壊した流れ 2 万回で、展開できるかどうかと中身が zlib と同じ', () => {
    let s = 1541;
    const rnd = (k: number) => (s = (s * 1103515245 + 12345) & 0x7fffffff) % k;
    const src = [Buffer.from('(Layer 1 abc)'.repeat(300)), Buffer.from(Array.from({ length: 5000 }, (_, i) => (i * 7919) % 251))];
    const seeds = src.flatMap(b => [deflateRawSync(b, { level: 0 }), deflateRawSync(b, { level: 9 }), deflateRawSync(b, { strategy: 4 })]);
    let agree = 0;
    for (let t = 0; t < 20000; t++) {
      const c = Uint8Array.from(seeds[t % seeds.length]);
      for (let k = 1 + rnd(3); k > 0; k--) c[rnd(t % 2 ? Math.min(c.length, 60) : c.length)] ^= 1 << rnd(8);
      const a = ours(c), z = zlib(c);
      if (a === z) agree++; else expect([t, a]).toEqual([t, z]);
    }
    expect(agree).toBe(20000);
  });
});

// ---- JPEG: 小さな白黒のベースライン (8×8、1 ブロック) を組み立てる ----
function jpeg(dcCounts: number[], dcVals: number[], sof = 0xC0) {
  const seg = (m: number, body: number[]) => [0xFF, m, (body.length + 2) >> 8, (body.length + 2) & 255, ...body];
  const dqt = seg(0xDB, [0, ...Array(64).fill(1)]);
  const sofB = seg(sof, [8, 0, 8, 0, 8, 1, 1, 0x11, 0]);
  const dht = seg(0xC4, [0x00, ...dcCounts.slice(1, 17), ...dcVals, 0x10, 1, ...Array(15).fill(0), 0x00]);   // AC: 記号 0 (EOB) だけ、1 ビット
  const sos = seg(0xDA, [1, 1, 0x00, 0, 63, 0]);
  return Uint8Array.from([0xFF, 0xD8, ...dqt, ...sofB, ...dht, ...sos, 0x00, 0x00, 0xFF, 0xD9]);
}
const counts = (o: Record<number, number>) => { const c = new Array(17).fill(0); for (const k in o) c[k] = o[k]; return c; };

describe('R2 JPEG のハフマンの表の確かめ (libjpeg と同じ)', () => {
  test('正しい表なら読める', () => {
    const img = decodeJpeg(jpeg(counts({ 2: 1 }), [0]));
    expect([img.width, img.height, img.data[0]]).toEqual([8, 8, 128]);
  });
  test('全部 1 の符号を使う表は壊れている', () => {
    expect(() => decodeJpeg(jpeg(counts({ 1: 2 }), [0, 1]))).toThrow('ハフマンの表が壊れています');   // 0・1 の 2 つ (1 は全部 1)
    expect(() => decodeJpeg(jpeg(counts({ 2: 3 }), [0, 1, 2]))).not.toThrow();                        // 00・01・10 (11 は使わない)
    expect(() => decodeJpeg(jpeg(counts({ 2: 4 }), [0, 1, 2, 3]))).toThrow('ハフマンの表が壊れています');
  });
  test('DC の表の記号は 15 まで (16 以上は壊れている)', () => {
    expect(() => decodeJpeg(jpeg(counts({ 2: 2 }), [0, 15]))).not.toThrow();
    expect(() => decodeJpeg(jpeg(counts({ 2: 2 }), [0, 16]))).toThrow('ハフマンの表が壊れています');
    expect(() => decodeJpeg(jpeg(counts({ 2: 2 }), [0, 200]))).toThrow('ハフマンの表が壊れています');
  });
});
