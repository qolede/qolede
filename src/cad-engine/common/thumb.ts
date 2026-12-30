// 【追加 0.4401】DWG・DXF に、保存したアプリが入れた縮小画像を取り出す (一覧で先に出す・50 MB を超える図面の縮小画像)。
//   DWG (R13 = AC1012 以降): 先頭 0x0D の 4 バイトが画像の置き場の位置。そこに 16 バイトの印、+20 に数 (1 バイト)、+21 から
//   9 バイトずつ「種類 (1 頭・2 BMP (ファイルの頭の無い DIB)・3 WMF・6 PNG)・開始 (ファイルの先頭から)・大きさ」が並ぶ
//   (ODA の仕様書 5.4.1 の 26 章、LibreDWG の dwg.c の decode_preview)。R2013 以降の AutoCAD は PNG、それより前は BMP。
//   DXF: 最後の方の THUMBNAILIMAGE の節。90 が大きさ、310 が中身 (文字の DXF は 16 進、2 進の DXF はそのままのバイト)。中身は DIB。
//   PC の見本では DWG 661 個のうち 657 個、DXF 1,349 個のうち 922 個に入っていた (作者が挙げた caddiary.com の記事 2 本が発端)。
//   本体を読まずに済むよう、ほかの分野を import しない小さなファイルにした
// 【変更 0.9961】読み (DWG の置き場・DXF の節・PNG の頭の確かめ・DIB を RGBA に・一覧の白い地に合わせる所) は rust/kernels の
//   cad/common/thumb.rs に移した (作者の依頼「残りの小さな処理を Rust/WASM に移す」の 1、2026-12-19)。0.9731 までの TypeScript をそのまま写し、
//   結果は 1 ビットも同じ (試験 tests/unit/wasm-kernels-9961.test.ts が、凍結した tests/unit/ref/cad-thumb-ts.ts と比べる)。
//   ここに残したのは、ファイルから範囲を読む所 (Blob の slice) と、部品との受け渡しだけ。PNG を画素にするのはブラウザ (decodePng)
import { dczThumbnail } from '../dcz/thumb';
import { kernelsF64, takeResult, withKernels } from '../../common/wasm/kernels';

export interface ThumbRgba { width: number; height: number; rgba: Uint8ClampedArray<ArrayBuffer> }   // 縮小画像の画素
/* 取り出した画像。PNG はこのファイルでは画素にしない (ブラウザで画素にする。decodePng を渡す) */
export type CadThumbRaw = { kind: 'dib'; bytes: Uint8Array } | { kind: 'png'; bytes: Uint8Array };

/* DWG の先頭 (17 バイト以上) から、画像の置き場の位置。R13 より前・DWG でなければ null */
export function dwgThumbAddress(head: Uint8Array): number | null {
  const a = withKernels((k, put) => { const p = put(head); return k.cad_dwg_addr(p.ptr, p.len); });
  return a < 0 ? null : a;
}

/* 置き場 (位置 addr から読んだ dir) の並びから、使う画像の範囲。PNG を先に、次に BMP (WMF は使わない)。無ければ null */
export function dwgThumbPick(dir: Uint8Array, fileSize: number): { code: 2 | 6; start: number; size: number } | null {
  return withKernels((k, put) => {
    const p = put(dir), code = k.cad_dwg_pick(p.ptr, p.len, fileSize);
    if (!code) return null;
    const f = kernelsF64(k), r = { code: code as 2 | 6, start: f[0], size: f[1] };
    k.f64_free();
    return r;
  });
}

/* 読み取りの口 (Blob の slice など)。start から end の手前まで */
export type ReadRange = (start: number, end: number) => Promise<Uint8Array>;

/* DWG から画像を取り出す (読むのは先頭の 17 バイト・置き場の並び・画像の 3 か所だけ) */
export async function readDwgThumb(read: ReadRange, fileSize: number): Promise<CadThumbRaw | null> {
  const addr = dwgThumbAddress(await read(0, 17));
  if (addr == null || addr + 21 > fileSize) return null;
  const pick = dwgThumbPick(await read(addr, Math.min(fileSize, addr + 21 + 9 * 255)), fileSize);
  if (!pick) return null;
  const bytes = await read(pick.start, pick.start + pick.size);
  if (pick.code === 6) return withKernels((k, put) => { const p = put(bytes); return k.cad_png_ok(p.ptr, p.len); }) ? { kind: 'png', bytes } : null;
  return { kind: 'dib', bytes };
}

