// 【追加 0.9961】0.9731 までの src/cad-engine/cad-thumb.ts をそのまま凍結した (rust/kernels の cad_thumb.rs と突き合わせる試験 tests/unit/wasm-kernels-9961.test.ts が使う)。
// import の位置だけ直した。直さない。
// 【追加 0.4401】DWG・DXF に、保存したアプリが入れた縮小画像を取り出す (一覧で先に出す・50 MB を超える図面の縮小画像)。
//   DWG (R13 = AC1012 以降): 先頭 0x0D の 4 バイトが画像の置き場の位置。そこに 16 バイトの印、+20 に数 (1 バイト)、+21 から
//   9 バイトずつ「種類 (1 頭・2 BMP (ファイルの頭の無い DIB)・3 WMF・6 PNG)・開始 (ファイルの先頭から)・大きさ」が並ぶ
//   (ODA の仕様書 5.4.1 の 26 章、LibreDWG の dwg.c の decode_preview)。R2013 以降の AutoCAD は PNG、それより前は BMP。
//   DXF: 最後の方の THUMBNAILIMAGE の節。90 が大きさ、310 が中身 (文字の DXF は 16 進、2 進の DXF はそのままのバイト)。中身は DIB。
//   PC の見本では DWG 661 個のうち 657 個、DXF 1,349 個のうち 922 個に入っていた (作者が挙げた caddiary.com の記事 2 本が発端)。
//   本体を読まずに済むよう、ほかの分野を import しない小さなファイルにした
import { dczThumbnail } from '../../../src/cad-engine/dcz-thumb';

export interface ThumbRgba { width: number; height: number; rgba: Uint8ClampedArray<ArrayBuffer> }
/** 取り出した画像。PNG はこのファイルでは画素にしない (ブラウザで画素にする。decodePng を渡す) */
export type CadThumbRaw = { kind: 'dib'; bytes: Uint8Array } | { kind: 'png'; bytes: Uint8Array };

const SENTINEL = [0x1F, 0x25, 0x6D, 0x07, 0xD4, 0x36, 0x28, 0x28, 0x9D, 0x57, 0xCA, 0x3F, 0x9D, 0x44, 0x10, 0x2B];
/** 画像 1 つの大きさの上限 (見本の最大は 8 ビットの 852×448 で約 0.4 MB) */
const THUMB_MAX_BYTES = 8 << 20;

/** DWG の先頭 (17 バイト以上) から、画像の置き場の位置。R13 より前・DWG でなければ null */
export function dwgThumbAddress(head: Uint8Array): number | null {
  if (head.length < 17) return null;
  const ver = String.fromCharCode(...head.subarray(0, 6));
  if (!/^AC10\d\d$/.test(ver) || ver < 'AC1012') return null;
  const a = new DataView(head.buffer, head.byteOffset, head.byteLength).getUint32(13, true);
  return a >= 17 ? a : null;
}

/** 置き場 (位置 addr から読んだ dir) の並びから、使う画像の範囲。PNG を先に、次に BMP (WMF は使わない)。無ければ null */
export function dwgThumbPick(dir: Uint8Array, fileSize: number): { code: 2 | 6; start: number; size: number } | null {
  if (dir.length < 21 || SENTINEL.some((b, i) => dir[i] !== b)) return null;
  const n = dir[20], dv = new DataView(dir.buffer, dir.byteOffset, dir.byteLength);
  let best: { code: 2 | 6; start: number; size: number } | null = null;
  for (let i = 0; i < n && 21 + 9 * i + 9 <= dir.length; i++) {
    const p = 21 + 9 * i, code = dir[p], start = dv.getUint32(p + 1, true), size = dv.getUint32(p + 5, true);
    if ((code !== 2 && code !== 6) || size < 8 || size > THUMB_MAX_BYTES || start + size > fileSize) continue;
    if (!best || (code === 6 && best.code !== 6)) best = { code, start, size };
  }
  return best;
}

/** 読み取りの口 (Blob の slice など)。start から end の手前まで */
export type ReadRange = (start: number, end: number) => Promise<Uint8Array>;

