// @vitest-environment happy-dom
// 【追加 0.986】WASM 化の検討 (reports/WASM化の検討_0976.md) の勧めを TypeScript で直した所の試験。
//   ・common/num-text: 部分文字列を作らずに読む数が Number と 1 ビットも違わない
//   ・formats/points/point-read の文字の点群: バイト列のまま分けた欄が、文字にして line.trim() を split したときと同じ。読んだ点も同じ
//   ・tiff-decoder の CCITT: 行ごとに返す絵へ直に書いても、原寸の絵・間引いた絵 (原寸を k 画素ごとに拾ったもの) が変わらない
import { describe, expect, test } from 'vitest';
import { fastDecimal, numberAt } from '../../src/common/num-text';
import { fastDecimalBytes, numberAtBytes } from './ref/num-text-ts';   // 【変更 0.1597】バイト列の版は rust/kernels に移した (TypeScript の版を試す)
import { PointRead, splitQuoted } from '../../src/app/formats/points/point-read';
import { textFieldRange, textFields } from './ref/text-fields-ts';   // 【変更 0.1597】
import { TiffDecoder } from '../../src/tiff/tiff-decoder';

let seed = 986;
const rnd = (k: number) => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) % k);
const pick = <T>(a: T[]) => a[rnd(a.length)];
const ascii = (s: string) => Uint8Array.from(s, c => c.charCodeAt(0));
const EDGE = ['0', '-0', '+0', '1', '-2.5', '+3.', '.5', '-.5', '1e3', '2E-2', '1e+22', '1e23', '1e-22', '1e-23', '123456789012345', '1234567890123456',
  '0.000000000000001', '9007199254740993', '1.7976931348623157e308', '4.9e-324', '3e400', '0x10', 'Infinity', '-Infinity', 'NaN', '', '.', '+', '-', 'e5',
  '1e', '1e+', '1.2.3', '--1', '12abc', '1_0', '00000000000000000001', '0.1', '0.2', '0.30000000000000004', '99999999999999.9', '1e00005', '7E0'];

describe('数の読み (num-text)', () => {
  test('決まった数', () => {
    for (const s of EDGE) {
      expect(Object.is(numberAt(s, 0, s.length), Number(s)), s).toBe(true);
      if (s) expect(Object.is(numberAtBytes(ascii(s), 0, s.length), Number(s)), s).toBe(true);
    }
    expect(fastDecimal('1234567890123456', 0, 16)).toBeNaN();   // 16 桁は速い道で読まない
    expect(fastDecimalBytes(ascii('1e23'), 0, 4)).toBeNaN();      // 10^23 は double で正確でない
    expect(numberAt('x 12.5 y', 2, 6)).toBe(12.5);               // 途中の位置
  });
  test('でたらめな 10 進の数 20 万件', () => {
    for (let i = 0; i < 200000; i++) {
      const d = (n: number) => Array.from({ length: n }, () => rnd(10)).join('');
      let s = pick(['', '', '-', '+']) + d(rnd(10)) + (rnd(3) ? '.' + d(rnd(10)) : '');
      if (!rnd(5)) s += pick(['e', 'E']) + pick(['', '-', '+']) + rnd(40);
      expect(Object.is(numberAt(s, 0, s.length), Number(s)), s).toBe(true);
      if (s) expect(Object.is(numberAtBytes(ascii(s), 0, s.length), Number(s)), s).toBe(true);
    }
  });
});

