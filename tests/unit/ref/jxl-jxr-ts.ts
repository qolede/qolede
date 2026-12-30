// 【追加 0.9968】0.9967 までの src/app/formats/image/jxl-jxr.ts をそのまま凍結した (rust/kernels の jxl_jxr.rs と比べる答え)。import の位置だけ直した。直さない。
// =================================================================================================
// 【追加 0.736】JPEG XL (.jxl) と JPEG XR (.jxr .hdp .wdp) を自前で表示する (JxlJxr)
//
// Edge・Chrome は JPEG XL も JPEG XR も表示できない。復号の部品を同梱し、開いたときだけ起こす。
//   ・JPEG XL: 【変更 0.1018】jxl-oxide 0.12.6 (Rust) を rust/jxl で WASM にした部品。8 ビットの sRGB の RGBA が返る
//     (色の管理は moxcms。ICC の CMYK・Display P3 なども sRGB に直す)。0.1017 までは @jsquash/jxl 1.3.0 (中身は 2022-01 の libjxl) だった。
//   ・JPEG XR: @kreijstal/jxrlib-wasm 1.1.0-build.1 (Microsoft の jxrlib 1.1)。画素は元の形式のまま返るので、
//     8 ビットの RGBA へはここで直す (jxrToRgba)。整数の形式はそのまま縮め、固定小数点・半精度・単精度の浮動小数点と
//     RGBE は scRGB (線形) なので sRGB の曲線にかける (jxrlib の JXRGluePFC の変換と同じ考え)。CMYK は TIFF の自前の
//     展開 (src/tiff/tiff-decoder.ts) と同じ式 (255 − min(255, C + K) …)。
// 部品の作り方は tools/jxl-jxr-pack.mjs、使用許諾は src/html/23-jxl-jxr-note.html。
//
// 判定は拡張子でなく中身の先頭で行う (TIFF より先)。JPEG XR の先頭 (49 49 BC 01) は TIFF (49 49 2A 00) に似ているので、
// 拡張子が .tif でも中身が JPEG XR ならこちらで開く。
// 復号の前に、ファイルの先頭の欄から幅と高さを読み、上限 (src/common/limits.ts) を超えるものは部品に渡さない。
// 得た RGBA は、透明の無いものは BMP (src/tiff/bmp.ts。TIFF の主表示と同じ)、透明のあるものは PNG にして <img> へ渡す。
// 読めないときは、利用者に見せる理由を message に入れたエラー (FormatError・UserError) を投げる。全体は落とさない。
// 単体試験 (tests/unit/jxl-jxr.test.ts) は Node の上で動かすので、DOM は関数の中でだけ使う。
// =================================================================================================
import { bundled, bundledDataUrl, importBundled, startEmscripten } from '../../../src/common/wasm/bundled-code';
import { errorDetail, FormatError, UserError } from '../../../src/common/errors';   // 【変更 0.1971】errorDetail
import { ignored } from '../../../src/common/ignore';
import { JXL_JXR_FILE_BYTES, JXL_JXR_HEAD_BYTES, JXL_JXR_THUMB_PIXELS, JXL_PIXELS, JXR_DECODE_BYTES, JXR_PIXELS } from '../../../src/common/limits';
import { rgbaToBmp } from '../../../src/tiff/bmp';
import jxlWasmGz from '../../../src/vendor/jxl/jxl.wasm.br.b64.txt?pack';   // 【変更 0.1018】rust/jxl (npm run wasm -- --only jxl)
import jxrGlueGz from '../../../src/vendor/jxr/jxrlib.glue.br.b64.txt?pack';
import jxrWasmGz from '../../../src/vendor/jxr/jxrlib.wasm.br.b64.txt?pack';
import { unpackGzipBase64 } from '../../../src/common/wasm/base64';   // 【追加 0.1241】
import { mbText } from '../../../src/common/size-text';   // 【追加 0.1991】
import { jxlDecodeWith, JxlTrap, type JxImage, type JxlMod } from '../../../src/common/jxl-core';   // 【追加 0.2161】

export type JxKind = 'jxl' | 'jxr';
const NAME_RE = /\.(jxl|jxr|hdp|wdp)$/i;
const SIG_JXL_BOX = [0x00, 0x00, 0x00, 0x0C, 0x4A, 0x58, 0x4C, 0x20, 0x0D, 0x0A, 0x87, 0x0A];
const LABEL: Record<JxKind, string> = { jxl: 'JPEG XL', jxr: 'JPEG XR' };

export interface JxHead {
  kind: JxKind;
  width: number;
  height: number;
  detail: string;        // 属性の欄に出す形式の説明
}

/** 中身の先頭から JPEG XL・JPEG XR かを見分ける。どちらでもなければ null */
export function sniffJxlJxr(h: Uint8Array): JxKind | null {
  if (h.length >= 2 && h[0] === 0xFF && h[1] === 0x0A) return 'jxl';
  if (h.length >= SIG_JXL_BOX.length && SIG_JXL_BOX.every((v, i) => h[i] === v)) return 'jxl';
  if (h.length >= 4 && h[0] === 0x49 && h[1] === 0x49 && h[2] === 0xBC && (h[3] === 0x01 || h[3] === 0x00)) return 'jxr';
  return null;
}