/** DWG から画像を取り出す (読むのは先頭の 17 バイト・置き場の並び・画像の 3 か所だけ) */
export async function readDwgThumb(read: ReadRange, fileSize: number): Promise<CadThumbRaw | null> {
  const addr = dwgThumbAddress(await read(0, 17));
  if (addr == null || addr + 21 > fileSize) return null;
  const pick = dwgThumbPick(await read(addr, Math.min(fileSize, addr + 21 + 9 * 255)), fileSize);
  if (!pick) return null;
  const bytes = await read(pick.start, pick.start + pick.size);
  if (pick.code === 6) return isPng(bytes) ? { kind: 'png', bytes } : null;
  return { kind: 'dib', bytes };
}

/** 画像の幅・高さの上限 (DIB と同じ) */
const THUMB_MAX_SIDE = 4096;
/** PNG で、幅・高さ (頭の IHDR) が 1〜THUMB_MAX_SIDE のもの。【変更 0.4461】大きさも見る (69 回目のレビュー R2): 壊れた・細工した図面の
 *  8 MB までの PNG が 3 万 × 3 万などと書いていると、ブラウザーが画素にするとき数 GB を取ろうとしてタブごと落ちうる */
function isPng(b: Uint8Array) {
  if (b.length <= 24 || b[0] !== 0x89 || b[1] !== 0x50 || b[2] !== 0x4E || b[3] !== 0x47) return false;
  if (b[12] !== 0x49 || b[13] !== 0x48 || b[14] !== 0x44 || b[15] !== 0x52) return false;   // IHDR
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength), w = dv.getUint32(16), h = dv.getUint32(20);
  return w >= 1 && w <= THUMB_MAX_SIDE && h >= 1 && h <= THUMB_MAX_SIDE;
}

/** 2 進の DXF の印 */
const BIN_DXF = 'AutoCAD Binary DXF\r\n\x1a\0';

/** DXF の最後の方 (tail) から THUMBNAILIMAGE の節の中身。文字の DXF と 2 進の DXF (R13 以降、群コード 2 バイト) を読む。無ければ null */
export function dxfThumbFromTail(tail: Uint8Array, binary: boolean): CadThumbRaw | null {
  const key = [...'THUMBNAILIMAGE'].map(c => c.charCodeAt(0));
  let at = -1;
  for (let i = tail.length - key.length; i >= 0; i--) {   // 後ろから探す (節は終わりの方にある)
    if (tail[i] !== 0x54) continue;
    let ok = true;
    for (let k = 1; k < key.length; k++) if (tail[i + k] !== key[k]) { ok = false; break; }
    if (!ok) continue;
    const after = tail[i + key.length];
    if (binary ? after === 0 : (after === 0x0D || after === 0x0A)) { at = i + key.length; break; }
  }
  if (at < 0) return null;
  let out: Uint8Array;
  if (binary) {
    const dv = new DataView(tail.buffer, tail.byteOffset, tail.byteLength), parts: Uint8Array[] = [];
    let p = at + 1, total = 0;
    while (p + 2 <= tail.length) {
      const code = dv.getUint16(p, true); p += 2;
      if (code === 0) break;   // ENDSEC
      if (code === 90) { p += 4; continue; }
      if (code !== 310 || p >= tail.length) return null;
      const n = tail[p]; p += 1;
      if (p + n > tail.length) return null;
      parts.push(tail.subarray(p, p + n)); total += n; p += n;
      if (total > THUMB_MAX_BYTES) return null;
    }
    out = new Uint8Array(total);
    let o = 0;
    for (const s of parts) { out.set(s, o); o += s.length; }
  } else {
    // 群コードと値の行が交互に並ぶ。310 の値 (16 進) をつなぐ。0 (ENDSEC) で終わり
    const text = new TextDecoder('latin1').decode(tail.subarray(at)), lines = text.split(/\r?\n/);
    let hex = '';
    for (let i = 1; i + 1 < lines.length; i += 2) {
      const code = lines[i].trim(), v = lines[i + 1].trim();
      if (code === '0') break;
      if (code === '310') { hex += v; if (hex.length > 2 * THUMB_MAX_BYTES) return null; }
    }
    if (!hex || hex.length % 2 || /[^0-9A-Fa-f]/.test(hex)) return null;
    out = new Uint8Array(hex.length / 2);
    for (let k = 0; k < out.length; k++) out[k] = parseInt(hex.slice(2 * k, 2 * k + 2), 16);
  }
  if (out.length < 40) return null;
  if (isPng(out)) return { kind: 'png', bytes: out };
  if (out[0] === 0x89 && out[1] === 0x50) return null;   // 【追加 0.4461】大きすぎる・頭の壊れた PNG (DIB として読まない)
  return { kind: 'dib', bytes: out[0] === 0x42 && out[1] === 0x4D ? out.subarray(14) : out };   // BMP の頭 (BM) があれば外す
}

