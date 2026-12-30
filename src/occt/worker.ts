// =================================================================================================
// 【追加 0.756】STEP・IGES・BREP を読む Worker (occt-import-js 0.0.23。【変更 0.1127】@sunbox/occt-import-js 0.0.29 = OCCT 8.0)。本体は src/app/formats/step/step-read.ts。
//   ・接続部 (UMD のクラシックなスクリプト) は同梱の定数で、runBundledScript (blob: から importScripts。0.1016 から。0.1015 までは eval) で読んで factory を取り出す。
//   ・wasm は本体が展開して渡す (Worker の中に 4 MB の文字を二重に持たない)。wasmBinary で渡すので、外のファイルを探しに行かない。
//   ・1 ファイルごとに Worker を起こして捨てる。WASM のメモリは縮まないのと、読み取りの途中で止めるには Worker を止めるしかないため。
//   ・受け取り {wasm, buffer, format}。返す {ok: true, geom} (頂点の配列は手渡し) か {ok: false, error}。
//   ・【追加 0.2241】thumb (画素の数) があれば一覧の縮小画像: 形は返さず {ok: true, thumb: {w, h, rgba}} (形が無ければ thumb: null)。
// =================================================================================================
import { bundled, runBundledScript } from '../common/wasm/bundled-code';
import { occtScriptSource } from '../common/lib-patches.mjs';
import glueGz from '../vendor/occt/occt-import-js.glue.gz.b64.txt?raw';
import { convertOcct, type OcctResult } from './convert';
import { postGeomThumb } from '../common/geom-thumb';   // 【追加 0.2241】【変更 0.2261】
import { provideKernels } from '../common/wasm/kernels';   // 【追加 0.10871】
import { unpackGzipBase64 } from '../common/wasm/base64';   // 【追加 0.1241】

const unpack = async (b64: string) => new TextDecoder().decode(await unpackGzipBase64(b64));   // 【変更 0.1562】common/base64 の 1 つを使う

self.onmessage = async (e: MessageEvent) => {
  const { wasm, buffer, format, thumb, kernels } = e.data as { wasm: ArrayBuffer; buffer: ArrayBuffer; format: 'step' | 'iges' | 'brep'; thumb?: number; kernels?: WebAssembly.Module | null };   // 【変更 0.10871】kernels
  if (kernels) provideKernels(kernels);   // 【追加 0.10871】本体が組み立てた計算の部品 (step_geom.rs と geom_thumb.rs)
  try {
    const factory = runBundledScript(bundled(occtScriptSource(await unpack(glueGz)))) as (o: object) => Promise<{ ReadFile(f: string, b: Uint8Array, p: object): OcctResult }>;
    const occt = await factory({ wasmBinary: new Uint8Array(wasm), print: () => {}, printErr: () => {} });
    const res = occt.ReadFile(format, new Uint8Array(buffer), { linearUnit: 'millimeter', linearDeflectionType: 'bounding_box_ratio' });
    if (!res || !res.success) { (self as unknown as Worker).postMessage({ ok: false, error: '' }); return; }
    const geom = convertOcct(res);
    if (thumb) { postGeomThumb(geom.batches, thumb); return; }   // 【変更 0.2261】画素にして返す所を common/geom-thumb に
    (self as unknown as Worker).postMessage({ ok: true, geom }, geom.batches.flatMap(b => [b.data, b.idx.buffer as ArrayBuffer]));
  } catch (err) {
    (self as unknown as Worker).postMessage({ ok: false, error: String((err as Error)?.message || err) });
  }
};
