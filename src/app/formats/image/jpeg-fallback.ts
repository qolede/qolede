// =================================================================================================
// 【追加 0.1122】ブラウザで読めない JPEG の予備 (JpegFallback)
//
// Chrome・Edge は、算術符号の JPEG (SOF9〜11) と 12 ビットの JPEG を、大きさだけ読んで中身を描かない (白いまま。createImageBitmap は
// 「decoded できない」で断る)。可逆 JPEG (SOF3) も環境による。こうした JPEG は、写真の電子納品の古い機器・医用の機器などで出ることがある。
//   ・見分け: 先頭の印を SOF までたどり (JPEG_SNIFF_BYTES まで)、算術符号・可逆・8 ビットでない、のどれかなら候補にする。
//     候補だけ createImageBitmap で試し (ふつうの JPEG は今までどおり試さずに <img> に任せる)、読めなければ予備で描く。
//   ・予備: libjpeg-turbo 3.x を WASM にした @cornerstonejs/codec-libjpeg-turbo-8bit 1.2.8 の復号の版 (約 100 KB の gzip)。
//     8 ビットの算術符号・可逆・CMYK を読む。12 ビットはこの部品では読めないので、理由を出す。
//   ・描いた画素は PNG にして、今までの写真の表示に渡す (拡大・印刷・比べるなどはそのまま)。EXIF の向きは PNG に入らないので、ここで回す。
//   ・どこへも送らない。部品はこの JPEG を開いたときに初めて展開する。
// =================================================================================================
import ljtGlueGz from '../../../vendor/ljt/ljt.glue.gz.b64.txt?raw';
import ljtWasmGz from '../../../vendor/ljt/ljt.wasm.gz.b64.txt?raw';
import { bundled, bundledDataUrl, importBundled } from '../../../common/bundled-code';
import { FormatError } from '../../../common/errors';
import { ignored } from '../../../common/ignore';
import { JPEG_FALLBACK_PIXELS, JPEG_SNIFF_BYTES } from '../../../common/limits';

/** 先頭の印から分かる JPEG の作り */
export interface JpegKind { sof: number; precision: number; components: number; width: number; height: number; arithmetic: boolean; lossless: boolean; orientation: number }

/** JPEG の先頭を SOF までたどる。JPEG でなければ null */
export function jpegKindOf(b: Uint8Array): JpegKind | null {
  if (b.length < 4 || b[0] !== 0xFF || b[1] !== 0xD8) return null;
  let p = 2, orientation = 1;
  while (p + 4 <= b.length) {
    if (b[p] !== 0xFF) return null;
    const m = b[p + 1];
    if (m === 0xFF) { p++; continue; }
    if (m === 0xD8 || m === 0x01 || (m >= 0xD0 && m <= 0xD7)) { p += 2; continue; }
    const len = (b[p + 2] << 8) | b[p + 3];
    if (len < 2) return null;
    // EXIF の向き (APP1)
    if (m === 0xE1 && p + 4 + len - 2 <= b.length && b[p + 4] === 0x45 && b[p + 5] === 0x78 && b[p + 6] === 0x69 && b[p + 7] === 0x66) orientation = exifOrientation(b.subarray(p + 10, p + 2 + len)) || 1;
    // SOF0〜15 (DHT C4・JPG C8・DAC CC を除く)
    if (m >= 0xC0 && m <= 0xCF && m !== 0xC4 && m !== 0xC8 && m !== 0xCC) {
      if (p + 10 > b.length) return null;
      return { sof: m - 0xC0, precision: b[p + 4], height: (b[p + 5] << 8) | b[p + 6], width: (b[p + 7] << 8) | b[p + 8], components: b[p + 9],
        arithmetic: m >= 0xC9, lossless: m === 0xC3 || m === 0xC7 || m === 0xCB || m === 0xCF, orientation };
    }
    if (m === 0xDA) return null;
    p += 2 + len;
  }
  return null;
}
function exifOrientation(t: Uint8Array): number {
  if (t.length < 8) return 0;
  const le = t[0] === 0x49;
  const u16 = (o: number) => o + 2 <= t.length ? (le ? t[o] | (t[o + 1] << 8) : (t[o] << 8) | t[o + 1]) : 0;
  const u32 = (o: number) => o + 4 <= t.length ? (le ? (t[o] | (t[o + 1] << 8) | (t[o + 2] << 16) | (t[o + 3] << 24)) >>> 0 : ((t[o] << 24) | (t[o + 1] << 16) | (t[o + 2] << 8) | t[o + 3]) >>> 0) : 0;
  const ifd = u32(4), n = u16(ifd);
  for (let i = 0; i < n; i++) { const e = ifd + 2 + i * 12; if (u16(e) === 0x0112) return u16(e + 8); }
  return 0;
}
/** 読み取り結果に残す作りの名前 */
export const jpegKindLabel = (k: JpegKind) => [k.arithmetic ? '算術符号' : '', k.lossless ? '可逆' : '', k.precision !== 8 ? k.precision + ' ビット' : ''].filter(Boolean).join('・') || 'SOF' + k.sof;
/** ブラウザが描けないかもしれない JPEG (算術符号・可逆・8 ビットでない) */
export const needsCheck = (k: JpegKind | null) => !!k && (k.arithmetic || k.lossless || k.precision !== 8);