// ---- 先頭の欄 (幅と高さ) ----
// JPEG XL のコードストリームの SizeHeader (ISO/IEC 18181-1 の D.2)。ビットは下位から読む
class Bits {
  p = 0;
  private b: Uint8Array;   // 【変更 0.3751】constructor の引数のプロパティをやめた (erasableSyntaxOnly、K6)
  constructor(b: Uint8Array) { this.b = b;}
  u(n: number): number {
    let v = 0;
    for (let i = 0; i < n; i++, this.p++) {
      const byte = this.b[this.p >> 3];
      if (byte === undefined) throw new FormatError('JPEG XL の先頭の欄が途中で切れています。');
      v += ((byte >> (this.p & 7)) & 1) * 2 ** i;
    }
    return v;
  }
  u32(d: [number, number][]): number { const [o, n] = d[this.u(2)]; return o + this.u(n); }
}
const JXL_DIM: [number, number][] = [[1, 9], [1, 13], [1, 18], [1, 30]];
const JXL_RATIO: [number, number][] = [[1, 1], [12, 10], [4, 3], [3, 2], [16, 9], [5, 4], [2, 1]];
export function jxlSize(cs: Uint8Array): { width: number; height: number } {
  if (cs[0] !== 0xFF || cs[1] !== 0x0A) throw new FormatError('JPEG XL のコードストリームの印 (FF 0A) がありません。');
  const r = new Bits(cs.subarray(2));
  const small = r.u(1);
  const height = small ? (r.u(5) + 1) * 8 : r.u32(JXL_DIM);
  const ratio = r.u(3);
  let width: number;
  if (ratio) { const [a, b] = JXL_RATIO[ratio - 1]; width = Math.floor(height * a / b); }
  else width = small ? (r.u(5) + 1) * 8 : r.u32(JXL_DIM);
  return { width, height };
}
// 箱の形 (ISO/IEC 18181-2) なら、jxlc の中身か、jxlp の中身を通し番号の順につないだもの (§5) の先頭を返す。箱の頭だけを読んで進む。
// 【変更 0.800】0.799 までは最初の jxlp の中身だけを見たので、1 つ目の jxlp が短いと、適合するファイルでも大きさの欄が
// 「途中で切れています」となった (0.755 のレビューの P2)。jxlp の先頭 4 バイトは通し番号 (最上位ビットは最後の箱の印)。
// 番号が 0 から 1 つずつ増えているかを確かめ、間に別の箱 (Exif など) があっても飛ばして、JXL_CS_HEAD バイトに届くまでつなぐ。
// ファイル全体は写さない (読むのは箱の頭と、つなぐ分だけ)。
const JXL_CS_HEAD = 64;   // 大きさの欄 (SizeHeader) は印の 2 バイト + 最大 9 バイト。余裕をみて 64 バイト
// JPEG XL の大きさの欄を読むための、符号の頭の数十バイトを取る (箱に入っていれば jxlc・jxlp の箱をつなぐ)
async function jxlCodestreamHead(file: Blob): Promise<{ cs: Uint8Array; container: boolean }> {
  const first = new Uint8Array(await file.slice(0, JXL_CS_HEAD).arrayBuffer());
  if (first[0] === 0xFF && first[1] === 0x0A) return { cs: first, container: false };
  const parts: Uint8Array[] = [];
  let at = 0, got = 0, next = 0, last = false;
  const joined = () => {
    const cs = new Uint8Array(got);
    let o = 0;
    for (const p of parts) { cs.set(p, o); o += p.length; }
    return { cs, container: true };
  };
  for (let n = 0; n < 4096 && at + 8 <= file.size; n++) {
    const h = new DataView(await file.slice(at, at + 16).arrayBuffer());
    let size = h.getUint32(0), head = 8;
    const type = String.fromCharCode(h.getUint8(4), h.getUint8(5), h.getUint8(6), h.getUint8(7));
    if (size === 1) {
      if (h.byteLength < 16) break;
      size = Number(h.getBigUint64(8)); head = 16;
    } else if (size === 0) size = file.size - at;
    if (size < head) break;
    const end = Math.min(at + size, file.size);
    if (type === 'jxlc') {
      if (next) throw new FormatError('JPEG XL の箱に jxlp と jxlc が混ざっています。');
      return { cs: new Uint8Array(await file.slice(at + head, Math.min(at + head + JXL_CS_HEAD, end)).arrayBuffer()), container: true };
    }
    if (type === 'jxlp') {
      if (end < at + head + 4) throw new FormatError('JPEG XL の jxlp の箱が短すぎます (通し番号がありません)。');
      if (last) throw new FormatError('JPEG XL の最後の jxlp の後に、さらに jxlp があります。');
      const word = new DataView(await file.slice(at + head, at + head + 4).arrayBuffer()).getUint32(0);
      const index = word & 0x7FFFFFFF;
      if (index !== next) {
        throw new FormatError('JPEG XL の jxlp の通し番号が' + (index < next ? '重なっているか逆順です' : '抜けています') + ' (' + next + ' のはずが ' + index + ')。');
      }
      next++;
      last = (word >>> 31) === 1;
      const from = at + head + 4, take = Math.min(end - from, JXL_CS_HEAD - got);
      if (take > 0) { parts.push(new Uint8Array(await file.slice(from, from + take).arrayBuffer())); got += take; }
      if (got >= JXL_CS_HEAD || last) return joined();
    }
    at += size;
  }
  if (next) return joined();   // 最後の印の前にファイルが終わった: つないだ分で読む (足りなければ jxlSize が「途中で切れています」)
  throw new FormatError('JPEG XL の箱の中にコードストリーム (jxlc・jxlp) が見つかりません。');
}
// JPEG XR の先頭の IFD (TIFF に似た形。ITU-T T.832 の A.5) の幅 (BC80)・高さ (BC81)
const JXR_PIXFMT_NAMES: Record<number, string> = {
  0x05: 'BlackWhite', 0x08: '8bppGray', 0x0B: '16bppGray', 0x13: '16bppGrayFixedPoint', 0x3E: '16bppGrayHalf', 0x3F: '32bppGrayFixedPoint', 0x11: '32bppGrayFloat',
  0x0C: '24bppBGR', 0x0D: '24bppRGB', 0x0E: '32bppBGR', 0x0F: '32bppBGRA', 0x10: '32bppPBGRA', 0x2D: '32bppRGBA', 0x2E: '32bppPRGBA',
  0x15: '48bppRGB', 0x16: '64bppRGBA', 0x17: '64bppPRGBA', 0x12: '48bppRGBFixedPoint', 0x3B: '48bppRGBHalf', 0x40: '64bppRGBFixedPoint', 0x42: '64bppRGBHalf',
  0x1D: '64bppRGBAFixedPoint', 0x3A: '64bppRGBAHalf', 0x18: '96bppRGBFixedPoint', 0x27: '96bppRGBFloat', 0x41: '128bppRGBFixedPoint', 0x1B: '128bppRGBFloat',
  0x1E: '128bppRGBAFixedPoint', 0x19: '128bppRGBAFloat', 0x1A: '128bppPRGBAFloat', 0x09: '16bppRGB555', 0x0A: '16bppRGB565', 0x14: '32bppRGB101010', 0x3D: '32bppRGBE',
  0x1C: '32bppCMYK', 0x2C: '40bppCMYKAlpha', 0x1F: '64bppCMYK', 0x2F: '80bppCMYKAlpha',
};
// JPEG XR (TIFF に似た形) の IFD から幅・高さ・画素の形式・画像の位置を読む
export function jxrHead(u8: Uint8Array): { width: number; height: number; format: string; imageOffset: number } {
  if (u8.length < 8) throw new FormatError('JPEG XR の先頭の欄が短すぎます。');
  const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  const ifd = dv.getUint32(4, true);
  if (ifd + 2 > u8.length) throw new FormatError('JPEG XR の先頭の欄 (IFD) の位置が壊れています。');
  const n = dv.getUint16(ifd, true);
  let width = 0, height = 0, format = '', imageOffset = -1;
  for (let i = 0; i < n; i++) {
    const e = ifd + 2 + i * 12;
    if (e + 12 > u8.length) break;
    const tag = dv.getUint16(e, true), type = dv.getUint16(e + 2, true);
    // 【修正 0.886】BYTE (型 1) は 1 バイトだけ読む。0.885 までは BYTE も 4 バイトで読み、使わない後ろのバイトが 0 でないと幅・高さを
    // 取り違えた (0.800 の追加レビューの JPEG XR の BYTE 型の寸法)
    const val = type === 1 ? dv.getUint8(e + 8) : type === 3 ? dv.getUint16(e + 8, true) : dv.getUint32(e + 8, true);   // BYTE・SHORT・LONG
    if (tag === 0xBC80) width = val;
    else if (tag === 0xBC81) height = val;
    else if (tag === 0xBC01 && dv.getUint32(e + 4, true) === 16 && val + 16 <= u8.length) format = JXR_PIXFMT_NAMES[u8[val + 15]] || '';
    else if (tag === 0xBCC0) imageOffset = val;   // 【追加 0.825】符号列 (IMAGE_OFFSET) の位置
  }
  if (!width || !height) throw new FormatError('JPEG XR の先頭の欄に画像の大きさがありません。');
  return { width, height, format, imageOffset };
}
// 【追加 0.825】符号列の頭 (ITU-T T.832 の IMAGE_HEADER) から幅・高さを読む。読めなければ null。
// 「WMPHOTO\0」(8 バイト) の後に、版 (4 ビット・1) などの印が 4 バイト続き、3 バイト目の最上位ビットが SHORT_HEADER_FLAG。
// その後に IMAGE_WIDTH_MINUS1・IMAGE_HEIGHT_MINUS1 が、SHORT_HEADER_FLAG なら 16 ビット、でなければ 32 ビットずつ (ビッグエンディアン) 並ぶ。
// 手元の見本 12 種 (jxrlib で作ったもの) で、IFD の大きさと一致することを確かめた
export function jxrCodestreamSize(cs: Uint8Array): { width: number; height: number } | null {
  if (cs.length < 20) return null;
  const SIG = [0x57, 0x4D, 0x50, 0x48, 0x4F, 0x54, 0x4F, 0x00];   // WMPHOTO\0
  for (let i = 0; i < 8; i++) if (cs[i] !== SIG[i]) return null;
  if ((cs[8] >> 4) !== 1) return null;   // 版が 1 でなければ並びが分からないので読まない
  const dv = new DataView(cs.buffer, cs.byteOffset, cs.byteLength);
  return (cs[10] & 0x80) ? { width: dv.getUint16(12) + 1, height: dv.getUint16(14) + 1 } : { width: dv.getUint32(12) + 1, height: dv.getUint32(16) + 1 };
}

