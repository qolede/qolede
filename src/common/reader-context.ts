// 【追加 0.568】読み取りの共通の土台。中断の確かめ (alive)・進み具合 (progress)・画面に譲る (yield) を 1 つの形にする。
// ほかの分野を import しない。

export interface ReaderContext {
  alive(): boolean;                                // false になったら止める
  progress(frac: number, info: string): void;      // 進み具合 (0〜1 と、添える文)
  yield(): Promise<void>;                          // 時間がたっていれば画面に譲る
}

/** 文脈を作る。譲る間隔は文脈ごとに持つので、読み取りが重なっても混ざらない */
export function readerContext(alive?: () => boolean, progress?: (frac: number, info: string) => void, intervalMs = 40): ReaderContext {
  let last = performance.now();
  return {
    alive: alive || (() => true),
    progress: progress || (() => {}),
    async yield() {
      if (performance.now() - last < intervalMs) return;
      await new Promise(r => setTimeout(r, 0));
      last = performance.now();
    },
  };
}
