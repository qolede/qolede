// TIFF の復号の Worker。【追加 0.289】0.288 までは本体の getTiffWorkerUrl() が、script#tiff-decoder-core と
// checkTiffMemory() の文字をつないで作っていたもの。中身の処理は変えていない。
// 【変更 0.295】tiff-decoder は TiffDecoder を export するモジュールになった。
import { UserError, errMessage, errProp, errorKind } from '../common/errors';   // 【追加 0.567】
import { TiffDecoder, pickOverview, provideJpx, provideJxl } from './tiff-decoder';
import { checkTiffMemory } from './check-memory';
import { TIFF_PDF_MAIN_PIXELS, TIFF_PIXELS, TIFF_REDUCE_PIXELS } from '../common/limits';   // 【追加 0.871】
import { bmpBitsFor, rgbaToBmp } from './bmp';   // 【追加 0.686】
import { provideKernels } from '../common/wasm/kernels';   // 【追加 0.1601】

self.onmessage = async (e) => {
  try {
    if (e.data.kernels) provideKernels(e.data.kernels);   // 【追加 0.1601】本体が組み立てた計算の部品 (CCITT・LZW の展開)
    if (e.data.jxl) provideJxl(e.data.jxl);   // 【追加 0.8521】JPEG XL 圧縮の TIFF のときだけ、本体が組み立てた JPEG XL の部品 (rust/jxl)
    if (e.data.jpx) provideJpx(e.data.jpx);   // 【追加 0.12651】JPEG 2000 圧縮の TIFF のときだけ (rust/jpx)
    const buffer = e.data.buffer;
    const pageIndex = e.data.pageIndex || 0;
     const pages = TiffDecoder.listPages(buffer);
     const pg = pages[Math.max(0, Math.min(pages.length - 1, pageIndex))];
     // 【追加 0.871】1.2 億画素を超えるもの (ここへ来るのは PDFium で描けないもの) は、展開しながら間引いて縮めて出す。
     // 主表示は 3000 万画素まで、縮小画像はその大きさの 2 倍の辺まで。メモリの判定は縮めた後の大きさで行う
     const px0 = e.data.thumbPx || e.data.holdPx || 0;
     // 【追加 0.7971】縮小画像は、ページに縮小版 (概観) があればそれを読む。間引くときも、収まる縮小版があればそれを読む
     //   (縮小版があれば 10 億画素 (TIFF_REDUCE_PIXELS) を超えるものも出せる)
     const fitOv = pg && px0 ? pickOverview(pg, px0, 0) : null;
     const base = fitOv || pg;
     const bpx = base ? base.width * base.height : 0;
     const wantOut = px0 ? Math.max(1, (px0 * 2) * (px0 * 2)) : TIFF_PDF_MAIN_PIXELS;
     const fitOut = !fitOv && pg && bpx > TIFF_PIXELS ? pickOverview(pg, 0, wantOut) : null;
     const big = !!base && bpx > TIFF_PIXELS && (bpx <= TIFF_REDUCE_PIXELS || !!fitOut);
     const maxOut = big ? wantOut : 0;
     if (base) {
       const ob = fitOut || base;
       const k = maxOut ? Math.ceil(Math.sqrt(ob.width * ob.height / maxOut)) : 1;
       checkTiffMemory(buffer.byteLength, Math.ceil(ob.width / k), Math.ceil(ob.height / k), e.data.thumbPx, e.data.mainLimit, e.data.thumbLimit);   // 【変更 0.870】thumbLimit
     }
     const r = await TiffDecoder.decode(buffer, pageIndex, { maxOut, fitPx: px0 });
     const px = e.data.thumbPx || e.data.holdPx;   // 【変更 0.576】holdPx は図面の中のラスタ。メモリの判定は主表示と同じで、縮めて返す
     if (px && typeof OffscreenCanvas !== 'undefined') {
       let full, small;
       try {
         full = new OffscreenCanvas(r.width, r.height);
         const fg = full.getContext('2d');
         if (!fg) throw new UserError('サムネイルを描けません (canvas が使えません)。');
         fg.putImageData(new ImageData(new Uint8ClampedArray(r.rgba.buffer, r.rgba.byteOffset, r.rgba.byteLength), r.width, r.height), 0, 0);
         const scale = Math.min(1, px / r.width, px / r.height);
         small = new OffscreenCanvas(Math.max(1, Math.round(r.width * scale)), Math.max(1, Math.round(r.height * scale)));
         const sg = small.getContext('2d');
         if (!sg) throw new UserError('サムネイルを描けません (canvas が使えません)。');
         sg.drawImage(full, 0, 0, small.width, small.height);
         const pngBlob = await small.convertToBlob({ type: 'image/png' });
         self.postMessage({ success: true, pngBlob, width: r.width, height: r.height, pageCount: r.pageCount, pageIndex: r.pageIndex, info: r.info });
         return;
       } finally {
         if (full) { full.width = 0; full.height = 0; }
         if (small) { small.width = 0; small.height = 0; }
       }
     }
    // 【追加 0.686】主表示は、PNG にせず無圧縮の BMP にして渡す (本体の formats/image/tiff-queue は <img> にそのまま出す)。
    // PNG にする手間 (A1 の G4 で 1.5 秒) が要らなくなる。アルファのありうるものは今までどおり RGBA を渡す (本体が PNG にする)
    const bits = px ? 0 : bmpBitsFor(r.info);
    if (bits) {
      const bmp = rgbaToBmp(r.rgba, r.width, r.height, bits);
      r.rgba = new Uint8Array(0);   // 写しを作ったので、元の画素は手放す (Worker の中のメモリーを早く空ける)
      self.postMessage({ success: true, imageBlob: new Blob([bmp], { type: 'image/bmp' }), width: r.width, height: r.height, pageCount: r.pageCount, pageIndex: r.pageIndex, info: r.info });
      return;
    }
    // 【変更 0.294】Worker の postMessage (渡すものの一覧つき)。型検査が window の postMessage と取り違えないよう any で呼ぶ
    (self as any).postMessage({
      success: true, width: r.width, height: r.height,
      pageCount: r.pageCount, pageIndex: r.pageIndex,
      info: r.info, rgba: r.rgba
    }, [r.rgba.buffer]);
  } catch (err) {
    self.postMessage({ success: false, error: errMessage(err), code: errProp(err, 'code') || null, kind: errorKind(err) });   // 【変更 0.846】種類も渡す
  }
};