// ---- 部品 ----
interface LjtDecoder { getEncodedBuffer(n: number): Uint8Array; decode(): void; getFrameInfo(): { width: number; height: number; bitsPerSample: number; componentCount: number }; getDecodedBuffer(): Uint8Array; delete(): void }
interface LjtMod { JPEGDecoder: new () => LjtDecoder }
const unpack = async (b64: string) => {
  const gz = Uint8Array.from(atob(b64.replace(/\s+/g, '')), c => c.charCodeAt(0));
  return new Uint8Array(await new Response(new Blob([gz]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer());
};
let modPromise: Promise<LjtMod> | null = null;
async function start(): Promise<LjtMod> {
  const [g, bin] = await Promise.all([unpack(ljtGlueGz), unpack(ljtWasmGz)]);
  const m = await importBundled(bundledDataUrl(bundled(new TextDecoder().decode(g))));
  return (m.default as (o: object) => Promise<LjtMod>)({
    locateFile: (p: string) => p,
    print: (s: string) => ignored('部品の知らせは出さない', s),
    printErr: (s: string) => ignored('部品の知らせは出さない (失敗は例外で見る)', s),
    instantiateWasm: (imports: WebAssembly.Imports, done: (i: WebAssembly.Instance, m: WebAssembly.Module) => void) => {
      WebAssembly.instantiate(bin, imports).then(r => done(r.instance, r.module));
      return {};
    },
  });
}
function mod() { if (!modPromise) { modPromise = start(); modPromise.catch(() => { modPromise = null; }); } return modPromise; }

/** 復号した画素 (1・3・4 成分の 8 ビット) を RGBA にする。4 成分は Adobe の反転 CMYK として 255 − 合わせた値で RGB に */
export function toRgba(d: Uint8Array, w: number, h: number, comps: number): Uint8ClampedArray {
  const out = new Uint8ClampedArray(w * h * 4);
  for (let i = 0, j = 0; i < w * h; i++, j += comps) {
    let r, g, bl;
    if (comps === 1) r = g = bl = d[j];
    else if (comps === 3) { r = d[j]; g = d[j + 1]; bl = d[j + 2]; }
    else { const k = d[j + 3]; r = (d[j] * k) / 255; g = (d[j + 1] * k) / 255; bl = (d[j + 2] * k) / 255; }
    out[4 * i] = r; out[4 * i + 1] = g; out[4 * i + 2] = bl; out[4 * i + 3] = 255;
  }
  return out;
}

export const JpegFallback = {
  /** 先頭を読んで作りを見る */
  async kindOf(file: Blob): Promise<JpegKind | null> {
    return jpegKindOf(new Uint8Array(await file.slice(0, JPEG_SNIFF_BYTES).arrayBuffer()));
  },
  /** ブラウザが描けるか (候補だけ試す) */
  async browserCan(file: Blob): Promise<boolean> {
    try { const bm = await createImageBitmap(file); const ok = bm.width > 0; bm.close(); return ok; } catch (e) { ignored('ブラウザが描けない JPEG', e); return false; }
  },
  /** 予備の部品で描いて PNG にする */
  async toPng(file: Blob, k: JpegKind, opts: { stale?: () => boolean } = {}): Promise<Blob> {
    if (k.precision !== 8) throw new FormatError(k.precision + ' ビットの JPEG は表示できません (8 ビットだけ読めます)。');
    if (k.width * k.height > JPEG_FALLBACK_PIXELS) throw new FormatError('画像が大きすぎます (' + k.width + '×' + k.height + ')。');
    const M = await mod();
    const data = new Uint8Array(await file.arrayBuffer());
    if (opts.stale && opts.stale()) throw Object.assign(new Error('中止しました'), { name: 'AbortError' });
    const dec = new M.JPEGDecoder();
    let rgba: Uint8ClampedArray, w: number, h: number;
    try {
      dec.getEncodedBuffer(data.length).set(data);
      try { dec.decode(); } catch (e) { throw new FormatError('JPEG を読めませんでした (壊れているか、対応していない作りです)。'); }
      const fi = dec.getFrameInfo();
      w = fi.width; h = fi.height;
      rgba = toRgba(dec.getDecodedBuffer(), w, h, fi.componentCount);
    } finally { dec.delete(); }
    // EXIF の向き (PNG には入らないので、ここで回す)
    const o = k.orientation, swap = o >= 5 && o <= 8;
    const src = new OffscreenCanvas(w, h);
    src.getContext('2d')!.putImageData(new ImageData(rgba as Uint8ClampedArray<ArrayBuffer>, w, h), 0, 0);
    const c = new OffscreenCanvas(swap ? h : w, swap ? w : h), x = c.getContext('2d')!;
    const T: Record<number, [number, number, number, number, number, number]> = {
      2: [-1, 0, 0, 1, w, 0], 3: [-1, 0, 0, -1, w, h], 4: [1, 0, 0, -1, 0, h],
      5: [0, 1, 1, 0, 0, 0], 6: [0, 1, -1, 0, h, 0], 7: [0, -1, -1, 0, h, w], 8: [0, -1, 1, 0, 0, w],
    };
    if (T[o]) x.setTransform(...T[o]);
    x.drawImage(src, 0, 0);
    return c.convertToBlob({ type: 'image/png' });
  },
};
