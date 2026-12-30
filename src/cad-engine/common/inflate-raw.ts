// =================================================================================================
// 【追加 0.1491】DWF の W2D と DGN V8 の展開 (inflate)。今は rust/kernels の inflate_raw を呼ぶ (下の【変更 0.1591】)。0.1491 からは TypeScript で行っていた。0.594〜0.1490 は rust/inflate を WebAssembly にしたもの。
// 辞書 (距離の参照先) を渡せるのが要点で、ブラウザーの DecompressionStream では代わりにならない。
// 動きは rust/inflate (0.1490 まで) と同じにした。壊れた入力で例外になる所・展開後の上限の数え方 (辞書を含む)・
// 使った入力のバイト数 (consumed) も同じ。試験 tests/unit/inflate-raw.test.ts は、0.1490 の WASM の出力を記録した台帳と比べる。
//   ・符号の表は、長さの組が溢れていない (oversubscribed でない) ときだけ 10 ビットの早引きの表を作る。溢れているときと
//     10 ビットより長い符号は、1 ビットずつたどる (RFC 1951 の正規の符号の引き方。Rust の版と同じ)。
//   ・先読みしたバイトは、終わりに返す (consumed は、実際に使ったビットを含むバイトまで)。
// 【変更 0.1541】壊れの見分けを zlib (inflate_table・inflate.c) と同じにした (23 回目のレビュー R1。13 回目の 1152 X1 の見直し):
//   ・無圧縮の塊の長さの補数 (NLEN) が LEN と合わなければ壊れている。文字・長さの記号が 286 個・距離の記号が 30 個を超える組、
//     塊の終わり (256) の符号が無い組も壊れている。
//   ・符号の長さの組が溢れている (oversubscribed) なら壊れている。足りない (incomplete) 組は、符号の長さの符号では壊れている。
//     文字・長さと距離の符号では、いちばん長い符号が 1 ビット (符号が 1 つだけ) のときだけ受け取る。
//   0.1540 までは Rust の版と同じく受け取って展開を続け、zlib が「壊れている」とするものの一部 (でたらめな入力の 3 万回に 18 回) で、
//   中身のちがう結果を返していた。正しい流れの結果は変わらない (固定の符号の表は、この確かめをしない)。
// 【変更 0.1591】展開は rust/kernels (WebAssembly) の inflate_raw で行う (0.1491〜0.1590 の TypeScript をそのまま写した。
//   出力・壊れの見分け・consumed・上限の数え方は同じ。試験 tests/unit/wasm-kernels-1591.test.ts が TypeScript の版
//   tests/unit/ref/inflate-raw-ts.ts と比べる)。作者の基準「速さが同程度以上なら WebAssembly」で戻した (W2D で 272 → 229 ms)。
// 【変更 0.9951】展開そのものは OSS の zlib-rs (zlib を Rust に移したもの) に換えた (rust/kernels/src/inflate.rs)。結果は前と同じ。
// =================================================================================================
import { FormatError, UserError } from '../../common/errors';
import { W2D_EXPANDED_BYTES } from '../../common/limits';
import { takeResult, withKernels } from '../../common/wasm/kernels';

export interface Expanded { bytes: Uint8Array; consumed: number; }   // 展開した中身と、読んだ長さ

const broken = () => new FormatError('W2D の圧縮データが壊れています。');   // 圧縮データが壊れているときの誤り
const tooBig = () => new UserError('W2D の展開後の大きさが上限を超えました。');   // 展開後が大きすぎるときの誤り

/* DEFLATE を展開する。prefix は辞書 (距離の参照先)。返すのは prefix を除いた分。limit は辞書を含めた出力の上限 */
export function inflateRaw(input: Uint8Array, start: number, prefix: Uint8Array, limit = W2D_EXPANDED_BYTES): Expanded {
  return withKernels((k, put) => {
    const i = put(input), d = put(prefix);
    const st = k.inflate_raw(i.ptr, i.len, Math.max(0, Math.min(start, input.length)), d.ptr, d.len, Math.max(0, Math.min(Math.floor(limit), 0xffffffff)));
    if (st === 1) throw broken();
    if (st === 2) throw tooBig();
    const consumed = k.consumed() >>> 0;
    return { bytes: takeResult(k), consumed };
  });
}
