// =================================================================================================
// 【追加 0.1123】大きな JPEG 2000 を縮めた解像度で直接復号する (JpxReduce)
//
// JPEG 2000 はウェーブレットの段ごとに、1/2・1/4・1/8… の大きさの画像を持っている。PDFium の復号は常に元の大きさで
// 復号してから縮めるので、1.2 億画素を超えるもの (オルソ画像など) は断り、6 千万画素を超えるものは重かった。
// 「縮めた解像度で復号する」(reduce) ができる復号器を使えば、画面に要る大きさだけを復号できる。
//   ・【変更 0.12071】部品: rusty_jpx (Apache-2.0、純 Rust) を組んだ rust/jpx。開いたときに初めて展開する。0.12061 までは OpenJPEG を WASM に
//     した @cornerstonejs/codec-openjpeg 1.3.6 で、成分が 2・4 (透明つき・CMYK) のものは復号に失敗していた。
//   ・使うのは、縮める必要があり (元が JPX_VIEW_PIXELS を超える、または縮小画像)、ふつうの作り (色の表 pclr・成分の間引き・
//     段の無いもの以外) のときだけ。ほかは今までどおり PDFium で描く。
//   ・成分は 1 = 灰色、2 = 灰色 + 透明、3 = RGB (sYCC なら RGB に直す)、4 = RGB + 透明 (CMYK なら素朴に RGB に)。
//     8 ビットを超えるもの・符号付きは 8 ビットに直す。透明は白地に重ねる (PDFium の描き方と同じ)。
// =================================================================================================
import jpxWasm from '../../../vendor/jpx/jpx.wasm.br.b64.txt?pack';
import { FormatError, UserError } from '../../../common/errors';
import type { JpxInfo } from './jpx';
import { unpackGzipBase64 } from '../../../common/wasm/base64';   // 【追加 0.1241】
import { takeResult, withKernels } from '../../../common/wasm/kernels';   // 【追加 0.10717】
import { JPX_PIXELS } from '../../../common/limits';

interface JpxExports {   // 部品 (rust/jpx) の口
  memory: WebAssembly.Memory;
  alloc(n: number): number;
  decode(n: number, level: number, maxSamples: number): number;
  out_ptr(): number; out_len(): number;
  width(): number; height(): number; components(): number;
}

let modPromise: Promise<WebAssembly.Module> | null = null;
export function jpxModule(): Promise<WebAssembly.Module> {   // 【変更 0.12651】TIFF の JPEG 2000 圧縮 (formats/image/tiff-queue) も使う   // JPEG 2000 の部品 (rusty_jpx) を組み立てたもの (1 度だけ。失敗したら次に組み立て直す)
  if (!modPromise) {
    modPromise = (async () => WebAssembly.compile(await unpackGzipBase64(await jpxWasm())))();
    modPromise.catch(() => { modPromise = null; });
  }
  return modPromise;
}

const broken = 'JPEG 2000 を読めませんでした (壊れているか、対応していない作りです)。';

/* 【追加 0.12071】コードストリーム cs を段 level で復号する。data は画素ごとに成分を並べた形 (8 ビット以下は 1 バイト、それより上は 2 バイトの LE)。
 *  部品は 1 枚ごとに起こして捨てる (WebAssembly のメモリーは縮まないので) */
export async function decodeReduced(cs: Uint8Array, level: number): Promise<{ data: Uint8Array; width: number; height: number; components: number }> {
  const k = (await WebAssembly.instantiate(await jpxModule(), {})).exports as unknown as JpxExports;
  let st: number;
  try {
    const p = k.alloc(cs.length) >>> 0;
    if (!p && cs.length) throw new UserError('メモリが足りません');
    new Uint8Array(k.memory.buffer, p, cs.length).set(cs);
    st = k.decode(cs.length, level, JPX_PIXELS * 4);
  } catch (e) {
    if (e instanceof UserError) throw e;
    throw new FormatError(broken, { cause: e });   // 部品の中で止まった (trap)。メモリーが取れないときもここに来る
  }
  if (st === 3) throw new UserError('画像が大きすぎて表示できません (メモリが足りません)。');
  if (st !== 0) throw new FormatError(broken);
  return { data: new Uint8Array(k.memory.buffer, k.out_ptr() >>> 0, k.out_len() >>> 0), width: k.width(), height: k.height(), components: k.components() };
}

/* 段 level で復号したときの大きさ (復号器と同じく切り上げ。画像の原点は 0 として扱う) */
export const sizeAt = (w: number, h: number, level: number) => ({ width: Math.ceil(w / 2 ** level), height: Math.ceil(h / 2 ** level) });

/* この JPEG 2000 を縮めた解像度で復号できる作りか */
export const canReduce = (i: JpxInfo) => i.levels > 0 && !i.palette && !i.subsampled && i.components >= 1 && i.components <= 4 && i.bits <= 16;

/* 画素数が target 以下になる最も小さい段 (縮めすぎない)。段が足りなければ一番小さい段 (= levels) */
export function pickLevel(i: JpxInfo, target: number): number {
  for (let l = 0; l < i.levels; l++) { const s = sizeAt(i.width, i.height, l); if (s.width * s.height <= target) return l; }
  return i.levels;
}

/* 復号した画素 (成分を並べた形。8 ビット以下は 1 バイト、それより上は 2 バイトのリトルエンディアン) を RGBA にする。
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
  /* 段 level で復号して RGBA にする。u8 はファイル全体 (jp2 なら中のコードストリームだけを部品に渡す)。
   *  大きさは部品が返したものを使う (画像の原点が 0 でないと sizeAt と 1 画素違うことがある) */
  async decode(u8: Uint8Array, info: JpxInfo, level: number): Promise<{ rgba: Uint8ClampedArray; width: number; height: number }> {
    const { data, width, height, components } = await decodeReduced(u8.subarray(info.codestream), level);
    if (components !== info.components || data.length !== width * height * components * (info.bits > 8 ? 2 : 1))
      throw new FormatError('JPEG 2000 を読めませんでした (復号した大きさが合いません)。');
    return { rgba: jpxToRgba(data, width, height, components, info.bits, info.signed, info.enumcs), width, height };
  },
};