/** 先頭の欄を読む。JPEG XL・JPEG XR でなければ null。欄が壊れていれば FormatError */
export async function readJxHead(file: Blob): Promise<JxHead | null> {
  const h = new Uint8Array(await file.slice(0, JXL_JXR_HEAD_BYTES).arrayBuffer());
  const kind = sniffJxlJxr(h);
  if (kind === 'jxl') {
    const { cs, container } = await jxlCodestreamHead(file);
    const s = jxlSize(cs);
    return { kind, width: s.width, height: s.height, detail: container ? 'JPEG XL (箱の形)' : 'JPEG XL (コードストリームのみ)' };
  }
  if (kind === 'jxr') {
    const j = jxrHead(h);
    // 【追加 0.825】復号は IFD でなく符号列の頭の大きさを使うので、上限の検査には両方の大きい方を使う。0.824 までは IFD の値だけで検査し、
    // IFD に小さい値・符号列に巨大な値を書いた細工が検査を素通りして、jxrlib が巨大な画素の領域を確保できた
    if (j.imageOffset >= 0 && j.imageOffset < file.size) {
      const cs = j.imageOffset + 20 <= h.length ? h.subarray(j.imageOffset, j.imageOffset + 20) : new Uint8Array(await file.slice(j.imageOffset, j.imageOffset + 20).arrayBuffer());
      const c = jxrCodestreamSize(cs);
      if (c && c.width * c.height > j.width * j.height) return { kind, width: c.width, height: c.height, detail: 'JPEG XR' + (j.format ? ' (' + j.format + ')' : '') };
    }
    return { kind, width: j.width, height: j.height, detail: 'JPEG XR' + (j.format ? ' (' + j.format + ')' : '') };
  }
  return null;
}

