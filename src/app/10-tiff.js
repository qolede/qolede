        // -------------------------------------------------------------------------------------------------
        let globalTiffWorkerUrl = null;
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
        // 【変更 0.289】checkTiffMemory() は TIFF の Worker の中でだけ使うので、qolede/src/tiff/check-memory.js に移した。
        // 【追加 0.162】主表示の概算メモリの上限 (バイト)。0 は「かけない」。
        // navigator.deviceMemory は Chrome / Edge が返す PC のメモリ量の目安 (GB。
        // 2 の累乗に丸めた値で、版によっては 8 で頭打ち)。1GB あたり 256MiB とし、
        // 4GB の PC で codex 版と同じ 1024MiB になる。8 以上と、値を返さない
        // ブラウザ (Firefox など) は 0 (上限なし)。
        function tiffMainLimit() {
          let gb = 0;
          try { gb = Number(navigator.deviceMemory) || 0; } catch (e) {}
          return gb > 0 && gb < 8 ? gb * 256 * 1024 * 1024 : 0;
        }
        // -------------------------------------------------------------------------------------------------
        // 【変更 0.289】TIFF の復号の Worker は、Vite が組み立てたもの (qolede/src/tiff/worker.js) を
        // window.QdTiffWorker として受け取って起こす。0.288 までの getTiffWorkerUrl() は、
        // script#tiff-decoder-core と checkTiffMemory() の文字をつないで Blob の URL を作っていた。
        // globalTiffWorkerUrl はもう作らない (後始末の側の参照のため、変数だけ残す)。
        // -------------------------------------------------------------------------------------------------
        // TIFF を PNG の Blob URL にデコードする。
        // 戻り値: { url, pageCount, pageIndex, width, height }
        // 【整理 0.110】CAD 側と同じく new Promise(async …) をやめ、
        // ファイル読み出しを Promise の外へ出した。
        // 0.153: 主表示・一覧・参考図帯のTIFFを共通の1件キューで処理する。
        const TiffQueue = {
          pending: [], busy: false,
          async pump() {
            if (TiffQueue.busy) return;
            TiffQueue.busy = true;
            try {
              while (TiffQueue.pending.length) {
                const primary = TiffQueue.pending.findIndex(t => !t.options.thumbPx);
                const task = TiffQueue.pending.splice(primary < 0 ? 0 : primary, 1)[0];
                try {
                  if (task.options.stale && task.options.stale()) throw Object.assign(new Error('表示が切り替わりました。'), { name: 'AbortError' });
                  task.resolve(await decodeTiffPageNow(task.file, task.pageIndex, task.options));
                } catch (e) { task.reject(e); }
              }
            } finally { TiffQueue.busy = false; }
          }
        };
        function decodeTiffPage(file, pageIndex = 0, options = {}) {
          return new Promise((resolve, reject) => {
            TiffQueue.pending.push({ file, pageIndex, options, resolve, reject });
            TiffQueue.pump();
          });
        }
        async function decodeTiffPageNow(file, pageIndex, options) {
          const MAX_FILE_SIZE = 100 * 1024 * 1024;
          if (file.size > MAX_FILE_SIZE) {
            throw new Error(`ファイルサイズが大きすぎます (${Math.round(file.size / 1024 / 1024)}MB)。ブラウザのフリーズ防止のためスキップしました。`);
          }
          let buffer;
          try {
            buffer = await file.arrayBuffer();
          } catch (error) {
            throw new Error('ファイルの読み込み中にエラーが発生しました: ' + error.message);
          }
          return new Promise((resolve, reject) => {
            {
              const worker = new window.QdTiffWorker();
              const timeoutId = setTimeout(() => {
                worker.terminate();
                reject(new Error('TIFFのデコード処理がタイムアウトしました。データが破損しているか、処理が重すぎます。'));
              }, 20000);
              worker.onmessage = function(e) {
                clearTimeout(timeoutId);
                worker.terminate();
                if (e.data.success) {
                  if (e.data.pngBlob) {
                    resolve({ ...e.data, url: URL.createObjectURL(e.data.pngBlob) });
                    return;
                  }
                  let canvas;
                  try {
                    canvas = document.createElement('canvas');
                    canvas.width = e.data.width;
                    canvas.height = e.data.height;
                    const ctx = canvas.getContext('2d');
                    const imageData = new ImageData(
                      new Uint8ClampedArray(e.data.rgba.buffer, e.data.rgba.byteOffset, e.data.rgba.byteLength),
                      e.data.width,
                      e.data.height
                    );
                    ctx.putImageData(imageData, 0, 0);
                    canvas.toBlob(pngBlob => {
                      canvas.width = 0; canvas.height = 0;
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
                        reject(new Error('CanvasからPNGへの変換に失敗しました。画像が大きすぎる可能性があります。'));
                      }
                    }, 'image/png');
                  } catch (canvasErr) {
                    if (canvas) { canvas.width = 0; canvas.height = 0; }
                    reject(new Error('画像の描画処理でエラーが発生しました: ' + canvasErr.message));
                  }
                } else {
                  const error = new Error('TIFFデコードエラー: ' + e.data.error);
                  if (e.data.code) error.code = e.data.code;
                  reject(error);
                }
              };
              worker.onerror = function(err) {
                clearTimeout(timeoutId);
                worker.terminate();
                reject(new Error('TIFFデコード用 Web Worker を起動できませんでした。'));
              };
              // 【追加 0.108】構造化複製で復元できなかった返信を拾う (CAD 側と同じ理由)
              worker.onmessageerror = function() {
                clearTimeout(timeoutId);
                worker.terminate();
                reject(new Error('TIFFデコードの結果を受け取れませんでした (データの復元に失敗)。'));
              };
              try {
                worker.postMessage({ buffer: buffer, pageIndex: pageIndex, thumbPx: options.thumbPx || 0, mainLimit: tiffMainLimit() }, [buffer]);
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
        async function decodeTiffToBlobUrl(file, stale, thumbPx = 256) {
          const r = await decodeTiffPage(file, 0, { thumbPx, stale });
          return r.url;
        }
