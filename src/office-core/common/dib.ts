// 【追加 0.442】DIB (BMP のファイルの頭が無い画像) に BMP の頭を付けて、ブラウザで出せるようにする。
// DOC の図 (09-doc) と RTF の図 (15-rtf) が使う。0.441 までは 09-doc.ts の中にあった (中身は変えずに移した)。
// 【変更 0.9834】頭を作るのは rust/kernels/src/doc_art.rs の dib_to_bmp (.doc の図と同じ所。0.9833 までの TypeScript は tests/unit/ref/dib-ts.ts)
import { takeResult, withKernels } from '../../common/wasm/kernels';

export function dibToBmp(dib: Uint8Array): Uint8Array {   // DIB (ファイルの見出しの無い BMP) に見出しを付けて BMP にする
  let out: Uint8Array = dib;
  withKernels((k, put) => {
    const p = put(dib);
    k.dib_to_bmp(p.ptr, p.len);
    out = takeResult(k);
  });
  return out;
}
