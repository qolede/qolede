// =================================================================================================
// 【追加 0.12361】単体の JBIG (.jbg・.jbig・.bie) と JBIG2 (.jb2・.jbig2) のファイルを、圧縮したまま TIFF に包む (rust/kernels の jbig_tiff)。
// 包んだ後は TIFF と同じ道 (Worker の復号・多ページの送り・縮小画像・印刷) で表示する。中身で見分けるので、名前と中身の形が違っていてもよい
// =================================================================================================
import { FormatError } from '../common/errors';
import { fileExt } from '../common/file-ext';
import { takeResult, withKernels } from '../common/wasm/kernels';

const JBIG_EXTS = ['jbg', 'jbig', 'bie', 'jb2', 'jbig2'];
/* JBIG・JBIG2 の名前か */
export const isJbigName = (name: string | null | undefined) => JBIG_EXTS.includes(fileExt(name));
/* TIFF の道で表示する名前か (TIFF と、TIFF に包んで表示する JBIG・JBIG2) */
export const isTiffRouteName = (name: string | null | undefined) => { const e = fileExt(name); return e === 'tif' || e === 'tiff' || JBIG_EXTS.includes(e); };
/* 画面の文に出す形式の名前 */
export const tiffRouteLabel = (name: string | null | undefined) => { const e = fileExt(name); return e === 'jb2' || e === 'jbig2' ? 'JBIG2' : isJbigName(name) ? 'JBIG' : 'TIFF'; };

/* 先頭から見た形: 'jbig'・'jbig2'・違えば null */
export function jbigKind(head: Uint8Array): 'jbig' | 'jbig2' | null {
  const n = withKernels((k, put) => { const d = put(head.subarray(0, 64)); return k.jbig_kind(d.ptr, d.len); });
  return n === 2 ? 'jbig2' : n === 1 ? 'jbig' : null;
}
/* 中身が JBIG・JBIG2 なら TIFF に包んだものを、TIFF ならそのままを返す。name が JBIG の名前なのにどちらでもなければ FormatError */
export function jbigToTiff(buffer: ArrayBuffer, name?: string | null): ArrayBuffer {
  const u8 = new Uint8Array(buffer);
  if (isTiffHead(u8)) return buffer;
  if (!jbigKind(u8)) {
    if (isJbigName(name)) throw new FormatError('中身が JBIG・JBIG2 ではありません。');
    return buffer;
  }
  return withKernels((k, put) => {
    const d = put(u8), bad = k.jbig_tiff(d.ptr, d.len), out = takeResult(k);
    if (bad) throw new FormatError(new TextDecoder().decode(out) + '。');
    return out.buffer as ArrayBuffer;
  });
}
// TIFF の見出し (II か MM) で始まるか
const isTiffHead = (b: Uint8Array) => (b[0] === 0x49 && b[1] === 0x49) || (b[0] === 0x4D && b[1] === 0x4D);
