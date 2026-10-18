// 本体の入口。【追加 0.292】
// 0.291 までは、本体は HTML の中のクラシックなスクリプト (即時実行関数 1 つ) だった。
// 今は src/app/ のファイルを index.json の順につないだ 1 つのモジュール (virtual:qd-app) として読み込む。
// モジュールなので strict モードで動く。外に出す名前は今までどおり window.EDelivViewer だけ。
import 'virtual:qd-app';
