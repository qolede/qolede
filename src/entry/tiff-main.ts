// TIFF の復号の入口 (本体の画面)。【追加 0.289】
// 復号は Worker の中だけで行う。本体 (formats/image/tiff-queue.js の decodeTiffPage) は window.QdTiffWorker を new して使う。
// 【追加 0.2161】JPEG XL の復号の Worker (formats/image/jxl-worker.ts) もここで載せる。本体 (formats/image/jxl-jxr.ts の decodeJxl) が window.QdJxlWorker を new して使う
import TiffWorker from '../tiff/worker.ts?worker&inline';
import JxlWorker from '../app/formats/image/jxl-worker.ts?worker&inline';

window.QdTiffWorker = TiffWorker;   // 【変更 0.330】globalThis → window (本体の画面なので同じもの。型を引けるように)
window.QdJxlWorker = JxlWorker;   // 【追加 0.2161】