// ---- 部品を起こす (開いたときに初めて。失敗したら次にまた起こし直す) ----
const unpack = unpackGzipBase64;   // 【変更 0.1562】common/base64 の 1 つを使う (0.1561 まではここに同じ 1 行を持っていた)
// wasm は data: URL や fetch で読ませず、展開したバイト列から起こす (locateFile は接続部が URL を組み立てないため。起こすのは common/wasm/bundled-code の startEmscripten)
const moduleOpts = {
  noInitialRun: true,
  locateFile: (p: string) => p,
  print: (s: string) => ignored('部品の知らせは出さない', s),
  printErr: (s: string) => ignored('部品の知らせは出さない (失敗は戻り値で見る)', s),
};
interface JxrMod {
  HEAPU8: Uint8Array; HEAP32: Int32Array;
  _malloc(n: number): number; _free(p: number): void;
  _jxr_decode(data: number, size: number, info: number): number;
}
let jxlPromise: Promise<JxlMod> | null = null;
let jxrPromise: Promise<JxrMod> | null = null;
async function startJxl(): Promise<JxlMod> {
  const instance = await WebAssembly.instantiate(await jxlCompiled());
  return instance.exports as unknown as JxlMod;
}
// 【追加 0.2161】組み立てた部品 (WebAssembly.Module)。本体で使うときも Worker に渡すときも、展開と組み立ては 1 回
let jxlModPromise: Promise<WebAssembly.Module> | null = null;
export function jxlCompiled() {   // 【変更 0.8521】TIFF の JPEG XL 圧縮 (formats/image/tiff-queue) も使う
  if (!jxlModPromise) { jxlModPromise = (async () => WebAssembly.compile(await unpack(await jxlWasmGz())))(); jxlModPromise.catch(() => { jxlModPromise = null; }); }
  return jxlModPromise;
}
async function startJxr(): Promise<JxrMod> {
  const [g, bin] = await Promise.all([unpack(await jxrGlueGz()), unpack(await jxrWasmGz())]);
  const m = await importBundled(bundledDataUrl(bundled(new TextDecoder().decode(g))));
  return startEmscripten(m.default as (o: object) => Promise<JxrMod>, bin, moduleOpts);   // 【変更 0.1151】起こせないときは失敗にする
}
function jxlMod() { if (!jxlPromise) { jxlPromise = startJxl(); jxlPromise.catch(() => { jxlPromise = null; }); } return jxlPromise; }
function jxrMod() { if (!jxrPromise) { jxrPromise = startJxr(); jxrPromise.catch(() => { jxrPromise = null; }); } return jxrPromise; }

// ---- JPEG XR の画素の形式から 8 ビットの RGBA へ ----
// info は jxr_decode の 16 語 (src/vendor/jxr の元の build/wrapper/jxrwasm.c の注釈のとおり)
export interface JxrPixInfo { width: number; height: number; stride: number; bpp: number; ch: number; cf: number; bd: number; grBit: number; bw: number }
const jxrInfoOf = (w: ArrayLike<number>): JxrPixInfo =>
  ({ width: w[1], height: w[2], stride: w[3], bpp: w[4], ch: w[5], cf: w[6], bd: w[7], grBit: w[8], bw: w[9] });
