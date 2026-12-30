// =================================================================================================
// 【追加 0.1118】ZIP の Deflate64 (圧縮方式 9。PKWARE の「Enhanced Deflating」) の展開。
// Windows のエクスプローラーが 2 GB を超えるフォルダーを ZIP にするときなどに使う。ブラウザーの DecompressionStream は
// Deflate64 を読まないので、ここに書く。決まりは RFC 1951 (Deflate) と、PKWARE の APPNOTE 6.3.10 の 5.5 の違い:
//   ・辺りの窓 (遡れる距離) が 32 KB でなく 64 KB。距離の符号 30・31 を使う (基 32,769・49,153、追加 14 ビット)。
//   ・長さの符号 285 は「258」でなく「3 + 追加 16 ビット」(3〜65,538)。
// ふつうの Deflate (deflate64 = false) も読める (試験で突き合わせる)。外の部品は使わない。
// 【変更 0.1591】展開は rust/kernels (WebAssembly) の inflate64 で行う (0.1118〜0.1590 の TypeScript をそのまま写した。
//   出力・壊れの見分け・consumed は同じ。試験 tests/unit/wasm-kernels-1591.test.ts が TypeScript の版 tests/unit/ref/inflate64-ts.ts と比べる)。
//   1.15 MB の Deflate64 で TypeScript 469 ms → WebAssembly 229 ms (reports/WASM化の再検討2_1541.md)。
//   【変更 0.9951】展開は OSS に換えた: Deflate64 は deflate64 crate (.NET の展開を写したもの、MIT)、Deflate は zlib-rs (Zlib)。
//   deflate64 crate は出力の前を指す距離を誤りにしない (ZIP では後の CRC-32 で壊れと分かる)。上限で止めたときの consumed は決まりが無い。
// =================================================================================================
import { FormatError } from '../errors';
import { takeResult, withKernels } from '../wasm/kernels';

const broken = () => new FormatError('ZIP 書庫の中身 (Deflate64) が壊れているか、途中で切れていて展開できません。');   // Deflate64 の中身が壊れているときの誤り

/*
 * Deflate64 (deflate64 = true) か Deflate を展開する。cap を超えたら、そこで止めて cap バイトまでを返す (呼ぶ側が超えたかを見る)
 * 【追加 0.1301】info を渡すと、最後の塊まで読み終えたとき、使った入力のバイト数を info.consumed に入れる (gzip のメンバーの境目を知るため)
 */
export function inflate64(src: Uint8Array, cap: number, deflate64 = true, info?: { consumed: number }): Uint8Array {
  return withKernels((k, put) => {
    const s = put(src);
    const c = Math.max(0, Math.min(Math.floor(cap), 0xffffffff));   // 部品の数は 32 ビット
    if (k.inflate64(s.ptr, s.len, c, deflate64 ? 1 : 0) !== 0) throw broken();
    if (info) info.consumed = k.consumed() >>> 0;
    return takeResult(k);
  });
}
