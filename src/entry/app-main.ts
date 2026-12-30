// 本体の入口。【追加 0.292】
// 0.291 までは、本体は HTML の中のクラシックなスクリプト (即時実行関数 1 つ) だった。
// 0.292〜0.298 は src/app/ のファイルをつないだ 1 つのモジュールだった。0.299 からファイルごとのモジュールで、index.ts がまとめて読む。
// モジュールなので strict モードで動く。外に出す名前は今までどおり window.EDelivViewer だけ。
// 【追加 0.302】本体より先に、window に窓口を作るもの (サニタイザ・PDF の描画の起動役・CAD レンダラーの入れ物) を読む
import './globals';
import '../common/wasm/vendor';   // 【追加 0.303】DOMPurify (npm から。markdown-it は 0.10001 でやめた)
import '../common/text/sanitize';
import './kernels-ready';   // 【追加 0.11391】計算の芯の組み立てと起こした部品の置き場を、本体より先に 1 回だけ待つ
import '../common/wasm/brotli';   // 【追加 0.9711】同梱の部品を Brotli から広げる所を common/base64 に渡す (PDFium・Office などより先に)
import '../pdfium/loader';
import '../app/index';
