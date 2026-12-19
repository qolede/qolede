// =================================================================================================
// 【追加 0.10801】PowerPoint 97-2003 (.ppt・.pps・.pot) の予備の読み取り (自前の Rust/WebAssembly、rust/ppt)。
//
// 作者の決定 (2026-12-19「仕様から自前で書く」): 同梱の @file-viewer/ppt・@web-ppt/core (第三者の JS) の代わりに、Microsoft の公開仕様
// [MS-PPT]・[MS-ODRAW]・[MS-CFB]・[MS-OFFCRYPTO] と 2 つの部品の動き (壊れた所の読み飛ばし方) を読み取って書いた 1 つの読み取りにする。
// 段を踏んで作り、2 つの部品が開けるものを全部開けて絵も見劣りしないと確かめてから切り替える (それまでは試験だけが使う)。
//   段 1 (0.10801): 複合文書・現在の利用者・UserEdit の鎖・持続オブジェクトの表・文書・スライドの一覧・暗号 (RC4 CryptoAPI) → スライドの数と大きさ
// 部品は .ppt を開いたときに初めて展開する (src/vendor/ppt、Brotli)。読み方を直すときは rust/ppt だけを直す。
// =================================================================================================
import pptWasmPack from '../../../vendor/ppt/ppt.wasm.br.b64.txt?pack';
import { unpackGzipBase64 } from '../../../common/base64';

interface PptMod {
  memory: WebAssembly.Memory;
  alloc(n: number): number;
  ppt_open(len: number, pwLen: number): number;
  out_ptr(): number;
  out_len(): number;
}
/** スライド 1 枚 (id: SlidePersistAtom の slideId、persist: 持続オブジェクトの番号、master: SlideAtom の masterIdRef) */
export interface PptSlideRef { id: number; persist: number; master: number; pos: number; len: number }
/** ppt_open の結果。w・h はマスター単位 (576 で 1 インチ、6 で 1 px) */
export type PptOpenResult =
  | { ok: 1; w: number; h: number; mode: string; encrypted: 0 | 1; notes: number; masters: number; slides: PptSlideRef[]; diag: string[] }
  | { ok: 0; err: 'not_cfb' | 'no_stream' | 'no_slides' | 'password' | 'wrong_password' | 'bad_crypt' };

let modP: Promise<PptMod> | null = null;
/** 部品を用意する (初めの 1 回だけ展開する) */
export function pptWasm(): Promise<PptMod> {
  if (!modP) {
    modP = (async () => (await WebAssembly.instantiate(await unpackGzipBase64(await pptWasmPack()), {})).instance.exports as unknown as PptMod)();
    modP.catch(() => { modP = null; });
  }
  return modP;
}
/** .ppt を開く (部品の中に文書を残す。次の段で描くときに使う)。password が無ければ既定の合言葉 (読み取り専用の暗号化) で試す */
export async function pptOpen(buf: ArrayBuffer | Uint8Array, password?: string): Promise<PptOpenResult> {
  const m = await pptWasm();
  const b = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  const pw = password === undefined ? null : new TextEncoder().encode(password);
  const p = m.alloc(b.length + (pw ? pw.length : 0)) >>> 0;
  const mem = new Uint8Array(m.memory.buffer);
  mem.set(b, p);
  if (pw) mem.set(pw, p + b.length);
  try { m.ppt_open(b.length, pw ? pw.length : -1); }
  catch (e) { modP = null; throw e; }   // 部品の中で止まったら、次は起こし直す
  return JSON.parse(new TextDecoder().decode(new Uint8Array(m.memory.buffer, m.out_ptr() >>> 0, m.out_len() >>> 0))) as PptOpenResult;
}
