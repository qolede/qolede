// =================================================================================================
// 【追加 0.2161】JPEG XL の部品 (rust/jxl の wasm) で 1 枚を復号する所。本体 (jxl-jxr.ts) と Worker (jxl-worker.ts) が分け合う。
// 0.2141 までは jxl-jxr.ts の decodeJxl の中身で、本体のスレッドだけで動いていた (45 回目のレビュー: JPEG XL の多いフォルダで、
// PC の Edge の本体の CPU 11.5 秒のうち 9.3 秒が復号で、画面が最長 2.4 秒止まった)。中身 (知らせの文・上限・灰色と透明の見分け) は同じ。
// DOM・同梱の部品の読み込みを使わない (Worker の中でも動く)。
// =================================================================================================
import { errorDetail, FormatError, UserError } from './errors';
import { JXL_WORK_BYTES } from './limits';

/** rust/jxl/src/lib.rs の関数 (wasm-bindgen は使わない)。【変更 0.1018】 */
export interface JxlMod {
  memory: WebAssembly.Memory;
  alloc(n: number): number;
  decode(ptr: number, n: number, limit: number): number;
  decode_raw?(ptr: number, n: number, limit: number): number;   // 【追加 0.8521】色を変えずに読む (TIFF の JPEG XL 圧縮)
  release(): void;
  out_ptr(): number; out_len(): number; out_width(): number; out_height(): number;
  err_ptr(): number; err_len(): number;
}
/** 復号した 8 ビットの RGBA */
export interface JxImage {
  width: number;
  height: number;
  rgba: Uint8ClampedArray;   // width × height × 4
  alpha: boolean;            // 不透明でない画素がある
  gray: boolean;             // R = G = B だけ (BMP を 8 ビットの灰色にできる)
}
/** 部品の中で止まった (panic・メモリー不足の trap)。呼んだ側は部品を捨てて、次は起こし直す */
export class JxlTrap extends FormatError {}

// JPEG XL の WebAssembly で画素を読み、RGBA と大きさを返す (落ちたら JxlTrap)
// 【変更 0.8521】raw = true は sRGB に直さず元の色空間のまま 8 ビットにする (TIFF の JPEG XL 圧縮。値はデータの値で、GDAL (libjxl) も直さない)
export function jxlDecodeWith(m: JxlMod, u8: Uint8Array, raw = false): JxImage {
  let st: number;
  try {
    const p = m.alloc(u8.length) >>> 0;
    if (!p) throw new UserError('JPEG XL を読むメモリーが足りません。');
    new Uint8Array(m.memory.buffer).set(u8, p);
    st = raw && m.decode_raw ? m.decode_raw(p, u8.length, JXL_WORK_BYTES) : m.decode(p, u8.length, JXL_WORK_BYTES);   // 入力の置き場は decode が手放す
  } catch (e: any) {
    if (e instanceof UserError) throw e;
    throw new JxlTrap('JPEG XL を復号できません (' + errorDetail(e, 120) + ')。');
  }
  const mem = () => new Uint8Array(m.memory.buffer);   // 復号でメモリーが増えると buffer は作り直されるので、呼んだ後に引く
  if (st !== 0) {
    const why = new TextDecoder().decode(mem().slice(m.err_ptr() >>> 0, (m.err_ptr() >>> 0) + m.err_len())).slice(0, 120);
    m.release();
    if (st === 2) throw new UserError('JPEG XL の復号に使うメモリーが上限を超えました (' + why + ')。');
    throw new FormatError('JPEG XL を復号できません (壊れているか、対応していない作りです' + (why ? '。' + why : '') + ')。');
  }
  const w = m.out_width(), h = m.out_height(), at = m.out_ptr() >>> 0;
  const rgba = new Uint8ClampedArray(mem().slice(at, at + m.out_len()).buffer);
  m.release();
  if (rgba.length !== w * h * 4) throw new FormatError('JPEG XL を復号できません (画素の数が合いません)。');
  let alpha = false, gray = true;
  for (let i = 0; i < rgba.length; i += 4) {
    if (rgba[i + 3] !== 255) alpha = true;
    if (gray && (rgba[i] !== rgba[i + 1] || rgba[i] !== rgba[i + 2])) gray = false;
    if (alpha && !gray) break;
  }
  return { width: w, height: h, rgba, alpha, gray };
}
