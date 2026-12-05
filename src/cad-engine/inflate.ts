// 【追加 0.586】W2D の圧縮の展開。形式の決まりは ezdwf (https://github.com/monozukuri-ai/ezdwf、MIT、(c) 2026 neka-nat) で確かめ、
// コードは写さずに書いた。W2D の zlib は形式で決まった辞書を前提にしている。ブラウザーの DecompressionStream は
// 辞書を渡せないので、inflate もここに書く。
import { FormatError, UserError } from '../common/errors';
import { W2D_EXPANDED_BYTES } from '../common/limits';
import { w2dLzHistory, w2dZlibDictionary } from './w2d-dict';   // 【変更 0.1009】0.1008 まではこのファイルにあった

export interface Expanded { bytes: Uint8Array; consumed: number; }

class Out {
  buf: Uint8Array; n: number;
  constructor(prefix: Uint8Array) { this.buf = new Uint8Array(Math.max(65536, prefix.length * 2)); this.buf.set(prefix); this.n = prefix.length; }
  need(k: number) {
    if (this.n + k > W2D_EXPANDED_BYTES) throw new UserError('W2D の展開後の大きさが上限を超えました。');
    if (this.n + k > this.buf.length) { const b = new Uint8Array(Math.max(this.buf.length * 2, this.n + k)); b.set(this.buf.subarray(0, this.n)); this.buf = b; }
  }
}
const broken = () => new FormatError('W2D の圧縮データが壊れています。');
// 【追加 0.594】展開の差し替え口。inflate-wasm が Rust の版を入れる。
// 【変更 0.876】TypeScript の版 (inflateRawTs) を消し、WASM の版だけにした。出力は 0.875 までの TypeScript の版を記録した
// tests/fixtures/inflate-ledger.json と比べる (tests/unit/wasm-compare-inflate.test.ts)。
export type InflateEngine = (input: Uint8Array, start: number, prefix: Uint8Array) => Expanded | null;
let inflateEngine: InflateEngine | null = null;
export function useInflateEngine(f: InflateEngine | null) { inflateEngine = f; }
/** DEFLATE を展開する。prefix は辞書 (距離の参照先)。返すのは prefix を除いた分 */
export function inflateRaw(input: Uint8Array, start: number, prefix: Uint8Array): Expanded {
  if (!inflateEngine) throw new UserError('DWF・DGN の展開に使う部品 (WASM) を読み込めませんでした。');
  const r = inflateEngine(input, start, prefix);
  if (!r) throw new UserError('DWF・DGN の展開に使うメモリが足りません。');
  return r;
}

export function adler32(b: Uint8Array) {
  let x = 1, y = 0;
  for (let i = 0; i < b.length; i++) { x = (x + b[i]) % 65521; y = (y + x) % 65521; }
  return ((y << 16) | x) >>> 0;
}

// ---- 形式で決まった辞書と既定の色表は 0.1009 で cad-engine/w2d-dict.ts へ移した ----

/** zlib の包み。FDICT があれば W2D の辞書を使う */
export function expandZlib(input: Uint8Array, start: number): Expanded {
  if (start + 2 > input.length) throw broken();
  const flg = input[start + 1];
  if ((input[start] & 0x0f) !== 8 || ((input[start] << 8) | flg) % 31) throw new FormatError('W2D の zlib の見出しが正しくありません。');
  let p = start + 2, dict: Uint8Array = new Uint8Array(0);
  if (flg & 0x20) {
    const id = ((input[p] << 24) | (input[p + 1] << 16) | (input[p + 2] << 8) | input[p + 3]) >>> 0;
    if (id !== 0x5cbc15b9) throw new FormatError('W2D の zlib が知らない辞書を求めています。');
    dict = w2dZlibDictionary(); p += 4;
  }
  const r = inflateRaw(input, p, dict);
  return { bytes: r.bytes, consumed: p - start + r.consumed + 4 };   // 末尾の adler32
}

/** 古い DWF の LZ。revision は版の 10 進 (0.55 → 55)。23 以上は辞書を先に置き、参照は末尾から数える */
export function expandLz(input: Uint8Array, start: number, revision: number): Expanded {
  const HIST = 65536, preset = revision >= 23 ? w2dLzHistory() : new Uint8Array(0);
  const out = new Out(preset);
  let p = start;
  for (;;) {
    if (p >= input.length) throw broken();
    const code = input[p++];
    if (code === 0) return { bytes: out.buf.slice(preset.length, out.n), consumed: p - start };
    let lit = code & 0x0f, comp = code >> 4;
    if (lit === 15) { if (p >= input.length) throw broken(); lit += input[p++]; }
    if (p + lit > input.length) throw broken();
    out.need(lit); out.buf.set(input.subarray(p, p + lit), out.n); out.n += lit; p += lit;
    if (!comp) continue;
    const ext = comp === 15;
    comp += 3;
    if (ext) { if (p >= input.length) throw broken(); comp += input[p++]; }
    if (p + 2 > input.length) throw broken();
    const enc = input[p] | (input[p + 1] << 8); p += 2;
    const windowLen = Math.min(out.n, HIST), winStart = out.n - windowLen;
    if (revision >= 23 && enc + 1 > windowLen) throw broken();
    const from = revision >= 23 ? out.n - (enc + 1) : winStart + enc;
    if (from >= out.n) throw broken();
    out.need(comp);
    for (let i = 0; i < comp; i++) { if (from + i >= out.n) throw broken(); out.buf[out.n] = out.buf[from + i]; out.n++; }
  }
}
