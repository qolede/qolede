// 【追加 0.1611】24 回目のコード全体レビュー。計算の芯 (rust/kernels) が壊れた入力で止まらない (WebAssembly の trap =
// 「ビューワの不具合かもしれません」にならず、FormatError か UserError になる) ことを、印の長さを 0〜20 に変えたもの・
// 途中で切ったもの・1 バイトを変えたもので確かめる。0.1601 の JPEG の予備は 3 つの形で止まっていた (R1)。
import { describe, expect, test } from 'vitest';
import zlib from 'node:zlib';
import fs from 'node:fs';
import { decodeJpeg } from '../../src/common/jpeg-decode';
import { inflateRaw } from '../../src/cad-engine/common/inflate-raw';
import { inflate64 } from '../../src/common/archive/inflate64';
import { lh1Decode, lh5Decode } from '../../src/common/archive/lh5';
import { JwcReader } from '../../src/cad-engine/jww/jwc';
import { FormatError, UserError } from '../../src/common/errors';
import { makeJwc } from './jwc-make';
// @ts-expect-error 型の無い .mjs
import { lh1Encode, lhEncode } from '../fixtures/lzh-make.mjs';
import { JwcReader as JwcRef } from './ref/jwc-9902-ts';   // 【変更 0.9942】見出し・記録・用紙の mm の中身は 0.9941 の読みで確かめる (本体は jwc_doc.rs)

/** 例外の種類 (できたら 'ok')。FormatError・UserError でない例外はその名前と文 */
const kind = (f: () => unknown) => {
  try { f(); return 'ok'; } catch (e) { return e instanceof FormatError || e instanceof UserError ? 'file' : (e as Error).constructor.name + ': ' + (e as Error).message; }
};
/** 途中で切ったもの・各バイトを 0・1・0x7F・0x80・0xFE・0xFF にしたもの */
function* variants(b: Uint8Array) {
  for (let n = 0; n <= b.length; n++) yield b.subarray(0, n);
  for (let p = 0; p < b.length; p++) for (const v of [0, 1, 0x7f, 0x80, 0xfe, 0xff]) { const c = b.slice(); c[p] = v; yield c; }
}
const seg = (m: number, body: number[]) => [0xFF, m, (body.length + 2) >> 8, (body.length + 2) & 255, ...body];
/** 8×8 の白黒の順次 JPEG (SOF0)。dcTable = false なら DC のハフマンの表を置かない (AC の表は置く)。ah = 走査の Ah */
function baseline(dcTable = true, ah = 0) {
  const q = seg(0xDB, [0, ...new Array(64).fill(1)]);
  const sof = seg(0xC0, [8, 0, 8, 0, 8, 1, 1, 0x11, 0]);
  // DC: 長さ 1 の符号 1 つ (記号 0)。AC: 長さ 1 の符号 1 つ (記号 0 = EOB)
  const dc = seg(0xC4, [0x00, 1, ...new Array(15).fill(0), 0]);
  const ac = seg(0xC4, [0x10, 1, ...new Array(15).fill(0), 0]);
  const sos = seg(0xDA, [1, 1, 0x00, 0, 63, (ah << 4) | 0]);
  return new Uint8Array([0xFF, 0xD8, ...q, ...sof, ...(dcTable ? dc : []), ...ac, ...sos, 0x00, 0xFF, 0xD9]);
}

