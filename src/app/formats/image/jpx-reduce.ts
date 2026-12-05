// =================================================================================================
// 【追加 0.1123】大きな JPEG 2000 を縮めた解像度で直接復号する (JpxReduce)
//
// JPEG 2000 はウェーブレットの段ごとに、1/2・1/4・1/8… の大きさの画像を持っている。PDFium の復号は常に元の大きさで
// 復号してから縮めるので、1.2 億画素を超えるもの (オルソ画像など) は断り、6 千万画素を超えるものは重かった。
// OpenJPEG の「縮めた解像度で復号する」(reduce) を使えば、画面に要る大きさだけを復号できる。
//   ・部品: OpenJPEG を WASM にした @cornerstonejs/codec-openjpeg 1.3.6 の復号の版 (約 100 KB の gzip)。開いたときに初めて展開する。
//   ・使うのは、縮める必要があり (元が JPX_VIEW_PIXELS を超える、または縮小画像)、ふつうの作り (色の表 pclr・成分の間引き・
//     段の無いもの以外) のときだけ。ほかは今までどおり PDFium で描く。
//   ・成分は 1 = 灰色、2 = 灰色 + 透明、3 = RGB (sYCC なら RGB に直す)、4 = RGB + 透明 (CMYK なら素朴に RGB に)。
//     8 ビットを超えるもの・符号付きは 8 ビットに直す。透明は白地に重ねる (PDFium の描き方と同じ)。
// =================================================================================================
import ojGlueGz from '../../../vendor/oj/oj.glue.gz.b64.txt?raw';
import ojWasmGz from '../../../vendor/oj/oj.wasm.gz.b64.txt?raw';
import { bundled, bundledDataUrl, importBundled } from '../../../common/bundled-code';
import { FormatError } from '../../../common/errors';
import { ignored } from '../../../common/ignore';
import type { JpxInfo } from './jpx';

interface OjDecoder {
  getEncodedBuffer(n: number): Uint8Array;
  decodeSubResolution(level: number, layer: number): void;
  getDecodedBuffer(): Uint8Array;
  delete(): void;
}
interface OjMod { J2KDecoder: new () => OjDecoder }

const unpack = async (b64: string) => {
  const gz = Uint8Array.from(atob(b64.replace(/\s+/g, '')), c => c.charCodeAt(0));
  return new Uint8Array(await new Response(new Blob([gz]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer());
};
let modPromise: Promise<OjMod> | null = null;
async function start(): Promise<OjMod> {
  const [g, bin] = await Promise.all([unpack(ojGlueGz), unpack(ojWasmGz)]);
  const m = await importBundled(bundledDataUrl(bundled(new TextDecoder().decode(g))));
  return (m.default as (o: object) => Promise<OjMod>)({
    locateFile: (p: string) => p,
    print: (s: string) => ignored('部品の知らせ (タイルごとの [INFO]) は出さない', s),
    printErr: (s: string) => ignored('部品の知らせは出さない (失敗は例外で見る)', s),
    instantiateWasm: (imports: WebAssembly.Imports, done: (i: WebAssembly.Instance, m: WebAssembly.Module) => void) => {
      WebAssembly.instantiate(bin, imports).then(r => done(r.instance, r.module));
      return {};
    },
  });
}
function mod() { if (!modPromise) { modPromise = start(); modPromise.catch(() => { modPromise = null; }); } return modPromise; }

/** 段 level で復号したときの大きさ (OpenJPEG と同じく切り上げ。画像の原点は 0 として扱う) */
export const sizeAt = (w: number, h: number, level: number) => ({ width: Math.ceil(w / 2 ** level), height: Math.ceil(h / 2 ** level) });

/** この JPEG 2000 を縮めた解像度で復号できる作りか */
export const canReduce = (i: JpxInfo) => i.levels > 0 && !i.palette && !i.subsampled && i.components >= 1 && i.components <= 4 && i.bits <= 16;

/** 画素数が target 以下になる最も小さい段 (縮めすぎない)。段が足りなければ一番小さい段 (= levels) */
export function pickLevel(i: JpxInfo, target: number): number {
  for (let l = 0; l < i.levels; l++) { const s = sizeAt(i.width, i.height, l); if (s.width * s.height <= target) return l; }
  return i.levels;
}

/** 復号した画素 (成分を並べた形。8 ビット以下は 1 バイト、それより上は 2 バイトのリトルエンディアン) を RGBA にする */
export function toRgba(d: Uint8Array, w: number, h: number, comps: number, bits: number, signed: boolean, enumcs: number): Uint8ClampedArray {
  const n = w * h, out = new Uint8ClampedArray(n * 4);
  const wide = bits > 8;
  const v16 = wide ? new DataView(d.buffer, d.byteOffset, d.byteLength) : null;
  const max = 2 ** bits - 1, half = signed ? 2 ** (bits - 1) : 0;
  const k = 255 / max;
  const at = (j: number) => {
    let v = wide ? (signed ? v16!.getInt16(2 * j, true) : v16!.getUint16(2 * j, true)) : (signed ? (d[j] << 24) >> 24 : d[j]);
    v += half;
    return v * k;
  };
  for (let i = 0, j = 0; i < n; i++, j += comps) {
    let r: number, g: number, b: number, a = 255;
    if (comps <= 2) { r = g = b = at(j); if (comps === 2) a = at(j + 1); }
    else {
      r = at(j); g = at(j + 1); b = at(j + 2);
      if (comps === 4) {
        if (enumcs === 12) { const kk = 255 - at(j + 3); r = (255 - r) * kk / 255; g = (255 - g) * kk / 255; b = (255 - b) * kk / 255; }
        else a = at(j + 3);
      }
      if (enumcs === 18) {   // sYCC → sRGB (色差は 128 が中心)
        const y = r, cb = g - 128, cr = b - 128;
        r = y + 1.402 * cr; g = y - 0.344136 * cb - 0.714136 * cr; b = y + 1.772 * cb;
      }
    }
    if (a < 255) { const t = a / 255; r = r * t + 255 * (1 - t); g = g * t + 255 * (1 - t); b = b * t + 255 * (1 - t); }
    out[4 * i] = r; out[4 * i + 1] = g; out[4 * i + 2] = b; out[4 * i + 3] = 255;
  }
  return out;
}

export const JpxReduce = {
  /** 段 level で復号して RGBA にする。u8 はファイル全体 (jp2 なら中のコードストリームだけを部品に渡す) */
  async decode(u8: Uint8Array, info: JpxInfo, level: number): Promise<{ rgba: Uint8ClampedArray; width: number; height: number }> {
    const M = await mod();
    const cs = u8.subarray(info.codestream);
    const { width, height } = sizeAt(info.width, info.height, level);
    const dec = new M.J2KDecoder();
    try {
      dec.getEncodedBuffer(cs.length).set(cs);
      try { dec.decodeSubResolution(level, 0); } catch (e) { throw new FormatError('JPEG 2000 を読めませんでした (壊れているか、対応していない作りです)。'); }
      const d = dec.getDecodedBuffer();
      const need = width * height * info.components * (info.bits > 8 ? 2 : 1);
      if (d.length < need) throw new FormatError('JPEG 2000 を読めませんでした (復号した大きさが合いません)。');
      return { rgba: toRgba(d, width, height, info.components, info.bits, info.signed, info.enumcs), width, height };
    } finally { dec.delete(); }
  },
};
