// CAD の読み取りの入口 (本体の画面)。【追加 0.288】
// 0.287 までは script#cad-engine-core の中身を、本体ではそのまま実行し、Worker には文字として渡していた。
// 今は読み取り部を ES モジュール (src/cad-engine/。0.293 からファイルごとに import / export を持つ) にし、Worker は Vite が組み立てる (src/cad-engine/worker.ts)。
// 【変更 0.1511】0.1510 までは読み取り部の宣言 (218 個) をすべて window に載せていた (0.298 までの、名前だけで使う本体のため)。
// 本体はファイルごとに import するようになり、window の名前を使う所が無くなったので、Worker の作り手だけを載せる。
import CadWorker from '../cad-engine/worker.ts?worker&inline';

window.QdCadWorker = CadWorker;   // 【変更 0.330】globalThis → window (本体の画面なので同じもの。型を引けるように)
