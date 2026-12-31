// =================================================================================================
// 【追加 0.12461】7z・RAR の中身を本体の外でまとめて取り出す Worker (速さのレビュー 5 巡目 セット 1)。1 つの書庫に 1 度だけ使い、済んだら本体が止める。
//   ・受け取り {kind, u8, each, total, module, kernels} (module = 本体が組み立てた 7z か RAR の部品、kernels = 計算の部品)
//   ・返し {out} か {kind, message}。展開は本体と同じ common/archive/sevenz・common/archive/rar
// =================================================================================================
import { errorKind } from '../../common/errors';
import { provideKernels } from '../../common/wasm/kernels';
import { rarExtract, setRarSource } from '../../common/archive/rar';
import { setSevenzSource, sevenzExtract } from '../../common/archive/sevenz';

self.onmessage = async (e: MessageEvent) => {
  const { kind, u8, each, total, module, kernels } = e.data as { kind: '7z' | 'rar'; u8: Uint8Array; each: number; total: number; module: WebAssembly.Module; kernels?: WebAssembly.Module };
  const post = (m: unknown, t: Transferable[] = []) => (self as unknown as Worker).postMessage(m, t);   // 本体へ返す (t は手渡す物)
  try {
    if (kernels) provideKernels(kernels);
    (kind === '7z' ? setSevenzSource : setRarSource)(() => Promise.resolve(module));
    const out = await (kind === '7z' ? sevenzExtract : rarExtract)(u8, each, total);
    // 【変更 0.12462】結果を渡せないとき (メモリーが足りないなど) は、書庫の誤りにせず空の返事にして、本体にその場で展開してもらう。
    // これまでは渡すときの誤りも下の catch に入り、開ける書庫を「開けない」と知らせることがあり得た
    try { post({ out }, out.map(o => o.data.buffer)); } catch { post({}); }
  } catch (err) {
    post({ kind: errorKind(err), message: String((err as Error)?.message || err) });
  }
};