/* 2 進の DXF の印 */
const BIN_DXF = 'AutoCAD Binary DXF\r\n\x1a\0';

/* DXF の最後の方 (tail) から THUMBNAILIMAGE の節の中身。文字の DXF と 2 進の DXF (R13 以降、群コード 2 バイト) を読む。無ければ null */
export function dxfThumbFromTail(tail: Uint8Array, binary: boolean): CadThumbRaw | null {
  return withKernels((k, put) => {
    const p = put(tail), kind = k.cad_dxf_tail(p.ptr, p.len, binary ? 1 : 0);
    return kind === 0 ? null : { kind: kind === 2 ? 'png' : 'dib', bytes: takeResult(k) };
  });
}

/* DXF の最後の方を読む大きさ (画像 1 MB = 16 進で 2 MB と行の区切りまで入る) */
export const DXF_THUMB_TAIL = 4 << 20;

/* DXF から画像を取り出す (読むのは先頭の 22 バイトと最後の DXF_THUMB_TAIL まで) */
export async function readDxfThumb(read: ReadRange, fileSize: number): Promise<CadThumbRaw | null> {
  const head = await read(0, Math.min(fileSize, 22));
  const binary = String.fromCharCode(...head) === BIN_DXF;
  const tail = await read(Math.max(0, fileSize - DXF_THUMB_TAIL), fileSize);
  return dxfThumbFromTail(tail, binary);
}

/* DIB (BITMAPINFOHEADER 以降、ファイルの頭なし) を上から下の RGBA に。1・4・8・24・32 ビットの無圧縮と、32 ビットの BI_BITFIELDS だけ。読めなければ null */
export function dibToRgba(b: Uint8Array): ThumbRgba | null {
  return withKernels((k, put) => {
    const p = put(b), r = k.cad_dib(p.ptr, p.len);
    if (r < 0) throw new RangeError('Offset is outside the bounds of the DataView');   // 0.9731 までの DataView と同じ止まり方
    if (r === 0) return null;
    const f = kernelsF64(k), width = f[0], height = f[1];
    k.f64_free();
    const bytes = takeResult(k);
    return { width, height, rgba: new Uint8ClampedArray(bytes.buffer as ArrayBuffer) };
  });
}

/* 一覧の白い地に合わせる。地が暗い (AutoCAD 2013 以降の濃い灰色・黒) ときは地を白に、白に近い線を黒にする (色の付いた線はそのまま)。
 *  t の画素をその場で書き換えて t を返す。1 色だけの画像 (何も描かれていない) は null */
export function cadThumbForList(t: ThumbRgba): ThumbRgba | null {
  return withKernels((k, put) => {
    const p = put(new Uint8Array(t.rgba.buffer, t.rgba.byteOffset, t.rgba.byteLength));
    if (!k.cad_for_list(p.ptr, t.width * t.height)) return null;
    t.rgba.set(new Uint8Array(k.memory.buffer, p.ptr, p.len));
    return t;
  });
}

/* 縮小画像を持ちうる図面か */
export function hasEmbeddedThumb(name: string): boolean { return /\.(dcz|pzd|bcz|dwg|dxf)$/i.test(name); }

/* ファイルに入っている縮小画像を、一覧に置ける RGBA で。PNG は decodePng で画素にする (ブラウザでは createImageBitmap)。無ければ null */
export async function readEmbeddedCadThumb(file: Blob & { name: string }, decodePng: (png: Uint8Array) => Promise<ThumbRgba | null>, head = 1 << 18): Promise<ThumbRgba | null> {
  const read: ReadRange = async (s, e) => new Uint8Array(await file.slice(s, e).arrayBuffer());   // ファイルの一部を読む
  const ext = (/\.([a-z]+)$/i.exec(file.name)?.[1] || '').toLowerCase();
  if (ext === 'dcz' || ext === 'pzd' || ext === 'bcz') return dczThumbnail(await read(0, Math.min(file.size, head)));
  const raw = ext === 'dwg' ? await readDwgThumb(read, file.size) : ext === 'dxf' ? await readDxfThumb(read, file.size) : null;
  if (!raw) return null;
  const t = raw.kind === 'png' ? await decodePng(raw.bytes) : dibToRgba(raw.bytes);
  return t ? cadThumbForList(t) : null;
}
