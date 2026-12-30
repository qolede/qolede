// =================================================================================================
// 【追加 0.1128】web-ifc で形が取れなかった IFC の物を、IfcOpenShell 0.9.0 (形の計算は manifold) で取り直す Worker。
// 本体は src/app/formats/ifc/ifc-reserve.ts。
//   ・接続部 (ifcopenshell_wasm.mjs) と口 (ifcopenshell_api.mjs) は ES モジュールのまま、本体が展開した文字を受け取り、
//     blob: から import する。接続部の new Function を使う所は iosGlueSource (lib-patches の IOS_NO_EVAL) で置き換える。
//   ・wasm と差し込みの部品 (版ごとの schema・形への写し方・manifold) は本体が展開して渡す。外のファイルを探しに行かない。
//   ・ファイルごとに Worker を起こして捨てる (wasm のメモリは縮まない。止めるには Worker を止めるしかない)。
//   ・受け取り {glue, api, wasm, plugins: {schema, mapping, kernel}, schema, buffer, ids, coord, kernels}。
//     物ができるたびに {kind: 'elem', elem} (配列は手渡し)、終わると {kind: 'done', tried}、失敗は {kind: 'error', error}。
// =================================================================================================
import { ownedUrl } from '../common/dispose';
import { bundled, bundledBlobUrl, importBundled } from '../common/wasm/bundled-code';
import { runIos, type IosJob } from './run';
import { provideKernels } from '../common/wasm/kernels';

const load = async (text: string) => {   // 同梱の部品の字を読み込む
  using tmp = ownedUrl(bundledBlobUrl(bundled(text)));   // 【変更 0.1249】抜けるときに手放す
  return await importBundled(tmp.url);
};
self.onmessage = (e: MessageEvent) => {
  const job = e.data as IosJob & { kernels: WebAssembly.Module };
  provideKernels(job.kernels);   // 本体が組み立てた計算の部品 (convert.ts の iosElem が使う)
  void runIos(job, load, (m, t) => (self as unknown as Worker).postMessage(m, t || []));
};