/** DXF の最後の方を読む大きさ (画像 1 MB = 16 進で 2 MB と行の区切りまで入る) */
export const DXF_THUMB_TAIL = 4 << 20;

/** DXF から画像を取り出す (読むのは先頭の 22 バイトと最後の DXF_THUMB_TAIL まで) */
export async function readDxfThumb(read: ReadRange, fileSize: number): Promise<CadThumbRaw | null> {
  const head = await read(0, Math.min(fileSize, 22));
  const binary = String.fromCharCode(...head) === BIN_DXF;
  const tail = await read(Math.max(0, fileSize - DXF_THUMB_TAIL), fileSize);
  return dxfThumbFromTail(tail, binary);
}

/** DIB (BITMAPINFOHEADER 以降、ファイルの頭なし) を上から下の RGBA に。1・4・8・24・32 ビットの無圧縮と、32 ビットの BI_BITFIELDS だけ。読めなければ null */
export function dibToRgba(b: Uint8Array): ThumbRgba | null {
  if (b.length < 40) return null;
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength), hs = dv.getUint32(0, true);
  if (hs < 40 || hs > 256 || hs > b.length) return null;
  const w = dv.getInt32(4, true), h0 = dv.getInt32(8, true), bpp = dv.getUint16(14, true), comp = dv.getUint32(16, true), h = Math.abs(h0);
  if (w < 1 || w > THUMB_MAX_SIDE || h < 1 || h > THUMB_MAX_SIDE || (comp !== 0 && !(comp === 3 && bpp === 32))) return null;
  if (![1, 4, 8, 24, 32].includes(bpp)) return null;
  // 【変更 0.4461】(69 回目のレビュー R3) 色の表と画素の位置を BMP の決まりどおりに:
  //   ・BI_BITFIELDS の 3 つの色の印は、頭が 40 バイトならその直後 (12 バイト)、V4・V5 (108・124 バイト) なら頭の中。0.4460 までは
  //     どちらも頭の後ろに 12 バイトあるとみなし、V4・V5 では画素が 3 画素ずれた (または読めなかった)。
  //   ・24・32 ビットでも biClrUsed が 0 でなければ、その数の色の表が画素の前にある (0.4460 までは無いとみなした)。
  //   ・BI_BITFIELDS は印どおりに色を取り出す (0.4460 までは B・G・R の順とみなした)
  const used = dv.getUint32(32, true);
  const nCol = bpp <= 8 ? (used > 0 && used <= 1 << bpp ? used : 1 << bpp) : (used <= 256 ? used : 0);
  const bf = comp === 3, pal = hs + (bf && hs === 40 ? 12 : 0), pix = pal + nCol * 4, stride = ((w * bpp + 31) >> 5) * 4;
  if (pix + stride * h > b.length) return null;
  const mask = (m: number) => { const s = m ? 31 - Math.clz32(m & -m) : 0, n = m ? 32 - Math.clz32(m >>> s) : 0; return { m: m >>> 0, s, max: n ? 2 ** n - 1 : 0 }; };
  const [mr, mg, mb] = bf ? [mask(dv.getUint32(40, true)), mask(dv.getUint32(44, true)), mask(dv.getUint32(48, true))] : [mask(0), mask(0), mask(0)];
  const bgra = !bf || (mr.m === 0xFF0000 && mg.m === 0xFF00 && mb.m === 0xFF);
  const ch = (v: number, k: { m: number; s: number; max: number }) => k.max ? Math.round((((v & k.m) >>> 0) >>> k.s) * 255 / k.max) : 0;
  const rgba = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    const row = pix + (h0 > 0 ? h - 1 - y : y) * stride;
    for (let x = 0; x < w; x++) {
      const o = (y * w + x) * 4;
      if (bpp <= 8) {
        const bit = x * bpp, v = (b[row + (bit >> 3)] >> (8 - bpp - (bit & 7))) & ((1 << bpp) - 1), c = pal + Math.min(v, nCol - 1) * 4;
        rgba[o] = b[c + 2]; rgba[o + 1] = b[c + 1]; rgba[o + 2] = b[c];
      } else if (bgra) {
        const p = row + x * (bpp >> 3);
        rgba[o] = b[p + 2]; rgba[o + 1] = b[p + 1]; rgba[o + 2] = b[p];
      } else {
        const v = dv.getUint32(row + x * 4, true);
        rgba[o] = ch(v, mr); rgba[o + 1] = ch(v, mg); rgba[o + 2] = ch(v, mb);
      }
      rgba[o + 3] = 255;
    }
  }
  return { width: w, height: h, rgba };
}