const CF = { Y_ONLY: 0, YUV_420: 1, YUV_422: 2, YUV_444: 3, CMYK: 4, CMYKDIRECT: 5, NCOMPONENT: 6, RGB: 7, RGBE: 8 };
const BD = { B1: 0, B8: 1, B16: 2, B16S: 3, B16F: 4, B32: 5, B32S: 6, B32F: 7, B5: 8, B10: 9, B565: 10, B1ALT: 15 };
const HAS_ALPHA = 0x10, PREMUL = 0x20, BGR = 0x40;
const toSrgb = (v: number) => (v <= 0 ? 0 : v >= 1 ? 1 : v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055);
const half = (h: number) => {
  const e = (h >> 10) & 0x1F, f = h & 0x3FF, s = h & 0x8000 ? -1 : 1;
  if (e === 0) return s * f * 2 ** -24;
  if (e === 31) return f ? NaN : s * Infinity;
  return s * (1 + f / 1024) * 2 ** (e - 15);
};
// 0〜1 の値を 0〜255 に (NaN と範囲の外は端に)
const to8 = (v: number) => Math.round((v !== v ? 0 : v <= 0 ? 0 : v >= 1 ? 1 : v) * 255);

/** jxr_decode が返した画素 (px から stride × height バイト) を 8 ビットの RGBA にする */
export function jxrToRgba(px: Uint8Array, p: JxrPixInfo): JxImage {
  const { width: w, height: h, stride, bpp, ch, cf, bd, grBit } = p;
  if (cf === CF.YUV_420 || cf === CF.YUV_422 || cf === CF.YUV_444) throw new UserError('この JPEG XR の画素の形式 (YUV のまま) には対応していません。');
  const out = new Uint8ClampedArray(w * h * 4);
  const dv = new DataView(px.buffer, px.byteOffset, px.byteLength);
  const hasAlpha = (grBit & HAS_ALPHA) !== 0, premul = (grBit & PREMUL) !== 0, bgr = (grBit & BGR) !== 0;
  let alphaSeen = false, gray = cf === CF.Y_ONLY;
  // 詰めた形式 (1 画素がビットの並び)
  if (bd === BD.B1 || bd === BD.B1ALT) {
    // 白黒。jxrlib の BlackWhite は 1 が白 (bBlackWhite が立っていれば 0 が白)
    const oneIsWhite = !p.bw;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const bit = (px[y * stride + (x >> 3)] >> (7 - (x & 7))) & 1;
      const v = (bit === 1) === oneIsWhite ? 255 : 0, o = (y * w + x) * 4;
      out[o] = out[o + 1] = out[o + 2] = v; out[o + 3] = 255;
    }
    return { width: w, height: h, rgba: out, alpha: false, gray: true };
  }
  if (bd === BD.B5 || bd === BD.B565 || bd === BD.B10) {
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const o = (y * w + x) * 4;
      let r: number, g: number, b: number;
      if (bd === BD.B10) { const v = dv.getUint32(y * stride + x * 4, true); r = ((v >> 20) & 0x3FF) / 1023; g = ((v >> 10) & 0x3FF) / 1023; b = (v & 0x3FF) / 1023; }
      else {
        const v = dv.getUint16(y * stride + x * 2, true);
        if (bd === BD.B5) { r = ((v >> 10) & 31) / 31; g = ((v >> 5) & 31) / 31; b = (v & 31) / 31; }
        else { r = ((v >> 11) & 31) / 31; g = ((v >> 5) & 63) / 63; b = (v & 31) / 31; }
      }
      out[o] = to8(r); out[o + 1] = to8(g); out[o + 2] = to8(b); out[o + 3] = 255;
    }
    return { width: w, height: h, rgba: out, alpha: false, gray: false };
  }
  if (cf === CF.RGBE) {
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const i = y * stride + x * 4, o = (y * w + x) * 4, e = px[i + 3];
      const k = e ? 2 ** (e - 136) : 0;   // (仮数 / 256) × 2^(e − 128)
      out[o] = to8(toSrgb(px[i] * k)); out[o + 1] = to8(toSrgb(px[i + 1] * k)); out[o + 2] = to8(toSrgb(px[i + 2] * k)); out[o + 3] = 255;
    }
    return { width: w, height: h, rgba: out, alpha: false, gray: false };
  }
  // 1 サンプルずつの形式
  const bits = bd === BD.B8 ? 8 : (bd === BD.B16 || bd === BD.B16S || bd === BD.B16F) ? 16 : (bd === BD.B32 || bd === BD.B32S || bd === BD.B32F) ? 32 : 0;
  if (!bits) throw new UserError('この JPEG XR の画素の深さ (' + bd + ') には対応していません。');
  const bytes = bits / 8, slots = Math.floor(bpp / bits);
  if (ch < 1 || slots < ch) throw new FormatError('JPEG XR の画素の形式が壊れています (' + bpp + ' ビット・' + ch + ' 成分)。');
  const linear = bd === BD.B16S || bd === BD.B16F || bd === BD.B32S || bd === BD.B32F;
  const read = (i: number): number => {
    switch (bd) {
      case BD.B8: return px[i] / 255;
      case BD.B16: return dv.getUint16(i, true) / 65535;
      case BD.B16S: return dv.getInt16(i, true) / 8192;          // 固定小数点 (小数 13 ビット)
      case BD.B16F: return half(dv.getUint16(i, true));
      case BD.B32: return dv.getUint32(i, true) / 4294967295;
      case BD.B32S: return dv.getInt32(i, true) / 16777216;      // 固定小数点 (小数 24 ビット)
      default: return dv.getFloat32(i, true);
    }
  };
  const isCmyk = cf === CF.CMYK || cf === CF.CMYKDIRECT;
  const colorCh = isCmyk ? 4 : cf === CF.Y_ONLY ? 1 : (cf === CF.RGB || (cf === CF.NCOMPONENT && ch >= 3)) ? 3 : cf === CF.NCOMPONENT ? 1 : 0;
  if (!colorCh) throw new UserError('この JPEG XR の色の形式 (' + cf + ') には対応していません。');
  const ai = hasAlpha ? ch - 1 : -1;
  if (cf === CF.NCOMPONENT && ch < 3) gray = true;
  for (let y = 0; y < h; y++) {
    const row = y * stride;
    for (let x = 0; x < w; x++) {
      const base = row + x * slots * bytes, o = (y * w + x) * 4;
      const s = (k: number) => read(base + k * bytes);
      let a = ai >= 0 ? s(ai) : 1;
      if (!(a >= 0)) a = 0; else if (a > 1) a = 1;
      if (isCmyk) {
        const c8 = to8(s(0)), m8 = to8(s(1)), y8 = to8(s(2)), k8 = to8(s(3));
        out[o] = 255 - Math.min(255, c8 + k8); out[o + 1] = 255 - Math.min(255, m8 + k8); out[o + 2] = 255 - Math.min(255, y8 + k8);
      } else {
        let r: number, g: number, b: number;
        if (colorCh === 1) r = g = b = s(0);
        else if (bgr) { b = s(0); g = s(1); r = s(2); }
        else { r = s(0); g = s(1); b = s(2); }
        if (premul && a > 0) { r /= a; g /= a; b /= a; }
        if (linear) { r = toSrgb(r); g = toSrgb(g); b = toSrgb(b); }
        out[o] = to8(r); out[o + 1] = to8(g); out[o + 2] = to8(b);
      }
      out[o + 3] = to8(a);
      if (out[o + 3] !== 255) alphaSeen = true;
    }
  }
  return { width: w, height: h, rgba: out, alpha: alphaSeen, gray };
}

