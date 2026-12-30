// 【追加 0.11391】起動の最初に、計算の芯 (rust/kernels の wasm、HTML の id="qd-kernels-pack") の組み立てと、起こした部品の置き場の
// 用意を 1 回だけ待つ (作者の依頼 2026-12-21「起動時に非同期で組み立て、起動の最初に組み立ての完了を 1 回待つ」)。
// 本体の入口 (app-main.ts) が本体より先に読む。本体のモジュールは、この待ちが終わってから動き始める (トップレベルの await)。
// 0.11381 までは部品を初めて使う所で同期に組み立てていた (new WebAssembly.Module)。Chromium はメインスレッドで 8 MB を超える wasm の
// 同期の組み立て・起こしを止めるので、速さ優先で組んだ部品 (8 MB 超え) では止まる。組み立てに失敗しても本体は起こす
// (部品を使う所で「まだ組み立てられていません」の誤りになる)。
import { initKernels, kernelsPoolStats } from '../common/wasm/kernels';

try {
  await initKernels();
} catch (e) {
  console.error('計算の部品 (qd-kernels-pack) を組み立てられませんでした。', e);
}
window.EDelivViewer = window.EDelivViewer || {};
window.EDelivViewer.kernelsPool = kernelsPoolStats;   // 置き場の様子 (煙試験 tests/regress/kernels-sync-smoke.mjs が見る)
export {};
