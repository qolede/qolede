// 【追加 0.566】同梱のコードを読み込んで起動する所。文字からコードを作るのは、ここだけにする
// (eval・Worker・実行時の import・data: と blob: のスクリプト)。tests/unit/code-gen.test.ts が、ここの外に増えないよう見張る。
//
// 入力は同梱の定数だけ。読み込んだファイルの中身を混ぜない。bundled() で印を付けた文字列しか受けないので、
// ただの文字列は型で渡せない。bundled() を呼ぶ所も試験の表で決めている。
//
// CSP (src/html/00-head-changelog.html) の script-src が次を許しているのは、ここで使うため:
//   'unsafe-eval'       evalBundled: ezjww の接続部 (クラシックなスクリプト) を CAD の Worker で、occt-import-js の接続部を STEP の Worker で動かす (0.756)
//   'wasm-unsafe-eval'  PDFium・ooxml・laz-perf・ezjww・web-ifc・JPEG XL (@jsquash/jxl 1.3.0)・JPEG XR (@kreijstal/jxrlib-wasm 1.1.0-build.1)・occt-import-js 0.0.23 の wasm
//                       (【追加 0.736】版の台帳は src/common/lib-patches.mjs の JSQUASH_JXL・JXRLIB_WASM)
//   blob:               bundledBlobUrl: PDFium の Worker、ooxml の部品。Vite が作る CAD・TIFF の Worker (?worker&inline)
//   data:               bundledDataUrl・importBundledModule: file:// から起こした Worker は blob: を読めないので、ooxml の部品と laz-perf・web-ifc・JPEG XL・JPEG XR の接続部は data: で渡す
//   'unsafe-inline'     HTML の中のスクリプト
// CSP を締めるときに見直すのは、この一覧と下の関数だけでよい。
// ほかの分野を import しない。

declare const brand: unique symbol;
/** 同梱の定数から作ったスクリプトの本文 */
export type BundledSource = string & { readonly [brand]: 'source' };
/** 同梱のスクリプトを指す URL */
export type BundledUrl = string & { readonly [brand]: 'url' };

/** 同梱の定数に印を付ける。呼べる所は tests/unit/code-gen.test.ts の表で決めている */
export function bundled(s: string): BundledSource { return s as BundledSource; }
/** クラシックなスクリプトをグローバルの場所で動かし、最後の式の値を返す */
export function evalBundled(src: BundledSource): unknown { return (0, eval)(src); }
export function bundledBlobUrl(src: BundledSource): BundledUrl {
  return URL.createObjectURL(new Blob([src], { type: 'text/javascript' })) as BundledUrl;
}
export function bundledDataUrl(src: BundledSource): BundledUrl {
  return ('data:text/javascript;charset=utf-8,' + encodeURIComponent(src)) as BundledUrl;
}
/** 同梱の wasm の base64 を data: URL にする */
export function bundledWasmUrl(b64: BundledSource): BundledUrl {
  return ('data:application/wasm;base64,' + b64) as BundledUrl;
}
export function importBundled(url: BundledUrl): Promise<any> {
  return import(/* @vite-ignore */ url);
}
export function startBundledWorker(url: BundledUrl, name: string): Worker {
  return new Worker(url, { name });
}