const JXR_ERRORS: Record<number, string> = {
  [-1]: '復号に失敗しました', [-2]: 'jxrlib が対応していない機能です', [-101]: 'メモリーが足りません', [-103]: 'データが途中で切れています',
  [-104]: '画像の欄の値が不正です', [-105]: '画像の欄の値が不正です', [-106]: '対応していない画素の形式です', [-107]: '対応していない符号化の版です',
  [-114]: '対応していない符号化の版です',
};

// ---- 復号 ----
/** 上限を確かめてから復号し、8 ビットの RGBA を返す。maxPixels を渡すとその画素数で断る (縮小画像用) */
export async function decodeJxlJxr(file: Blob, opts?: { maxPixels?: number }): Promise<JxImage> {
  if (file.size > JXL_JXR_FILE_BYTES) throw new UserError('ファイルが大きすぎます (' + mbText(file.size) + '。上限は ' + mbText(JXL_JXR_FILE_BYTES) + ')。');
  const head = await readJxHead(file);
  if (!head) throw new FormatError('中身が JPEG XL でも JPEG XR でもありません (先頭の印が合いません)。');
  const px = head.width * head.height;
  const limit = Math.min(head.kind === 'jxl' ? JXL_PIXELS : JXR_PIXELS, opts?.maxPixels ? opts.maxPixels : Infinity);
  if (px > limit) {
    // 縮小画像だけの上限で断るときは、壊れた印でなく「省略」の印を出す (showTiffThumbnailError の TIFF_THUMB_SKIPPED)
    if (opts?.maxPixels && px <= (head.kind === 'jxl' ? JXL_PIXELS : JXR_PIXELS)) {
      throw Object.assign(new UserError('大きい画像のため縮小画像を省略しました。'), { code: 'TIFF_THUMB_SKIPPED' });
    }
    throw new UserError('画像が大きすぎて表示できません (' + head.width + ' × ' + head.height + ' px。上限は ' + (limit / 1e4).toLocaleString('ja-JP') + ' 万画素)。');
  }
  const u8 = new Uint8Array(await file.arrayBuffer());
  return head.kind === 'jxl' ? decodeJxl(u8) : decodeJxr(u8);
}
async function decodeJxl(u8: Uint8Array): Promise<JxImage> {
  // 【変更 0.2161】画面 (window.QdJxlWorker のあるとき) では Worker で復号する。単体試験 (Node) と Worker を起こせないときは今までどおり本体で
  const W = typeof window !== 'undefined' ? window.QdJxlWorker : undefined;
  if (W) return JxlWorkerRun.decode(W, u8);
  const m = await jxlMod();
  try { return jxlDecodeWith(m, u8); }
  catch (e) { if (e instanceof JxlTrap) jxlPromise = null; throw e; }   // 部品の中で止まったら (panic・メモリー不足の trap)、次は起こし直す
}
/**
 * 【追加 0.2161】JPEG XL の復号の Worker (jxl-worker.ts)。1 つを使い回し、1 件ずつ渡す。部品 (WebAssembly.Module) は起こした最初の 1 回だけ渡す。
 * Worker が落ちた (onerror)・結果を受け取れない (onmessageerror) ときは、その Worker を止めて失敗にし、次は起こし直す
 */
