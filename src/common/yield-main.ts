// 【追加 0.3756】長い処理の合間に画面へ手を離す (新しい書き方の 2 回目の K9)。
//   0.3755 までは各所で await new Promise(r => setTimeout(r, 0)) と書いていた。setTimeout は入れ子が深くなると最短でも 4 ミリ秒
//   待たされ、回数が多いと積み重なる。scheduler.yield (Chrome・Edge 129 から) は、たまっている操作 (押す・打つ) と描画を先に通し、
//   すぐ続きに戻る。
//   画面のある所 (document がある所) でだけ使う。Worker では、取りやめの知らせ (message) より続きが先に回り続けないよう、
//   また scheduler の無い所 (試験を走らせる Node) では、今までどおり setTimeout にする。
type YieldScheduler = { yield?: () => Promise<void> };

export function yieldToMain(): Promise<void> {   // 画面の処理に一度譲る
  const s = (globalThis as { scheduler?: YieldScheduler }).scheduler;
  if (typeof document !== 'undefined' && typeof s?.yield === 'function') return s.yield();
  return new Promise<void>(r => setTimeout(r, 0));
}