describe('文字の点群の欄 (textFields)', () => {
  const FIELD = ['1', '-2.5', '', ' ', '3e2', '+.5', '1.2.3', '--', '65535', '7 '];
  test.each([[' ', -1], ['\t', 9], [',', 44], [';', 59]])('区切り %j: line.trim() を split したときと同じ欄', (d, code) => {
    for (let r = 0; r < 3000; r++) {
      const n = 1 + rnd(8);
      let line = Array.from({ length: n }, () => pick(FIELD)).join(code < 0 ? pick([' ', '  ', '\t', ' \t ']) : d);
      if (!rnd(4)) line = pick([' ', '\t', '  ', '\r']) + line + pick([' ', '\t', '\r', d, d + ' \t', '']);
      const want = code < 0 ? line.trim().split(/\s+/) : line.trim().split(d);
      const u = ascii('#' + line + '#');
      const nf = textFields(u, 1, u.length - 1, code);
      expect(nf, JSON.stringify(line)).toBe(want.length);
      // 欄の中身は前後の空白を除いたもの (Number と空欄の判定はどちらも前後の空白を見ない)
      for (const [i, w] of want.entries()) { const [a, b] = textFieldRange(i); expect(String.fromCharCode(...u.subarray(a, b)), JSON.stringify(line)).toBe(w.trim()); }
    }
  });
  test('数・空白・区切り以外の文字がある行は 0 (今までの読み方に回す)', () => {
    for (const l of ['1,2,"3"', '1　2　3', 'Infinity 1 2', 'a,1,2', '1,2,3 # x', '﻿1 2 3']) {
      const u = new TextEncoder().encode(l);
      expect(textFields(u, 0, u.length, l.includes(',') ? 44 : -1), l).toBe(0);
    }
  });
});
describe('文字の点群の読み (PointRead)', () => {
  /** 0.985 までの読み方 (行を split・Number) で x y z だけを取った答え */
  function before(text: string, delim: string | RegExp, skip: number) {
    const lines = text.replace(/^﻿/, '').split(/\r\n|\n/).slice(skip);
    const pts: number[] = []; let bad = 0;
    for (const raw of lines) {
      if (raw === '' || raw === '\r') continue;
      const l = raw.trim(), t = typeof delim === 'string' && l.includes('"') ? splitQuoted(l, delim) : l.split(delim);   // 0.769 から引用符の欄も読む
      if ([0, 1, 2].some(q => t[q] === undefined || t[q].trim() === '')) { bad++; continue; }
      const v = [Number(t[0]), Number(t[1]), Number(t[2])];
      if (!v.every(Number.isFinite)) { bad++; continue; }
      pts.push(...v);
    }
    return { pts, bad };
  }
  test.each([[' ', /\s+/], [',', ','], ['\t', '\t']] as const)('区切り %j: 0.985 までと同じ点', async (d, re) => {
    for (let r = 0; r < 40; r++) {
      const lines = ['1' + d + '2' + d + '3'];
      for (let i = 0; i < 300; i++) {
        const f = () => rnd(10) ? (rnd(200000) / 100 - 1000).toFixed(rnd(5)) : pick(['', 'Infinity', '1e400', '1.2.3', '١', '0x1f', '"5"', '-0', '1e-5']);
        let l = [f(), f(), f()].join(d);
        if (!rnd(15)) l = pick(['  ', '\t']) + l + pick([' ', '\t', d]);
        if (!rnd(40)) l = '';
        lines.push(l);
      }
      const text = (rnd(4) ? '' : '﻿') + lines.join(rnd(2) ? '\n' : '\r\n') + (rnd(2) ? '\n' : '');
      const ps: any = await PointRead.read(new File([text], 'p.' + (d === ',' ? 'csv' : 'xyz')));
      const want = before(text, re, 0);
      expect(ps.n).toBe(want.pts.length / 3);
      expect(ps.notes.join('')).toBe(want.bad ? want.bad.toLocaleString() + ' 行は数として読めず、飛ばしました' : '');
      for (let c = 0; c < 3; c++) {
        const v = want.pts.filter((_, i) => i % 3 === c);
        expect([ps.min[c], ps.max[c]]).toEqual([Math.min(...v), Math.max(...v)]);
      }
    }
  });
});

