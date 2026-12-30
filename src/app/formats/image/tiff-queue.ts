import { UserError, errMessage, errorWithKind } from '../../../common/errors';   // 【追加 0.744】
import { TIFF_MEMORY_BYTES_PER_GB, TIFF_PANE_COLOR_BYTES_PER_PX, TIFF_PANE_COLOR_PIXELS, TIFF_PANE_PIXELS, TIFF_PDF_MAIN_PIXELS, TIFF_PIXELS,
  TIFF_THUMB_MEMORY_BYTES, TIFF_THUMB_MEMORY_BYTES_PER_GB, TIFF_THUMB_MEMORY_MAX_BYTES, TIFF_JXL_MS_PER_PIXEL, TIFF_DECODE_WAIT_MS } from '../../../common/limits';   // 【変更 0.516】上限は台帳から
import { devLog } from '../../../common/ignore';   // 【追加 0.685】
import { pdfRenderScale, wrapTiffPage, type TiffPdf } from '../../../tiff/tiff-pdf';   // 【追加 0.685】TIFF を PDF に包んで PDFium で描く
import { pageInfo, jxlPagePixels, isJp2k } from '../../../tiff/tiff-decoder';   // 【追加 0.685】諸元は自前のデコーダーと同じもの
import { jbigToTiff } from '../../../tiff/jbig-file';   // 【追加 0.12361】
import { checkTiffMemory } from '../../../tiff/check-memory';   // 【追加 0.685】
import { kernelsModule } from '../../../common/wasm/kernels';   // 【追加 0.1601】
import { jxlCompiled } from './jxl-jxr';   // 【追加 0.8521】JPEG XL 圧縮の TIFF の部品
import { jpxModule } from './jpx-reduce';   // 【追加 0.12651】JPEG 2000 圧縮の TIFF の部品
import { mbText } from '../../../common/size-text';   // 【追加 0.1991】
import { ThumbHold } from '../../base/thumb-hold';   // 【追加 0.12161】
import { bigLimitOf } from '../../base/big-limit';   // 【追加 0.2871】
// -------------------------------------------------------------------------------------------------
// 【削除 0.299】let globalTiffWorkerUrl (Worker の URL)。0.288・0.289 から作らなくなった。
// Workerにも同じ関数を渡し、Canvasや展開配列を確保する前に判定する。
// 主表示は利用者が選んだ1枚、一覧は自動処理なので別の上限とする。
// 【変更 0.160】主表示には概算メモリの上限をかけず、デコーダと同じ
// 「画素数 120e6 まで」だけで判定する。codex 0.159 は主表示に概算 1024MiB
// (約 6700 万画素) の上限を置いていたが、A1 を 300dpi でスキャンした図面
// (約 7000 万画素) のような成果品が開けなくなる。0.156 までは 120e6 まで
// 開けていたこと、閲覧ソフトが成果品そのものを拒むと代わりの手段が無い
// ことから、利用者が選んだ 1 枚はデコーダの上限まで開く。多数を自動で
// 処理するサムネイルだけ、控えめな上限 (384MiB) を保つ。
// 【変更 0.162】主表示の概算の上限は、この PC のメモリ量で決める
// (tiffMainLimit)。メモリが 4GB 以下と分かる PC では codex 版と同じ考えで
// 上限をかけ (4GB → 1024MiB、2GB → 512MiB)、8GB 以上の PC や、メモリ量を
// 教えないブラウザでは 0.160 / 0.161 と同じく上限をかけない。mainLimit を
// 超える画像は、主表示でも開けないので、一覧でも「省略」(🖼️) ではなく
// 理由つきの ❌ にする (codex 版の区別と同じ)。
// 【変更 0.289】checkTiffMemory() は TIFF の Worker の中でだけ使うので、qolede/src/tiff/check-memory.ts に移した。
// 【追加 0.685】PDFium で描く道 (renderTiffViaPdfium) では、ここ (本体) でも呼ぶ。
// 【追加 0.866】TIFF の主表示の経路 (改良案 U18 の TIFF の分)。'pdfium' は PDFium で全体の絵を作った、'self' は自前の復号。
// 窓で描く経路 (shell/preview-strategies の TiffPane) は PdfPane の側で分かるので、ここには入れない
export const TiffRoute = {
  map: new WeakMap<Blob, 'pdfium' | 'self'>(),
  set(file: Blob, r: 'pdfium' | 'self') { TiffRoute.map.set(file, r); },   // 描いた経路を覚える
  get(file: Blob) { return TiffRoute.map.get(file); }   // 描いた経路 (まだなら undefined)
};
// 【追加 0.870】PC のメモリー量 (navigator.deviceMemory。GB)。分からなければ 8 GB とみなす
function tiffDeviceGb() {
  let gb = 0;
  try { gb = Number((navigator as any).deviceMemory) || 0; } catch { gb = 0; }
  return gb > 0 ? gb : 8;
}
// 【変更 0.870】カラーを PDFium で描く画素数の上限 (0.688 の shell/preview-strategies の TiffPane.colorLimit をここへ移した。縮小画像も使う)。
// PDFium はカラーを 1 画素 4 バイトほどで全部復号して持つので、PC のメモリーの 1/TIFF_PANE_COLOR_BYTES_PER_PX
// (8 GB で 2.7 億画素、4 GB で 1.3 億画素)。TIFF_PANE_COLOR_PIXELS より上げない
export function tiffColorPaneLimit() {
  return Math.min(TIFF_PANE_COLOR_PIXELS, tiffDeviceGb() * 1073741824 / TIFF_PANE_COLOR_BYTES_PER_PX);
}
// 【追加 0.870】自前で縮小画像を作るときの概算メモリの上限 (バイト)。0.869 までは 384 MB で決め打ちで、2400 万画素ほどを超える
// カラー (概算は 1 画素 16 バイト) は一覧で「省略」になっていた。PC のメモリー 1 GB あたり 128 MB (8 GB で 1 GB)、
// 384 MB より下げず、1.5 GB より上げない。PDFium で描ける縮小画像はこれを使わない (tiffColorPaneLimit で決める)
function tiffThumbLimit() {
  return Math.max(TIFF_THUMB_MEMORY_BYTES, Math.min(TIFF_THUMB_MEMORY_MAX_BYTES, tiffDeviceGb() * TIFF_THUMB_MEMORY_BYTES_PER_GB));
}
// 【追加 0.162】主表示の概算メモリの上限 (バイト)。0 は「かけない」。
// navigator.deviceMemory は Chrome / Edge が返す PC のメモリ量の目安 (GB。
// 2 の累乗に丸めた値で、版によっては 8 で頭打ち)。1GB あたり 256MiB とし、
// 4GB の PC で codex 版と同じ 1024MiB になる。8 以上と、値を返さない
// ブラウザ (Firefox など) は 0 (上限なし)。
function tiffMainLimit() {   // TIFF の復号に使ってよいメモリーの上限 (バイト。PC のメモリーが分からない・8 GB 以上なら 0 = 既定のまま)
  let gb = 0;
  try { gb = Number((navigator as any).deviceMemory) || 0; } catch {}
  return gb > 0 && gb < 8 ? gb * TIFF_MEMORY_BYTES_PER_GB : 0;
}
// -------------------------------------------------------------------------------------------------
// 【変更 0.289】TIFF の復号の Worker は、Vite が組み立てたもの (qolede/src/tiff/worker.ts) を
// window.QdTiffWorker として受け取って起こす。0.288 までの getTiffWorkerUrl() は、
// script#tiff-decoder-core と checkTiffMemory() の文字をつないで Blob の URL を作っていた。
// globalTiffWorkerUrl はもう作らない (0.299 で変数も消した)。
// -------------------------------------------------------------------------------------------------
// TIFF を画像の Blob URL にデコードする (主表示は BMP か PNG、縮小画像は PNG)。
// 戻り値: { url, pageCount, pageIndex, width, height }
// 【整理 0.110】CAD 側と同じく new Promise(async …) をやめ、
// ファイル読み出しを Promise の外へ出した。
// 0.153: 主表示・一覧・参考図帯のTIFFを共通の1件キューで処理する。
// 【追加 0.332】型。TIFF を開くときの指定 (thumbPx: 縮小画像の大きさ、stale: 表示が切り替わったか)
interface TiffDecodeOpts { thumbPx?: number; holdPx?: number; stale?: (() => boolean) | null; opaque?: boolean; }   // opaque = 透明度を使わない (0.13051)
/* 開いた TIFF の 1 ページ (url は PNG にした Blob の URL) */
export interface TiffPageResult { url: string; pageCount: number; pageIndex: number; width: number; height: number; info: any; }
interface TiffTask { file: Blob; pageIndex: number; options: TiffDecodeOpts; resolve: (r: TiffPageResult) => void; reject: (e: any) => void; }   // 復号の順番待ち 1 つ
const TiffQueue = {
  pending: [] as TiffTask[], busy: false,
  async pump() {   // 列を順に進める (同時に 1 つだけ)
    if (TiffQueue.busy) return;
    TiffQueue.busy = true;
    try {
      while (TiffQueue.pending.length) {
        const primary = TiffQueue.pending.findIndex(t => !t.options.thumbPx);
        if (primary < 0 && ThumbHold.on) break;   // 【追加 0.12161】本文で探す間は縮小画像を休む (開いた TIFF は待たせない)
        const task = TiffQueue.pending.splice(primary < 0 ? 0 : primary, 1)[0];
        try {
          if (task.options.stale && task.options.stale()) throw Object.assign(new Error('表示が切り替わりました。'), { name: 'AbortError' });
          task.resolve(await decodeTiffPageNow(task.file, task.pageIndex, task.options));
        } catch (e) { task.reject(e); }
      }
    } finally { TiffQueue.busy = false; }
  }
};
ThumbHold.listen(on => { if (!on) void TiffQueue.pump(); });   // 【追加 0.12161】
export function decodeTiffPage(file: Blob, pageIndex = 0, options: TiffDecodeOpts = {}) {   // TIFF の 1 ページの復号を順番待ちに入れ、結果の約束を返す
  return new Promise<TiffPageResult>((resolve, reject) => {
    TiffQueue.pending.push({ file, pageIndex, options, resolve, reject });
    TiffQueue.pump();
  });
}
// 【追加 0.13051】最初のページの ExtraSamples (338) を使わない番号に変える (読み手は透明度と見なさず、入っている色を不透明で出す)。変えたら true
export function dropTiffAlpha(buffer: ArrayBuffer): boolean {
  const v = new DataView(buffer);
  if (v.byteLength < 8) return false;
  const le = v.getUint16(0) === 0x4949;
  if (v.getUint16(2, le) !== 42) return false;
  const ifd = v.getUint32(4, le);
  if (ifd + 2 > v.byteLength) return false;
  let hit = false;
  for (let i = 0, n = v.getUint16(ifd, le); i < n; i++) {
    const e = ifd + 2 + i * 12;
    if (e + 12 > v.byteLength) break;
    if (v.getUint16(e, le) === 338) { v.setUint16(e, 65000, le); hit = true; }
  }
  return hit;
}
// TIFF の 1 ページを自前のデコーダーで読む (大きさ・画素数の上限を見て、縮小画像なら縮めて読む)
async function decodeTiffPageNow(file: Blob, pageIndex: number, options: TiffDecodeOpts): Promise<TiffPageResult> {
  const MAX_FILE_SIZE = bigLimitOf('tiff', file);   // 【変更 0.2871】「開く」を押した大きな TIFF は TIFF_FILE_MAX_BYTES まで (shell/big-file)
  if (file.size > MAX_FILE_SIZE) {
    throw new UserError(`ファイルサイズが大きすぎます (${mbText(file.size)})。ブラウザのフリーズ防止のためスキップしました。`);
  }
  let buffer;
  try {
    buffer = await file.arrayBuffer();
  } catch (error) {
    throw new Error('ファイルの読み込み中にエラーが発生しました: ' + errMessage(error), { cause: error });
  }
  buffer = jbigToTiff(buffer, file instanceof File ? file.name : '');   // 【追加 0.12361】単体の JBIG・JBIG2 は TIFF に包んでから読む
  // 【追加 0.685】包めて、PDFium に任せる範囲 (縮小画像・カラーの主表示) なら PDFium で描く。だめなら自前の Worker へ
  const opaque = !!options.opaque && dropTiffAlpha(buffer);   // 【追加 0.13051】透明度を外したものは自前の復号で読む
  const viaPdf = opaque ? null : await renderTiffViaPdfium(buffer, pageIndex, options);
  if (!options.thumbPx) TiffRoute.set(file, viaPdf ? 'pdfium' : 'self');   // 【追加 0.866】表示の経路 (状態表示に出す)
  if (viaPdf) return viaPdf;
  // 【追加 0.8521】JPEG XL 圧縮 (50002・52546) のページなら、JPEG XL の部品 (rust/jxl。展開と組み立ては 1 回) も渡す
  //   部品は 1 スレッドで遅い (100 万画素に 0.3〜0.4 秒) ので、待つ時間も画素数で延ばす (縮小版を読むときは短く済む)
  const jxlPx = jxlPagePixels(buffer, pageIndex);
  const jxl = jxlPx ? await jxlCompiled() : null;
  // 【追加 0.12651】JPEG 2000 圧縮のページも同じ (rust/jpx)。待つ時間の延ばし方も JPEG XL と同じ
  const jp2kPx = jxlPagePixels(buffer, pageIndex, isJp2k);
  const jpx = jp2kPx ? await jpxModule() : null;
  const waitMs = Math.max(TIFF_DECODE_WAIT_MS, Math.max(jxlPx, jp2kPx) * TIFF_JXL_MS_PER_PIXEL);
  return new Promise<TiffPageResult>((resolve, reject) => {
    {
      const worker = new window.QdTiffWorker();
      const timeoutId = setTimeout(() => {
        worker.terminate();
        reject(new UserError('TIFFのデコード処理がタイムアウトしました。データが破損しているか、処理が重すぎます。'));
      }, waitMs);   // 【変更 0.8521】JPEG XL 圧縮は画素数で延ばす (ほかは今までどおり 20 秒)
      worker.onmessage = (e) => {
        clearTimeout(timeoutId);
        worker.terminate();
        if (e.data.success) {
          // 【変更 0.686】imageBlob は主表示の BMP (Worker が作る。src/tiff/bmp.ts)、pngBlob は縮小画像の PNG
          const made = e.data.imageBlob || e.data.pngBlob;
          if (made) {
            const { imageBlob, pngBlob, ...rest } = e.data;
            resolve({ ...rest, url: URL.createObjectURL(made) });
            return;
          }
          let canvas: HTMLCanvasElement | null = null;
          try {
            const cv = canvas = document.createElement('canvas');
            cv.width = e.data.width;
            cv.height = e.data.height;
            const ctx = cv.getContext('2d', { willReadFrequently: true });   // 【変更 0.2121】CPU で描く canvas (toBlob で GPU からの読み戻しを待たない。rgbaToPng と同じ)
            const imageData = new ImageData(
              new Uint8ClampedArray(e.data.rgba.buffer, e.data.rgba.byteOffset, e.data.rgba.byteLength),
              e.data.width,
              e.data.height
            );
            if (!ctx) throw new Error('canvas が使えません');
            ctx.putImageData(imageData, 0, 0);
            cv.toBlob(pngBlob => {
              cv.width = 0; cv.height = 0;
              if (pngBlob) {
                resolve({
                  url: URL.createObjectURL(pngBlob),
                  pageCount: e.data.pageCount || 1,
                  pageIndex: e.data.pageIndex || 0,
                  width: e.data.width,
                  height: e.data.height,
                  info: e.data.info || null
                });
              } else {
                reject(new UserError('CanvasからPNGへの変換に失敗しました。画像が大きすぎる可能性があります。'));
              }
            }, 'image/png');
          } catch (canvasErr) {
            if (canvas) { canvas.width = 0; canvas.height = 0; }
            reject(new Error('画像の描画処理でエラーが発生しました: ' + errMessage(canvasErr)));
          }
        } else {
          // 【変更 0.846】種類の分かる失敗 (利用者向け・壊れている) は文をそのまま、ほかは今までどおり頭に「TIFFデコードエラー」を付ける
          const error: any = e.data.kind === 'user' || e.data.kind === 'format' ? errorWithKind(e.data.error, e.data.kind) : new Error('TIFFデコードエラー: ' + e.data.error);
          if (e.data.code) error.code = e.data.code;
          reject(error);
        }
      };
      worker.onerror = () => {
        clearTimeout(timeoutId);
        worker.terminate();
        reject(new Error('TIFFデコード用 Web Worker を起動できませんでした。'));
      };
      // 【追加 0.108】構造化複製で復元できなかった返信を拾う (CAD 側と同じ理由)
      worker.onmessageerror = () => {
        clearTimeout(timeoutId);
        worker.terminate();
        reject(new Error('TIFFデコードの結果を受け取れませんでした (データの復元に失敗)。'));
      };
      try {
        worker.postMessage({ buffer: buffer, pageIndex: pageIndex, thumbPx: options.thumbPx || 0, holdPx: options.holdPx || 0, mainLimit: tiffMainLimit(), thumbLimit: tiffThumbLimit(), kernels: kernelsModule(), jxl, jpx }, [buffer]);   // 【変更 0.870】thumbLimit 【変更 0.1601】kernels = 計算の部品 (組み立て済み)
      } catch (err) {
        clearTimeout(timeoutId);
        worker.terminate();
        reject(err);
      }
    }
  });
}
// -------------------------------------------------------------------------------------------------
// 旧APIとの互換(サムネイル生成などで使用)
export async function decodeTiffToBlobUrl(file: Blob, stale: (() => boolean) | null, thumbPx = 256) {
  const r: any = await decodeTiffPage(file, 0, { thumbPx, stale });
  return r.url;
}
// -------------------------------------------------------------------------------------------------
// 【追加 0.685】TIFF を PDF に包んで PDFium で描く (案 1)
//   ・縮小画像 (一覧・参考図帯の thumbPx、CAD の中のラスタの holdPx) は、包めるものはすべて PDFium で縮めて描く
//     (PDFium は画像を描きながら縮めるので、原寸の RGBA を作らない)。
//   ・主表示は、カラー (RGB・CMYK・パレット・灰色 8 ビット) の LZW・Deflate・PackBits・タイル・1 行ストリップで、
//     画素数が TIFF_PDF_MAIN_PIXELS 以下のものだけ、原寸で描く。縮めて出すと拡大率の %・印刷・画素数の表示が
//     ずれるので、それより大きいものは自前のまま。白黒の CCITT の主表示も自前 (原寸なら自前の方が速い)。
//   ・PDFium が失敗したら null を返し、呼んだ側は自前の Worker で展開する (表示できないとは言わない)。
//   ・TIFF の順番待ち (TiffQueue) が 1 件ずつなので、PDFium の Worker (1 本) へも 1 件ずつ頼む。
//   ・ページ数と諸元 (info) は自前のデコーダーの listPages・pageInfo と同じもの。
// -------------------------------------------------------------------------------------------------
function tiffPdfiumWanted(w: TiffPdf, small: boolean) {
  if (small) return true;
  // 【追加 0.869】CMYK は、包めるものはいつも PDFium で描く (圧縮の方式によらない)。縮小画像・窓で描く主表示と色をそろえるため。
  // 0.868 までは、無圧縮の CMYK の主表示だけ自前の単純な式で出し、同じファイルでも大きさや場所で色味が変わっていた
  if (w.photometric === 5 && !w.ccitt) return w.width * w.height <= TIFF_PDF_MAIN_PIXELS;
  if (w.ccitt || (w.bps < 8 && w.photometric !== 3) || w.comp === 7 || w.comp === 1 && !w.tiled && w.rowsPerStrip !== 1) return false;
  if (w.width * w.height > TIFF_PDF_MAIN_PIXELS) return false;
  return w.comp === 5 || w.comp === 8 || w.comp === 32946 || w.comp === 32773 || w.tiled || w.rowsPerStrip === 1;
}
// 白黒の CCITT などの TIFF を PDF に包んで PDFium に描かせる (自前で読むより速い形のとき)
async function renderTiffViaPdfium(buffer: ArrayBuffer, pageIndex: number, options: TiffDecodeOpts): Promise<TiffPageResult | null> {
  if (!window.pdfjsLib) return null;
  const px = options.thumbPx || options.holdPx || 0;
  let w: TiffPdf | null = null;
  // 【変更 0.687】縮小画像では、白黒の CCITT を TIFF_PIXELS (1 億 2000 万画素) より大きくても包む (A0・400〜600 dpi の図面)
  // 【変更 0.766】向き (Orientation) も付ける (自前のデコーダーが 0.766 から付けるので、縮小画像と主表示で揃える)
  // 【変更 0.870】縮小画像では、カラーも PC のメモリーで決めた上限 (tiffColorPaneLimit) まで包む
  try { w = wrapTiffPage(buffer, pageIndex, px ? { ccittPixels: TIFF_PANE_PIXELS, colorPixels: tiffColorPaneLimit(), orient: true, fitPx: px } : { orient: true, want: x => tiffPdfiumWanted(x, false) }); } catch (e) { devLog('TIFF を PDF に包めない', e); return null; }
  if (!w || !tiffPdfiumWanted(w, !!px)) return null;
  const huge = w.width * w.height > TIFF_PIXELS;   // 自前では開けない大きさ
  // メモリの判定は自前と同じ。断られるもの (大きすぎる縮小画像など) は、自前の Worker に同じ理由で断らせる。
  // 【変更 0.870】縮小画像は PDFium が縮めて描くだけで、原寸の絵を作らない。PDFium のメモリーは包むときの上限
  // (白黒は TIFF_PANE_PIXELS、カラーは tiffColorPaneLimit) で決まるので、自前の概算メモリの判定 (384 MB) をしない。
  // 0.869 までは、2400 万画素ほどを超えるカラーの縮小画像が、この判定で「省略」になっていた
  if (!px && !huge) { try { checkTiffMemory(buffer.byteLength, w.width, w.height, options.thumbPx, tiffMainLimit()); } catch { return null; } }
  if (options.stale && options.stale()) throw Object.assign(new Error('表示が切り替わりました。'), { name: 'AbortError' });
  const scale = px ? Math.min(1, px / w.width, px / w.height) : 1;
  const cw = Math.max(1, Math.round(w.width * scale)), ch = Math.max(1, Math.round(w.height * scale));
  // 部分 (ストリップ・タイル) が画面で薄くなりすぎない倍率で描き、足りない分はキャンバスで縮める (tiff-pdf の pdfRenderScale)。
  // 1 行ストリップなどで原寸に近くなり、TIFF_PDF_MAIN_PIXELS を超えるときは自前に任せる
  let rs = pdfRenderScale(w, scale);
  // 縮小画像で、ストリップの規則で上げると大きすぎるときは、目標の倍率で直に描く (細い線が薄くなることがある)。
  // 【変更 0.870】0.869 までは自前で開けない大きさの白黒だけで、カラーは自前の Worker に回って「省略」になっていた
  if ((huge || px) && Math.round(w.width * rs) * Math.round(w.height * rs) > TIFF_PDF_MAIN_PIXELS) rs = scale;
  const rw = rs === scale ? cw : Math.max(1, Math.round(w.width * rs)), rh = rs === scale ? ch : Math.max(1, Math.round(w.height * rs));
  if (rw * rh > TIFF_PDF_MAIN_PIXELS) return null;
  const task = window.pdfjsLib.getDocument({ data: w.pdf });
  const canvas = document.createElement('canvas');
  const small = document.createElement('canvas');
  try {
    const doc = await task.promise;
    const page = await doc.getPage(1);
    canvas.width = rw; canvas.height = rh;
    // 【変更 0.2121】どちらも CPU で描く canvas (willReadFrequently)。GPU の canvas は最後の toBlob で読み戻しを本体が同期で待ち、
    //   PC の Edge で縮小画像 1 枚に 4〜6 秒かかることがあった (43 回目のレビュー。JPEG XL の rgbaToPng と同じ)
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return null;
    await page.render({ canvasContext: ctx, viewport: { width: rw, height: rh } }).promise;
    let outCanvas = canvas;
    if (rw !== cw || rh !== ch) {
      small.width = cw; small.height = ch;
      const sg = small.getContext('2d', { willReadFrequently: true });
      if (!sg) return null;
      sg.imageSmoothingQuality = 'high';
      sg.drawImage(canvas, 0, 0, cw, ch);
      outCanvas = small;
    }
    const png: Blob | null = await new Promise(res => outCanvas.toBlob(res, 'image/png'));
    if (!png) return null;
    return {
      url: URL.createObjectURL(png), pageCount: w.pageCount, pageIndex: w.pageIndex, width: w.fullWidth, height: w.fullHeight,   // 【変更 0.7971】縮小版を包んだときも原寸
      info: pageInfo(w.tags, w.comp, w.photometric, w.bps, w.spp),
    };
  } catch (e) {
    devLog('PDFium で TIFF を描けない (自前で展開する)', e);
    return null;
  } finally {
    canvas.width = 0; canvas.height = 0;
    small.width = 0; small.height = 0;
    try { await task.destroy(); } catch (e) { devLog('PDFium の文書を閉じられない', e); }
  }
}
