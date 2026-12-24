// =================================================================================================
// 【追加 0.10011】LAZ (LASzip で圧縮した LAS) の点の記録を広げる部品 rust/laszip (laz 0.14 = laz-rs、Apache-2.0) の受け渡し。
// 0.10010 までは laz-perf 0.0.7 (C++ を Emscripten で WASM にしたもの) を point-read.ts が直に呼んでいた。
// 読み方 (VLR・塊の表・塊の展開) はすべて部品の中。ここはバイト列を置いて呼び、状態の値を例外にするだけ。
// 部品 (インスタンス) は LAZ を 1 つ読むごとに起こす (メモリーは縮まないので、読み終われば捨てる = JS のごみ集めで放される)。
// =================================================================================================
import { FormatError, UserError } from './errors';
import { unpackGzipBase64 } from './base64';
import laszipWasm from '../vendor/laszip/laszip.wasm.br.b64.txt?pack';

interface LaszipExports {   // LAZ の部品の口
  memory: WebAssembly.Memory;
  alloc(n: number): number;
  out_ptr(): number; out_len(): number; table_ptr(): number;
  open(n: number): number;
  rec_len(): number; compressor(): number; variable(): number; chunk_size(): number;
  table(n: number): number;
  chunk(n: number, npts: number): number;
  stream_open(n: number, dataOff: number): number;
  stream_next(npts: number): number;
}

let modPromise: Promise<WebAssembly.Module> | null = null;
function laszipModule(): Promise<WebAssembly.Module> {   // LAZ の部品を組み立てたもの (1 度だけ。失敗したら次に組み立て直す)
  if (!modPromise) {
    modPromise = (async () => WebAssembly.compile(await unpackGzipBase64(await laszipWasm())))();
    modPromise.catch(() => { modPromise = null; });   // 起こせなかったときは覚えず、次の LAZ で起こし直す
  }
  return modPromise;
}

/** 状態の値 (0 = できた、1 = 壊れている、2 = 対応していない作り、3 = メモリーが足りない) を例外にする */
function check(st: number): void {
  if (st === 0) return;
  if (st === 2) throw new UserError('この LAZ の圧縮の作りには対応していません');
  if (st === 3) throw new UserError('メモリが足りません');
  throw new FormatError('LAZ の圧縮データが壊れているか、途中で切れています');
}

/** 塊の表の 1 件 (点の数とバイト数) */
export interface LazChunk { points: number; bytes: number }

/** LAZ 1 つ分の展開の部品 */
export class Laszip {
  private readonly k: LaszipExports;
  private constructor(k: LaszipExports) { this.k = k; }
  /** laszip の VLR (user "laszip encoded"・id 22204 の中身) から部品を起こす */
  static async open(vlr: Uint8Array): Promise<Laszip> {
    const k = (await WebAssembly.instantiate(await laszipModule(), {})).exports as unknown as LaszipExports;
    const z = new Laszip(k);
    z.put(vlr);
    check(k.open(vlr.length));
    return z;
  }
  private put(b: Uint8Array): void {   // バイト列を部品に渡す
    const p = this.k.alloc(b.length) >>> 0;
    if (!p && b.length) throw new UserError('メモリが足りません');
    new Uint8Array(this.k.memory.buffer, p, b.length).set(b);
  }
  /** 点の記録 1 つのバイト数 */
  get recLen(): number { return this.k.rec_len(); }
  /** 圧縮の作り: 1 = 点ごと (塊なし)、2 = 点ごとで塊に分ける、3 = 層ごと (点形式 6〜10) */
  get compressor(): number { return this.k.compressor(); }
  /** 塊の表を読む (表の位置からのバイト列)。決まった大きさの塊なら点の数は VLR の塊の大きさ */
  table(b: Uint8Array): LazChunk[] {
    this.put(b);
    const n = this.k.table(b.length);
    if (n < 0) check(-n);
    const f = new Float64Array(this.k.memory.buffer, this.k.table_ptr() >>> 0, n * 2);
    const out: LazChunk[] = [];
    for (let i = 0; i < n; i++) out.push({ points: f[2 * i], bytes: f[2 * i + 1] });
    return out;
  }
  /** 塊 1 つ (塊の表の 1 件、または COPC の節) を npts 個の記録に広げる。結果は写したバイト列 */
  chunk(b: Uint8Array, npts: number): Uint8Array<ArrayBuffer> {
    this.put(b);
    check(this.k.chunk(b.length, npts));
    return this.out();
  }
  /** 塊の表の無い LAZ: ファイル全体を置き、点の記録の始まり dataOff から順に広げる用意をする。置いた所に書く関数を返すので、呼んだ側が少しずつ書き込んでから start を呼ぶ */
  wholeFile(size: number): { write(at: number, b: Uint8Array): void; start(dataOff: number): void } {
    const p = this.k.alloc(size) >>> 0;
    if (!p && size) throw new UserError('メモリが足りません');
    return {
      write: (at, b) => new Uint8Array(this.k.memory.buffer, p + at, b.length).set(b),   // メモリーが増えると buffer が作り直されるので、そのつど取り直す
      start: (dataOff) => check(this.k.stream_open(size, dataOff)),
    };
  }
  /** wholeFile の続きから npts 個の記録を広げる */
  next(npts: number): Uint8Array<ArrayBuffer> {
    check(this.k.stream_next(npts));
    return this.out();
  }
  private out(): Uint8Array<ArrayBuffer> {   // 部品の出したバイト列 (写し)
    return new Uint8Array(this.k.memory.buffer, this.k.out_ptr() >>> 0, this.k.out_len() >>> 0).slice();
  }
}
