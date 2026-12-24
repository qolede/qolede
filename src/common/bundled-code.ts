// 【追加 0.566】同梱のコードを読み込んで起動する所。文字からコードを作るのは、ここだけにする
// (Worker・importScripts・実行時の import・data: と blob: のスクリプト。【変更 0.1016】eval は使わない)。tests/unit/code-gen.test.ts が、ここの外に増えないよう見張る。
//
// 入力は同梱の定数だけ。読み込んだファイルの中身を混ぜない。bundled() で印を付けた文字列しか受けないので、
// ただの文字列は型で渡せない。bundled() を呼ぶ所も試験の表で決めている。
//
// CSP (src/html/00-head-changelog.html) の script-src が次を許しているのは、ここで使うため:
//   (【変更 0.1016】'unsafe-eval' は外した。occt-import-js の接続部は runBundledScript が blob: から importScripts で読む。
//    0.1015 までは evalBundled ((0, eval)) で動かしていたが、ウイルス対策ソフトの見方と CSP を締めるために替えた)
//   'wasm-unsafe-eval'  PDFium・ooxml・laz-rs (【変更 0.10011】laz-perf から)・web-ifc・JPEG XL (rust/jxl の jxl-oxide 0.12.6。【変更 0.1018】)・JPEG XR (@kreijstal/jxrlib-wasm 1.1.0-build.1)・occt-import-js (【変更 0.1127】@sunbox/occt-import-js 0.0.29、OCCT 8.0) の wasm
//                       (【追加 0.736】版の台帳は src/common/lib-patches.mjs の JXL_OXIDE・JXRLIB_WASM)
//                       【追加 0.1611】ここの外で組み立てるもの: Qolédé 自身の Rust の rust/sevenz (common/sevenz)・
//                       rust/kernels (common/kernels。HTML の id="qd-kernels-pack" から同期に組み立て、CAD・TIFF の Worker へ渡す。
//                       【変更 0.1631】SHA-256 の流し読み (common/sha256-wasm) も kernels。0.1630 までは別の rust/sha256)
//   blob:               bundledBlobUrl: PDFium の Worker、ooxml の部品。Vite が作る CAD・TIFF・STEP の Worker (?worker&inline)。
//                       runBundledScript: STEP の Worker の occt-import-js の接続部 (【変更 0.1481】0.1480 までは CAD の Worker の ezjww も) (クラシックなスクリプト)
//   data:               bundledDataUrl・importBundledModule: file:// から起こした Worker は blob: を読めないので、ooxml の部品と web-ifc・JPEG XL・JPEG XR の接続部は data: で渡す
//   'unsafe-inline'     HTML の中のスクリプト
// CSP を締めるときに見直すのは、この一覧と下の関数だけでよい。
// ほかの分野を import しない。

import { ownedUrl } from './dispose';   // 【追加 0.1249】
declare const brand: unique symbol;
/** 同梱の定数から作ったスクリプトの本文 */
export type BundledSource = string & { readonly [brand]: 'source' };
/** 同梱のスクリプトを指す URL */
export type BundledUrl = string & { readonly [brand]: 'url' };

/** 同梱の定数に印を付ける。呼べる所は tests/unit/code-gen.test.ts の表で決めている */
export function bundled(s: string): BundledSource { return s as BundledSource; }
/** 【変更 0.1016】クラシックな Worker の中で、同梱のスクリプトを blob: URL から importScripts で読み、
 * スクリプトが self.QdBundledResult に置いた値を返す (src/common/lib-patches.mjs の occtScriptSource が付け足す)。
 * 0.1015 までの evalBundled ((0, eval)) の代わり。CSP の 'unsafe-eval' が要らなくなる */
export function runBundledScript(src: BundledSource): unknown {
  const g = self as unknown as { importScripts?: (u: string) => void; QdBundledResult?: unknown };
  if (typeof g.importScripts !== 'function') throw new Error('runBundledScript はクラシックな Worker の中でだけ使えます');
  using tmp = ownedUrl(bundledBlobUrl(src));   // 【変更 0.1249】抜けるときに手放す
  try {
    delete g.QdBundledResult;
    g.importScripts(tmp.url);
    const v = g.QdBundledResult;
    if (v === undefined) throw new Error('同梱のスクリプトが値を置きませんでした');
    return v;
  } finally {
    delete g.QdBundledResult;
  }
}
export function bundledBlobUrl(src: BundledSource): BundledUrl {   // 同梱のコードを blob: URL にする
  return URL.createObjectURL(new Blob([src], { type: 'text/javascript' })) as BundledUrl;
}
export function bundledDataUrl(src: BundledSource): BundledUrl {   // 同梱のコードを data: URL にする
  return ('data:text/javascript;charset=utf-8,' + encodeURIComponent(src)) as BundledUrl;
}
/** 同梱の wasm の base64 を data: URL にする */
export function bundledWasmUrl(b64: BundledSource): BundledUrl {
  return ('data:application/wasm;base64,' + b64) as BundledUrl;
}
export function importBundled(url: BundledUrl): Promise<any> {   // 同梱のコードの URL をモジュールとして読み込む
  return import(/* @vite-ignore */ url);
}
export function startBundledWorker(url: BundledUrl, name: string): Worker {   // 同梱のコードの URL から Worker を起こす
  return new Worker(url, { name });
}

/**
 * 【追加 0.1151】Emscripten の接続部 (MODULARIZE の factory) を、展開済みの wasm のバイト列から起こす。
 * opts の instantiateWasm をここで埋める。wasm を起こせない (メモリが取れないなど) ときは、返す Promise を失敗にする
 * (0.1150 までは JPEG の予備・JPEG 2000 の縮め・JPEG XR の 3 か所で失敗を捨てていたので、factory の Promise が決まらず、
 * その画像は「読み込み中」のまま止まり、覚えた Promise のせいで以後の画像も止まった)
 */
export function startEmscripten<T>(factory: (o: object) => Promise<T>, bin: Uint8Array<ArrayBuffer>, opts: object): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    factory({
      ...opts,
      instantiateWasm: (imports: WebAssembly.Imports, done: (i: WebAssembly.Instance, m: WebAssembly.Module) => void) => {
        WebAssembly.instantiate(bin, imports).then(r => done(r.instance, r.module), reject);
        return {};
      },
    }).then(resolve, reject);
  });
}
