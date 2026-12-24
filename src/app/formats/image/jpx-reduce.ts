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
import ojGlueGz from '../../../vendor/oj/oj.glue.br.b64.txt?pack';
import ojWasmGz from '../../../vendor/oj/oj.wasm.br.b64.txt?pack';
import { bundled, bundledDataUrl, importBundled, startEmscripten } from '../../../common/bundled-code';
import { FormatError } from '../../../common/errors';
import { ignored } from '../../../common/ignore';
import type { JpxInfo } from './jpx';
import { unpackGzipBase64 } from '../../../common/base64';   // 【追加 0.1241】
import { takeResult, withKernels } from '../../../common/kernels';   // 【追加 0.10717】

interface OjDecoder {   // OpenJPEG の復号器のうち使う口
  getEncodedBuffer(n: number): Uint8Array;
  decodeSubResolution(level: number, layer: number): void;
  getDecodedBuffer(): Uint8Array;
  delete(): void;
}
interface OjMod { J2KDecoder: new () => OjDecoder }   // OpenJPEG の接続部のうち使う口

const unpack = unpackGzipBase64;   // 【変更 0.1562】common/base64 の 1 つを使う (0.1561 まではここに同じ 1 行を持っていた)
let modPromise: Promise<OjMod> | null = null;
async function start(): Promise<OjMod> {   // JPEG 2000 の部品 (OpenJPEG) を起こす
  const [g, bin] = await Promise.all([unpack(await ojGlueGz()), unpack(await ojWasmGz())]);
  const m = await importBundled(bundledDataUrl(bundled(new TextDecoder().decode(g))));
  return startEmscripten(m.default as (o: object) => Promise<OjMod>, bin, {   // 【変更 0.1151】起こせないときは失敗にする
    locateFile: (p: string) => p,
    print: (s: string) => ignored('部品の知らせ (タイルごとの [INFO]) は出さない', s),
    printErr: (s: string) => ignored('部品の知らせは出さない (失敗は例外で見る)', s),
  });
}
function mod() { if (!modPromise) { modPromise = start(); modPromise.catch(() => { modPromise = null; }); } return modPromise; }   // JPEG 2000 の部品 (初めてのときだけ起こす。失敗したら次に起こし直す)

/** 段 level で復号したときの大きさ (OpenJPEG と同じく切り上げ。画像の原点は 0 として扱う) */
export const sizeAt = (w: number, h: number, level: number) => ({ width: Math.ceil(w / 2 ** level), height: Math.ceil(h / 2 ** level) });

/** この JPEG 2000 を縮めた解像度で復号できる作りか */
export const canReduce = (i: JpxInfo) => i.levels > 0 && !i.palette && !i.subsampled && i.components >= 1 && i.components <= 4 && i.bits <= 16;

/** 画素数が target 以下になる最も小さい段 (縮めすぎない)。段が足りなければ一番小さい段 (= levels) */
export function pickLevel(i: JpxInfo, target: number): number {
  for (let l = 0; l < i.levels; l++) { const s = sizeAt(i.width, i.height, l); if (s.width * s.height <= target) return l; }
  return i.levels;
}

/** 復号した画素 (成分を並べた形。8 ビット以下は 1 バイト、それより上は 2 バイトのリトルエンディアン) を RGBA にする。
 *  【変更 0.10717】計算は Rust (rust/kernels/src/jpx.rs の jpx_rgba)。0.10716 までの TypeScript は tests/unit/ref/jpx-ts.ts */
export function jpxToRgba(d: Uint8Array, w: number, h: number, comps: number, bits: number, signed: boolean, enumcs: number): Uint8ClampedArray {
  return withKernels((k, put) => {
    const p = put(d);
    if (!k.jpx_rgba(p.ptr, p.len, w, h, comps, bits, signed ? 1 : 0, enumcs)) throw new RangeError('Offset is outside the bounds of the DataView');
    const b = takeResult(k);
    return new Uint8ClampedArray(b.buffer, b.byteOffset, b.length);
  });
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
      try { dec.decodeSubResolution(level, 0); } catch (e) { throw new FormatError('JPEG 2000 を読めませんでした (壊れているか、対応していない作りです)。', { cause: e }); }
      const d = dec.getDecodedBuffer();
      const need = width * height * info.components * (info.bits > 8 ? 2 : 1);
      if (d.length < need) throw new FormatError('JPEG 2000 を読めませんでした (復号した大きさが合いません)。');
      return { rgba: jpxToRgba(d, width, height, info.components, info.bits, info.signed, info.enumcs), width, height };
    } finally { dec.delete(); }
  },
};
