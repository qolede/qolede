// 【追加 0.9401】0.9400 までの ZIP の Deflate の展開 (src/common/zip.ts の ZipReader の中。ブラウザー内蔵の DecompressionStream) を凍結したもの。
// 今は rust/kernels の zip_inflate (ZipReader._inflateKernels) だけで展開する。tests/regress/zip-wasm-compare.mjs が Chrome の中で比べる。
import { ZipReader } from '../../../src/common/archive/zip';
import type { ZipEntry } from '../../../src/common/archive/zip';
import { FormatError, UserError } from '../../../src/common/errors';
import { ZIP_EXPAND_BYTES, ZIP_FIRST_ALLOC_BYTES, ZIP_UNKNOWN_SIZE_BYTES } from '../../../src/common/limits';

export async function inflateStreamTs(raw: Uint8Array, entry: ZipEntry, want: number, maxBytes: number): Promise<Uint8Array> {
  if (typeof DecompressionStream === 'undefined') {
    throw new UserError('この環境では ZIP 圧縮された SXF を展開できません。');
  }
  const ds = new DecompressionStream('deflate-raw');
  const w = ds.writable.getWriter();
  w.write(raw as Uint8Array<ArrayBuffer>).catch(() => {}); w.close().catch(() => {});
  const chunks: Uint8Array[] = [];
  let len = 0;
  const r = ds.readable.getReader();
  // 【修正 0.185】書庫に書かれた大きさ (無ければ 512 MB、最大 1 GB) を超えて展開しない。
  // 0.184 は展開した量を見ておらず、小さな書庫が何 GB にも膨らむ「圧縮爆弾」で落ちた。
  let limit = Math.min(entry.uSize > 0 ? entry.uSize : ZIP_UNKNOWN_SIZE_BYTES, ZIP_EXPAND_BYTES);
  if (maxBytes > 0) limit = Math.min(limit, maxBytes + 1);   // 【追加 0.439】1 バイト多く読めたら超えている
  // 【変更 0.650】全体を取り出すときは上限より 1 バイト多く読み、流れの終わりまで確かめる。0.640 までは記録の大きさに届いた所で止めて、
  // 残りを読まずに正しいものとして返していた (記録を 3 と偽った ABCDE が ABC になった。0.642 のレビューの X01)
  const whole = !(want > 0);
  const cap = whole ? limit + 1 : Math.min(want, limit);
  // 【変更 0.212】書庫に書かれた大きさが分かるときは、その大きさの配列へ直接書く。0.211 までは
  // 断片を集めてから 1 本に写したので、展開している間は中身の約 2 倍を持っていた。
  let out: Uint8Array | null = null;
  // 【変更 0.216】先に確保するのは、圧縮した大きさから有り得る分 (Deflate は 1 バイトが最大で約 1,032 バイト)
  // まで。書庫に書かれた大きさは偽れるので、0.215 までは中身 1 KB でも「1 GB」とあれば 1 GB を確保した
  // (コードレビュー_0213 の N5)。足りなくなったら断片を集める方式に移る。
  if (!(want > 0) && entry.uSize > 0) {
    // 【変更 0.217】基準は確かめた実際の圧縮データの量 (raw.length) にし、さらに 64 MB を上限にする
    // (外部のコードレビュー_0216 の R1)。大きな中身は、足りなくなったところで断片を集める方式に移る。
    const first = Math.min(cap, raw.length * 1032 + 1024, ZIP_FIRST_ALLOC_BYTES);
    try { out = new Uint8Array(first); } catch { out = null; }
  }
  for (;;) {
    // 【修正 0.948】圧縮データが壊れている・途中で切れているときの展開の失敗 (TypeError) は、ファイルが壊れている知らせにする。
    // 0.946 までは拾わずに「ビューワの不具合かもしれません」と出た (0.848 のレビューの D7 の 2 は TIFF だけを直していた)
    let s: ReadableStreamReadResult<Uint8Array>;
    try { s = await r.read(); } catch (e) {
      throw new FormatError('ZIP 書庫の中身が壊れているか、途中で切れていて展開できません (' + entry.name + ')。', { cause: e });
    }
    if (s.done) break;
    const v = s.value;
    const k = Math.min(v.length, cap - len);
    const part = k === v.length ? v : v.subarray(0, k);
    if (out && len + k > out.length) { chunks.push(out.subarray(0, len)); out = null; }   // 【追加 0.216】
    if (out) out.set(part, len); else chunks.push(part);
    len += k;
    if (len >= cap) { try { await r.cancel(); } catch {} break; }
  }
  if (maxBytes > 0 && whole && len > maxBytes) throw ZipReader._tooLarge(entry);   // 【追加 0.439】
  if (whole && len > limit) {
    if (entry.uSize > 0 && entry.uSize <= ZIP_EXPAND_BYTES) throw new FormatError('ZIP 書庫の中身の大きさが記録と合いません (' + entry.name + ')。');
    throw ZipReader._tooLarge(entry);   // 【追加 0.650】展開の上限を超えたものは、切らずに断る
  }
  if (whole && entry.uSize > 0 && len !== entry.uSize) throw new FormatError('ZIP 書庫の中身の大きさが記録と合いません (' + entry.name + ')。');   // 【追加 0.650】短いもの
  let res: Uint8Array;
  if (out) res = len === out.length ? out : out.slice(0, len);
  else {
    res = new Uint8Array(len);
    let off = 0;
    for (const c of chunks) { res.set(c, off); off += c.length; }
  }
  if (whole) ZipReader._checkCrc(res, entry);   // 【追加 0.650】
  return res;
}