/** 地の色 (いちばん多い色) と、その色だけか */
function background(t: ThumbRgba): { r: number; g: number; b: number; only: boolean } {
  const n = t.width * t.height, count = new Map<number, number>(), d = t.rgba;
  for (let i = 0; i < n; i++) { const c = (d[i * 4] << 16) | (d[i * 4 + 1] << 8) | d[i * 4 + 2]; count.set(c, (count.get(c) || 0) + 1); }
  let bg = 0, most = -1;
  for (const [c, k] of count) if (k > most) { most = k; bg = c; }
  return { r: bg >> 16, g: (bg >> 8) & 255, b: bg & 255, only: count.size <= 1 };
}

/** 一覧の白い地に合わせる。地が暗い (AutoCAD 2013 以降の濃い灰色・黒) ときは地を白に、白に近い線を黒にする (色の付いた線はそのまま)。
 *  1 色だけの画像 (何も描かれていない) は null */
export function cadThumbForList(t: ThumbRgba): ThumbRgba | null {
  const bg = background(t);
  if (bg.only) return null;
  if (0.299 * bg.r + 0.587 * bg.g + 0.114 * bg.b >= 128) return t;
  const d = t.rgba, n = t.width * t.height;
  for (let i = 0; i < n; i++) {
    const o = i * 4, r = d[o], g = d[o + 1], b = d[o + 2];
    if (Math.abs(r - bg.r) + Math.abs(g - bg.g) + Math.abs(b - bg.b) <= 24) { d[o] = d[o + 1] = d[o + 2] = 255; continue; }
    const mx = Math.max(r, g, b), mn = Math.min(r, g, b);
    if (mn >= 160 && mx - mn <= 40) { d[o] = d[o + 1] = d[o + 2] = 255 - mx; }   // 白・薄い灰色の線 (色 7 など) は黒・濃い灰色に
  }
  return t;
}

/** 縮小画像を持ちうる図面か */
export function hasEmbeddedThumb(name: string): boolean { return /\.(dcz|pzd|bcz|dwg|dxf)$/i.test(name); }

/** ファイルに入っている縮小画像を、一覧に置ける RGBA で。PNG は decodePng で画素にする (ブラウザでは createImageBitmap)。無ければ null */
export async function readEmbeddedCadThumb(file: Blob & { name: string }, decodePng: (png: Uint8Array) => Promise<ThumbRgba | null>, head = 1 << 18): Promise<ThumbRgba | null> {
  const read: ReadRange = async (s, e) => new Uint8Array(await file.slice(s, e).arrayBuffer());
  const ext = (/\.([a-z]+)$/i.exec(file.name)?.[1] || '').toLowerCase();
  if (ext === 'dcz' || ext === 'pzd' || ext === 'bcz') return dczThumbnail(await read(0, Math.min(file.size, head)));
  const raw = ext === 'dwg' ? await readDwgThumb(read, file.size) : ext === 'dxf' ? await readDxfThumb(read, file.size) : null;
  if (!raw) return null;
  const t = raw.kind === 'png' ? await decodePng(raw.bytes) : dibToRgba(raw.bytes);
  return t ? cadThumbForList(t) : null;
}
