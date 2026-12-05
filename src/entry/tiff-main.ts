// TIFF の復号の入口 (本体の画面)。【追加 0.289】
// 復号は Worker の中だけで行う。本体 (formats/image/tiff-queue.js の decodeTiffPage) は window.QdTiffWorker を new して使う。
import TiffWorker from '../tiff/worker.ts?worker&inline';

window.QdTiffWorker = TiffWorker;   // 【変更 0.330】globalThis → window (本体の画面なので同じもの。型を引けるように)