export const JxlWorkerRun = {
  worker: null as Worker | null,
  sent: false,
  tail: Promise.resolve() as Promise<unknown>,
  decode(W: new () => Worker, u8: Uint8Array): Promise<JxImage> {
    const run = JxlWorkerRun.tail.then(() => JxlWorkerRun._one(W, u8));
    JxlWorkerRun.tail = run.catch(e => ignored('順番待ちの列は止めない (失敗は呼んだ側へ返る)', e));
    return run;
  },
  drop() {
    const w = JxlWorkerRun.worker;
    JxlWorkerRun.worker = null; JxlWorkerRun.sent = false;
    if (w) { w.onmessage = null; w.onerror = null; w.onmessageerror = null; w.terminate(); }
  },
  // JPEG XL を Worker 1 つで読む (WebAssembly は初めの 1 回だけ渡す)
  async _one(W: new () => Worker, u8: Uint8Array): Promise<JxImage> {
    const module = JxlWorkerRun.sent ? null : await jxlCompiled();
    if (!JxlWorkerRun.worker) JxlWorkerRun.worker = new W();
    const w = JxlWorkerRun.worker;
    const buf = u8.byteOffset === 0 && u8.byteLength === u8.buffer.byteLength ? u8.buffer : u8.slice().buffer;
    return new Promise<JxImage>((resolve, reject) => {
      const fail = (msg: string) => { JxlWorkerRun.drop(); reject(new FormatError(msg)); };
      w.onmessage = (e: MessageEvent) => {
        w.onmessage = null; w.onerror = null; w.onmessageerror = null;
        const d = e.data as { ok: boolean; kind?: string; message?: string; width: number; height: number; rgba: Uint8ClampedArray; alpha: boolean; gray: boolean };
        if (d.ok) { resolve({ width: d.width, height: d.height, rgba: d.rgba, alpha: d.alpha, gray: d.gray }); return; }
        if (d.kind === 'user') reject(new UserError(d.message || 'JPEG XL を読めません。'));
        else reject(new FormatError(d.message || 'JPEG XL を復号できません。'));
      };
      w.onerror = (ev: ErrorEvent) => { ev.preventDefault(); fail('JPEG XL を復号できません (' + (ev.message || 'Worker が止まりました') + ')。'); };
      w.onmessageerror = () => fail('JPEG XL を復号できません (Worker からの結果を受け取れませんでした)。');
      w.postMessage(module ? { module, buf } : { buf }, [buf as ArrayBuffer]);
      JxlWorkerRun.sent = true;
    });
  },
};
// JPEG XR を WebAssembly で読み、画素の形式から 8 ビットの RGBA にする
async function decodeJxr(u8: Uint8Array): Promise<JxImage> {
  const m = await jxrMod();
  let inPtr = 0, infoPtr = 0, pxPtr = 0;
  try {
    inPtr = m._malloc(u8.length) >>> 0;
    infoPtr = m._malloc(64) >>> 0;
    if (!inPtr || !infoPtr) throw new UserError('JPEG XR を読むメモリーが足りません。');
    m.HEAPU8.set(u8, inPtr);
    pxPtr = m._jxr_decode(inPtr, u8.length, infoPtr) >>> 0;
    const words = m.HEAP32.slice(infoPtr >> 2, (infoPtr >> 2) + 16);   // 復号でメモリーが増えると HEAP32 は作り直されるので、呼んだ後に引く
    if (!pxPtr) {
      const why = JXR_ERRORS[words[0]] || '誤り番号 ' + words[0];
      throw new FormatError('JPEG XR を復号できません (' + why + ')。');
    }
    const info = jxrInfoOf(words);
    const bytes = info.stride * info.height;
    if (bytes > JXR_DECODE_BYTES) throw new UserError('JPEG XR の画素が大きすぎます (' + mbText(bytes) + ')。');
    return jxrToRgba(m.HEAPU8.subarray(pxPtr, pxPtr + bytes), info);
  } catch (e: any) {
    if (e instanceof FormatError || e instanceof UserError) throw e;
    jxrPromise = null;   // 部品の中で止まった (RuntimeError) ら、次は起こし直す
    throw new FormatError('JPEG XR を復号できません (' + errorDetail(e, 120) + ')。');
  } finally {
    if (jxrPromise) {
      try { if (pxPtr) m._free(pxPtr); if (inPtr) m._free(inPtr); if (infoPtr) m._free(infoPtr); }
      catch (e) { jxrPromise = null; ignored('止まった部品は捨てて起こし直す', e); }
    }
  }
}