// ---- CCITT G4 の TIFF を作る (水平モードだけ。白の長さは 64 の重ね + 終わりの符号、黒は 0〜7) ----
const WT = ['00110101', '000111', '0111', '1000', '1011', '1100', '1110', '1111', '10011', '10100', '00111', '01000', '001000', '000011', '110100', '110101', '101010', '101011', '0100111', '0001100', '0001000', '0010111', '0000011', '0000100', '0101000', '0101011', '0010011', '0100100', '0011000', '00000010', '00000011', '00011010', '00011011', '00010010', '00010011', '00010100', '00010101', '00010110', '00010111', '00101000', '00101001', '00101010', '00101011', '00101100', '00101101', '00000100', '00000101', '00001010', '00001011', '01010010', '01010011', '01010100', '01010101', '00100100', '00100101', '01011000', '01011001', '01011010', '01011011', '01001010', '01001011', '00110010', '00110011', '00110100'];
const BT = ['0000110111', '010', '11', '10', '011', '0011', '0010', '00011'];
const white = (r: number) => { let s = ''; for (; r >= 64; r -= 64) s += '11011'; return s + WT[r]; };
/** 1 画素 1 バイト (1 = 黒) の絵の x0..x0+w、y0..y0+h を G4 にする */
function g4(px: Uint8Array, W: number, x0: number, y0: number, w: number, h: number) {
  let bits = '';
  for (let y = y0; y < y0 + h; y++) {
    let x = 0;
    while (x < w) {
      let a = 0; while (x + a < w && !px[y * W + x0 + x + a]) a++;
      let b = 0; while (x + a + b < w && px[y * W + x0 + x + a + b]) b++;
      bits += '001' + white(a) + BT[b];
      x += a + b;
    }
  }
  return Uint8Array.from({ length: Math.ceil(bits.length / 8) }, (_, i) => parseInt(bits.slice(i * 8, i * 8 + 8).padEnd(8, '0'), 2));
}
/** 白黒の絵 (黒の長さは 1〜7) */
function picture(W: number, H: number) {
  const px = new Uint8Array(W * H);
  for (let y = 0; y < H; y++) for (let x = rnd(30); x < W; x += 2 + rnd(rnd(3) ? 20 : 200)) { const b = 1 + rnd(7); for (let k = 0; k < b && x + k < W; k++) px[y * W + x + k] = 1; x += b; }
  return px;
}
/** リトルエンディアンの TIFF (1 ページ)。blocks は ストリップ・タイルの G4 */
function tiff(W: number, H: number, tags: [number, number, number[]][], blocks: Uint8Array[], offTag: number, cntTag: number) {
  const all: [number, number, number[]][] = [[256, 4, [W]], [257, 4, [H]], [258, 3, [1]], [259, 3, [4]], [277, 3, [1]], ...tags,
    [offTag, 4, blocks.map(() => 0)], [cntTag, 4, blocks.map(b => b.length)]].sort((a, b) => a[0] - b[0]) as any;
  const ifdLen = 2 + all.length * 12 + 4;
  let extra = 8 + ifdLen;
  const extras: [number, number[], number][] = [];
  for (const t of all) if (t[2].length * (t[1] === 3 ? 2 : 4) > 4) { extras.push([extra, t[2], t[1]]); extra += t[2].length * (t[1] === 3 ? 2 : 4); }
  let at = extra; const offs = blocks.map(b => { const o = at; at += b.length; return o; });
  for (const t of all) if (t[0] === offTag) t[2] = offs;
  const u = new Uint8Array(at), dv = new DataView(u.buffer);
  u.set([0x49, 0x49, 42, 0]); dv.setUint32(4, 8, true); dv.setUint16(8, all.length, true);
  let e = 0;
  all.forEach((t, i) => {
    const p = 10 + i * 12, sz = t[1] === 3 ? 2 : 4;
    dv.setUint16(p, t[0], true); dv.setUint16(p + 2, t[1], true); dv.setUint32(p + 4, t[2].length, true);
    const put = (q: number, v: number[]) => v.forEach((x, k) => sz === 2 ? dv.setUint16(q + k * 2, x, true) : dv.setUint32(q + k * 4, x, true));
    if (t[2].length * sz <= 4) put(p + 8, t[2]);
    else { const x = extras[e++]; dv.setUint32(p + 8, x[0], true); put(x[0], t[2]); }
  });
  let q = extra; for (const b of blocks) { u.set(b, q); q += b.length; }
  return u.buffer;
}
describe('白黒 CCITT の展開 (行ごとに直に書く)', () => {
  const W = 333, H = 211, px = picture(W, H);
  const strips = (rps: number, pm: number) => tiff(W, H, [[262, 3, [pm]], [278, 3, [rps]]],
    Array.from({ length: Math.ceil(H / rps) }, (_, i) => g4(px, W, 0, i * rps, W, Math.min(rps, H - i * rps))), 273, 279);
  const tiles = (tw: number, th: number) => {
    // タイルは絵の外も含めて G4 にする (外は白)
    const TW = Math.ceil(W / tw) * tw, TH = Math.ceil(H / th) * th, big = new Uint8Array(TW * TH);
    for (let y = 0; y < H; y++) big.set(px.subarray(y * W, y * W + W), y * TW);
    const bl: Uint8Array[] = [];
    for (let ty = 0; ty < TH; ty += th) for (let tx = 0; tx < TW; tx += tw) bl.push(g4(big, TW, tx, ty, tw, th));
    return tiff(W, H, [[262, 3, [0]], [322, 3, [tw]], [323, 3, [th]]], bl, 324, 325);
  };
  const shown = (r: { rgba: Uint8Array }, i: number) => r.rgba[i * 4];
  test.each([[1], [7], [64], [211]])('ストリップ %i 行: 原寸の絵が元の絵と同じ (WhiteIsZero)', async rps => {
    const r = await TiffDecoder.decode(strips(rps, 0), 0);
    expect([r.width, r.height]).toEqual([W, H]);
    for (let i = 0; i < W * H; i++) if (shown(r, i) !== (px[i] ? 0 : 255)) throw new Error('画素 ' + i);
  });
  test('BlackIsZero は白黒が逆になる', async () => {
    const r = await TiffDecoder.decode(strips(16, 1), 0);
    for (let i = 0; i < W * H; i++) if (shown(r, i) !== (px[i] ? 255 : 0)) throw new Error('画素 ' + i);
  });
  test.each([[32, 32], [64, 16]])('タイル %i×%i (端のタイルは絵の外を捨てる)', async (tw, th) => {
    const r = await TiffDecoder.decode(tiles(tw, th), 0);
    for (let i = 0; i < W * H; i++) if (shown(r, i) !== (px[i] ? 0 : 255)) throw new Error('画素 ' + i);
  });
  test.each([[2], [3], [5]])('間引く (%i 画素ごと) と、原寸の絵を k 画素ごとに拾ったものと同じ', async k => {
    for (const buf of [strips(7, 0), strips(211, 0), tiles(32, 32), tiles(64, 16)]) {
      const full = await TiffDecoder.decode(buf, 0);
      const red = await TiffDecoder.decode(buf, 0, { maxOut: Math.floor(W * H / (k * k)) });
      const kk = red.info.reducedBy;
      expect(kk).toBeGreaterThan(1);
      for (let y = 0; y < red.height; y++) for (let x = 0; x < red.width; x++) {
        if (red.rgba[(y * red.width + x) * 4] !== full.rgba[((y * kk) * W + x * kk) * 4]) throw new Error(k + ' ' + x + ',' + y);
      }
    }
  });
  test('途中で切れた G4: 読めた行までは同じで、残りは白', async () => {
    const body = g4(px, W, 0, 0, W, H);
    const cut = body.subarray(0, Math.floor(body.length / 3));
    const r = await TiffDecoder.decode(tiff(W, H, [[262, 3, [0]], [278, 3, [H]]], [cut], 273, 279), 0);
    let firstDiff = -1;
    for (let i = 0; i < W * H; i++) if (shown(r, i) !== (px[i] ? 0 : 255)) { firstDiff = i; break; }
    expect(firstDiff).toBeGreaterThan(W * 10);
    const lastRow = Math.floor(firstDiff / W) + 1;
    for (let i = (lastRow + 1) * W; i < W * H; i++) if (shown(r, i) !== 255) throw new Error('白でない ' + i);
  });
});
