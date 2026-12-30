// =================================================================================================
// 【追加 0.959】LHA の CRC-16 と -lh5-・-lh6-・-lh7- の展開。0.406 から office-core/jtd-lh5.ts (圧縮した一太郎文書) にあったものを
// 移した (フォルダの中の LZH。common/archive/archive.ts)。辞書 8 KB (lh5)・32 KB (lh6)・64 KB (lh7)、符号表は 3 種類のハフマン符号。
// 表が足りない・余る・展開済みより前を指す・本文が余るものは断る。ほかの分野を読まない。
// 【変更 0.1592】展開と CRC-16 は rust/kernels (WebAssembly) の lh5_decode・lh1_decode・crc16 で行う (0.1591 までの TypeScript を
//   そのまま写した。中身・断る理由とその順は同じ。試験 tests/unit/wasm-kernels-1592.test.ts が tests/unit/ref/lh5-ts.ts と比べる)。
//   8 MB の -lh5- で TypeScript 111 ms → WebAssembly 69 ms (reports/WASM化の再検討2_1541.md)。
// -lh1- (【追加 0.1110】LHarc 1.x の既定の方式) は、奥村晴彦氏の LZHUF と同じ組み方 (lhasa (ISC) の lh1_decoder.c の説明と表で
// 確かめた。コードは写していない)。
// =================================================================================================
import { FormatError } from '../errors';
import { takeResult, withKernels } from '../wasm/kernels';
const defaultFail = (s: string): never => { throw new FormatError('LZH の中身を展開できませんでした (' + s + ')。'); };
// rust/kernels/src/codec/lzh.rs の Why の番号 (1 から) と同じ並び
const REASONS = ['途中で終わっている', '符号の長さ', '符号表が余る', '空の符号表', '符号表が足りない', '符号', '記号の番号',
  '符号の長さの表の数', '0 の並び', '文字の表の数', '空の塊', '展開済みより前を指している', '長さを越える', '塊の残り', '本文が余る', '最後の詰め物'];
const why = (st: number) => REASONS[st - 1] ?? ('番号 ' + st);   // 展開できない訳の字

export function crc16(b: Uint8Array): number {   // LZH の CRC-16
  return withKernels((k, put) => { const d = put(b); return k.crc16(d.ptr, d.len) >>> 0; });
}
// -lh5- の本体 (data) を size バイトに展開する
// opts.np・opts.pbit を渡すと -lh6- (16・5、辞書 32 KB)・-lh7- (17・5、辞書 64 KB) も展開する (違うのは距離の符号表の記号の数と、
// その数を表すビット数だけ)。opts.fail は失敗の例外を作る関数 (既定は「LZH の中身を展開できませんでした (…)」)
export function lh5Decode(data: Uint8Array, size: number, opts: { np?: number; pbit?: number; fail?: (s: string) => never } = {}): Uint8Array {
  const np = opts.np ?? 14, pbit = opts.pbit ?? 4, fail = opts.fail ?? defaultFail;
  const st = withKernels((k, put) => { const d = put(data); const r = k.lh5_decode(d.ptr, d.len, size, np, pbit); return r === 0 ? takeResult(k) : r; });
  return typeof st === 'number' ? fail(why(st)) : st;
}
// -lh1- の本体を size バイトに展開する (辞書 4 KB、最初はすべて空白 0x20、一致の長さ 3〜60、適応型のハフマン符号)
export function lh1Decode(data: Uint8Array, size: number, opts: { fail?: (s: string) => never } = {}): Uint8Array {
  const fail = opts.fail ?? defaultFail;
  const st = withKernels((k, put) => { const d = put(data); const r = k.lh1_decode(d.ptr, d.len, size); return r === 0 ? takeResult(k) : r; });
  return typeof st === 'number' ? fail(why(st)) : st;
}
