// TIFF の復号の入口 (本体の画面)。【追加 0.289】
// 復号は Worker の中だけで行う。本体 (10-tiff.js の decodeTiffPage) は window.QdTiffWorker を new して使う。
import TiffWorker from '../tiff/worker.ts?worker&inline';

globalThis.QdTiffWorker = TiffWorker;