describe('R1 JPEG の予備が壊れた見出しで止まらない', () => {
  test('長さ 2 の SOF・走査の見出しでファイルが終わる', () => {
    expect(() => decodeJpeg(new Uint8Array([0xFF, 0xD8, 0xFF, 0xC0, 0, 2]))).toThrow('SOF が短すぎます');
    expect(() => decodeJpeg(new Uint8Array([0xFF, 0xD8, 0xFF, 0xC0, 0, 7, 8, 0, 8, 0, 8]))).toThrow('SOF が短すぎます');
    const b = baseline();
    const at = b.indexOf(0xDA) - 1;
    expect(() => decodeJpeg(new Uint8Array([...b.subarray(0, at), 0xFF, 0xDA, 0, 2]))).toThrow('走査の見出しが壊れています');
  });
  test('順次の JPEG で Ah が 0 でなく、ハフマンの表が無い', () => {
    expect(decodeJpeg(baseline()).width).toBe(8);
    expect(decodeJpeg(baseline(true, 1)).width).toBe(8);   // Ah は順次では見ない (libjpeg も知らせだけ)
    // 走査の中の壊れは、ほかの壊れと同じく「途中から壊れています」の知らせ (0.1601 までは Ah が 0 でないと DC の表の有無を見ず、止まった)
    for (const ah of [0, 1]) expect(decodeJpeg(baseline(false, ah)).warnings.join()).toContain('ハフマンの表がありません');
  });
  test('印の長さを 0〜20 に変えたもの・切ったもの・1 バイト変えたもので止まらない', () => {
    const bad = new Set<string>();
    for (const b of [baseline(), baseline(true, 1)]) {
      for (const c of variants(b)) { const k = kind(() => decodeJpeg(c, 1e6)); if (k !== 'ok' && k !== 'file') bad.add(k); }
      for (let p = 2; p + 3 < b.length; p++) {
        if (b[p] !== 0xFF || b[p + 1] < 0xC0 || b[p + 1] === 0xFF || (b[p + 1] >= 0xD0 && b[p + 1] <= 0xD9)) continue;
        for (let len = 0; len <= 20; len++) {
          const c = b.slice(); c[p + 2] = len >> 8; c[p + 3] = len & 255;
          for (const d of [c, c.subarray(0, Math.min(c.length, p + 2 + len))]) { const k = kind(() => decodeJpeg(d, 1e6)); if (k !== 'ok' && k !== 'file') bad.add(k); }
        }
      }
    }
    expect([...bad]).toEqual([]);
  });
});

describe('R2 ほかの計算の芯も壊れた入力で止まらない', () => {
  const txt = new TextEncoder().encode(Array.from({ length: 120 }, (_, i) => 'No.' + i + ' ' + (i * 37 % 101)).join('\n'));
  const check = (b: Uint8Array, f: (c: Uint8Array) => unknown) => { const bad = new Set<string>(); for (const c of variants(b)) { const k = kind(() => f(c)); if (k !== 'ok' && k !== 'file') bad.add(k); } return [...bad]; };
  test('inflate (W2D・DGN)・Deflate64・gzip の予備', () => {
    for (const z of [zlib.deflateRawSync(txt), zlib.deflateRawSync(txt, { strategy: zlib.constants.Z_FIXED }), zlib.deflateRawSync(txt.subarray(0, 200), { level: 0 })]) {
      expect(check(z, c => inflateRaw(c, 0, new Uint8Array(0), 1e6))).toEqual([]);
      expect(check(z, c => inflate64(c, 1e6, true))).toEqual([]);
      expect(check(z, c => inflate64(c, 1e6, false))).toEqual([]);
    }
  });
  test('LZH (-lh1-・-lh5-〜-lh7-)', () => {
    const P: Record<number, [number, number]> = { 5: [14, 4], 6: [16, 5], 7: [17, 5] };
    for (const m of [5, 6, 7]) expect(check(lhEncode(txt, m), c => lh5Decode(c, txt.length, { np: P[m][0], pbit: P[m][1] }))).toEqual([]);
    expect(check(lh1Encode(txt, true), c => lh1Decode(c, txt.length))).toEqual([]);
  });
  test('JWC (組み立てたもの・見本)', () => {
    const read = (c: Uint8Array) => JwcRef.readRecords(c, JwcRef.readHeader(c));
    expect(check(makeJwc(), read)).toEqual([]);
    const f = 'tests/fixtures/cgts/jww/q070.jwc';
    if (fs.existsSync(f)) expect(check(new Uint8Array(fs.readFileSync(f)), read)).toEqual([]);
  }, 120000);
});
