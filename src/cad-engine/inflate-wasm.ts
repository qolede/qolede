// 【追加 0.594】inflate の Rust 版 (rust/inflate。npm run wasm で作る) の接続部。C 風の関数とバイト列の受け渡しだけで、wasm-bindgen は使わない。
// 【変更 0.876】TypeScript の版を消し、これだけになった。出力は 0.875 までの TypeScript の版を記録した台帳と比べる
// (tests/fixtures/inflate-ledger.json、tests/unit/wasm-compare-inflate.test.ts)。
// メモリは Worker を閉じるときに一緒に消えるので、伸ばしたまま縮めない。
import { FormatError, UserError } from '../common/errors';
import { W2D_EXPANDED_BYTES } from '../common/limits';
import { Expanded, InflateEngine, useInflateEngine } from './inflate';
import { base64ToBytes } from '../common/base64';   // 【追加 0.1241】

interface InflateExports {
  memory: WebAssembly.Memory;
  reset(): void;
  place(n: number): number;
  out_ptr(): number;
  out_len(): number;
  consumed(): number;
  inflate_raw(input: number, inputLen: number, start: number, prefix: number, prefixLen: number, limit: number): number;
}

export function inflateEngineFrom(x: InflateExports, limit = W2D_EXPANDED_BYTES): InflateEngine {
  return (input, start, prefix) => {
    x.reset();
    // 使うのは start から後ろだけ。start より前は写さない
    const body = input.subarray(Math.min(start, input.length));
    const at = x.place(body.length), pre = x.place(prefix.length);
    if (!at || !pre) return null;
    new Uint8Array(x.memory.buffer).set(body, at);
    new Uint8Array(x.memory.buffer).set(prefix, pre);
    const st = x.inflate_raw(at, body.length, 0, pre, prefix.length, limit);
    if (st === 1) throw new FormatError('W2D の圧縮データが壊れています。');
    if (st === 2) throw new UserError('W2D の展開後の大きさが上限を超えました。');
    if (st !== 0) return null;   // メモリが足りない (inflateRaw が UserError にする)
    const p = x.out_ptr(), r: Expanded = { bytes: new Uint8Array(x.memory.buffer).slice(p, p + x.out_len()), consumed: x.consumed() };
    return r;
  };
}

/** wasm の中身から展開の部品を作る */
export async function inflateEngineFromWasm(wasm: BufferSource) {
  const { instance } = await WebAssembly.instantiate(wasm);
  return inflateEngineFrom(instance.exports as unknown as InflateExports);
}

/** gzip + base64 の pack を展開して差し替える。差し替えたかを返す (【変更 0.604】試験で確かめるため)。
 * 【変更 0.876】読めなくても、ここでは止めない。展開を使わない DWF・DGN もあるので、展開しようとした所 (inflateRaw) で
 * UserError にする。0.875 までは TypeScript の版で読み続けていた */
export async function prepareInflate(pack: string | null | undefined) {
  if (!pack) return false;
  try {
    const gz = base64ToBytes(pack);
    const wasm = await new Response(new Blob([gz]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
    useInflateEngine(await inflateEngineFromWasm(wasm));
    return true;
  } catch (e) {
    console.warn('inflate の WASM を読めませんでした:', e);
    return false;
  }
}
