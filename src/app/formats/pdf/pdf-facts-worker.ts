// =================================================================================================
// 【追加 0.3781】PDF の簡易な確かめ (pdf-facts) の、ファイルを読んで文字を探す所を本体の外で行う Worker (52 回目のレビュー、速さ)。
//   ・受け取り {id, file: Blob, kernels} (【追加 0.9461】kernels = 本体が組み立てた計算の部品。文字探しは rust/kernels の pdf_facts)
//   ・返し {id, ok: true, facts (PDF でなければ null)} か {id, ok: false, message} (読めなかった。本体は「出さない」にする)
// =================================================================================================
import { readPdfFacts } from './pdf-facts-scan';
import { provideKernels } from '../../../common/wasm/kernels';   // 【追加 0.9461】

self.onmessage = async (e: MessageEvent) => {
  const { id, file, kernels } = e.data as { id: number; file: Blob; kernels?: WebAssembly.Module };
  try {
    if (kernels) provideKernels(kernels);   // 【追加 0.9461】
    (self as unknown as Worker).postMessage({ id, ok: true, facts: await readPdfFacts(file) });
  } catch (err) {
    (self as unknown as Worker).postMessage({ id, ok: false, message: String((err as Error)?.message || err) });
  }
};
