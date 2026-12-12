// =================================================================================================
// 【追加 0.3571】PDF の簡易な確かめ (pdf-facts) の、ファイルを読んで文字を探す所を本体の外で行う Worker (52 回目のレビュー、速さ)。
//   ・受け取り {id, file: Blob}
//   ・返し {id, ok: true, facts (PDF でなければ null)} か {id, ok: false, message} (読めなかった。本体は「出さない」にする)
// =================================================================================================
import { readPdfFacts } from './pdf-facts-scan';

self.onmessage = async (e: MessageEvent) => {
  const { id, file } = e.data as { id: number; file: Blob };
  try {
    (self as unknown as Worker).postMessage({ id, ok: true, facts: await readPdfFacts(file) });
  } catch (err) {
    (self as unknown as Worker).postMessage({ id, ok: false, message: String((err as Error)?.message || err) });
  }
};