// ---- 画面に渡す (BMP か PNG) ----
const abort = () => Object.assign(new Error('取り消しました。'), { name: 'AbortError' });
// RGBA を PNG にする (maxSide より大きければ縮める)
async function rgbaToPng(img: JxImage, maxSide: number): Promise<Blob> {
  const src = document.createElement('canvas');
  src.width = img.width; src.height = img.height;
  // 【変更 0.2121】CPU で描く canvas (willReadFrequently) にする。GPU の canvas は toBlob で絵を GPU から読み戻すのを本体が同期で待ち、
  //   PC の Edge で一覧の縮小画像 1 枚の toBlob が 4〜6 秒戻らなかった (43 回目のレビュー)。図面の縮小画像 (0.1738) と同じ作り
  const sctx = src.getContext('2d', { willReadFrequently: true });
  if (!sctx) throw new Error('画像を描く領域を用意できませんでした。');
  sctx.putImageData(new ImageData(img.rgba as Uint8ClampedArray<ArrayBuffer>, img.width, img.height), 0, 0);
  let cv = src;
  const scale = maxSide ? Math.min(1, maxSide / Math.max(img.width, img.height)) : 1;
  if (scale < 1) {
    cv = document.createElement('canvas');
    cv.width = Math.max(1, Math.round(img.width * scale)); cv.height = Math.max(1, Math.round(img.height * scale));
    const ctx = cv.getContext('2d', { willReadFrequently: true });
    if (!ctx) throw new Error('画像を描く領域を用意できませんでした。');
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(src, 0, 0, cv.width, cv.height);
    src.width = src.height = 0;
  }
  const blob: Blob | null = await new Promise(res => cv.toBlob(res, 'image/png'));
  cv.width = cv.height = 0;
  if (!blob) throw new Error('PNG にできませんでした (画像が大きすぎる可能性があります)。');
  return blob;
}

export const JxlJxr = {
  isName(name: string | null | undefined) { return NAME_RE.test(String(name || '')); },
  /** ファイルの先頭 12 バイトで見分ける (拡張子は見ない) */
  async kindOf(file: Blob): Promise<JxKind | null> {
    return sniffJxlJxr(new Uint8Array(await file.slice(0, 12).arrayBuffer()));
  },
  label(kind: JxKind | null, name?: string) {
    if (kind) return LABEL[kind];
    return /\.jxl$/i.test(String(name || '')) ? 'JPEG XL' : 'JPEG XR';
  },
  readHead: readJxHead,

  // 復号は 1 件ずつ並べる (主表示と縮小画像が同時に wasm を使わないように)
  tail: Promise.resolve() as Promise<unknown>,
  // 主表示に出したものを新しい順に 2 件だけ覚える (← → で行き来するとき)
  cache: new Map<Blob, Promise<Blob>>(),
  CACHE_MAX: 2,

  /**
   * 画面に出せる画像 (透明が無ければ BMP、あれば PNG) にする。maxSide を渡すと長辺をそれ以下に縮めた PNG (縮小画像用)。
   * stale が true を返すようになったら、順番が来た時点でやめる (AbortError)。
   */
  toBlob(file: Blob, opts?: { maxSide?: number; stale?: () => boolean }): Promise<Blob> {
    const o = opts || {};
    const remember = !o.maxSide;
    if (remember) {
      const hit = JxlJxr.cache.get(file);
      if (hit) {
        JxlJxr.cache.delete(file); JxlJxr.cache.set(file, hit);
        // 【修正 0.760】覚えてある Promise の stale は、それを作った (前の) 呼び出しのもの。前の表示が取り消し済みで AbortError で終わっても、
        // 今の呼び出しはまだ有効なら、作り直す。0.755 までは、大きい写真の復号中に別の写真へ移ってすぐ戻ると、戻った写真が出なかった
        // (AbortError は表示側が黙って捨てるため、エラーも出なかった)
        return hit.catch(e => {
          if (e && e.name === 'AbortError' && !(o.stale && o.stale())) return JxlJxr.toBlob(file, o);
          throw e;
        });
      }
    }
    const run = JxlJxr.tail.then(() => JxlJxr._toBlob(file, o.maxSide || 0, o.stale));
    JxlJxr.tail = run.catch(e => ignored('順番待ちの列は止めない (失敗は呼んだ側へ run で返る)', e));
    if (remember) {
      JxlJxr.cache.set(file, run);
      for (const k of JxlJxr.cache.keys()) { if (JxlJxr.cache.size <= JxlJxr.CACHE_MAX) break; JxlJxr.cache.delete(k); }
      // 【修正 0.886】失敗したら、覚えてあるのがこの Promise のときだけ消す。0.885 までは無条件に消し、同じファイルの古い復号の失敗が、
      // 後から覚えた新しい復号まで消した (0.800 の追加レビューの JXL キャッシュ失敗競合)
      run.catch(() => { if (JxlJxr.cache.get(file) === run) JxlJxr.cache.delete(file); });
    }
    return run;
  },
  async _toBlob(file: Blob, maxSide: number, stale?: () => boolean): Promise<Blob> {
    if (stale && stale()) throw abort();
    const img = await decodeJxlJxr(file, maxSide ? { maxPixels: JXL_JXR_THUMB_PIXELS } : undefined);
    if (stale && stale()) throw abort();
    if (maxSide || img.alpha) return rgbaToPng(img, maxSide);
    const bmp = rgbaToBmp(img.rgba, img.width, img.height, img.gray ? 8 : 24);
    return new Blob([bmp], { type: 'image/bmp' });
  },
};
