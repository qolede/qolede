// CAD の読み取りの入口 (本体の画面)。【追加 0.288】
// 0.287 までは <script id="cad-engine-core"> の中身を、本体ではそのまま実行し、Worker には文字として渡していた。
// 今は読み取り部を ES モジュール (virtual:qd-cad-engine) にし、Worker は Vite が組み立てる (src/cad-engine/worker.js)。
// 本体 (CadRenderer の復元・描画) と OfficeCore (ZIP の展開に SxfZipReader) は、今までどおり名前だけで使うので、
// 読み取り部の宣言をすべて window に載せる。
import * as CadEngine from 'virtual:qd-cad-engine';
import CadWorker from '../cad-engine/worker.js?worker&inline';

Object.assign(globalThis, CadEngine);
globalThis.QdCadWorker = CadWorker;
