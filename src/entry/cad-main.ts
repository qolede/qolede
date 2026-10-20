// CAD の読み取りの入口 (本体の画面)。【追加 0.288】
// 0.287 までは script#cad-engine-core の中身を、本体ではそのまま実行し、Worker には文字として渡していた。
// 今は読み取り部を ES モジュール (src/cad-engine/。0.293 からファイルごとに import / export を持つ) にし、Worker は Vite が組み立てる (src/cad-engine/worker.js)。
// 本体 (CadRenderer の復元・描画) と OfficeCore (ZIP の展開に SxfZipReader) は、今までどおり名前だけで使うので、
// 読み取り部の宣言をすべて window に載せる。
import * as CadEngine from '../cad-engine/index';
import CadWorker from '../cad-engine/worker.ts?worker&inline';

Object.assign(globalThis, CadEngine);
window.QdCadWorker = CadWorker;   // 【変更 0.330】globalThis → window (本体の画面なので同じもの。型を引けるように)
