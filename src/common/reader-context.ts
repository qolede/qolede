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

/**
 * 【追加 0.569】固定長のレコードを少しずつ読む (LAS・PLY の binary・PCD の binary)。
 * 1 回に 4 MB 分ずつ、alive を見て、読んで onBlock に渡し、進み具合を出して、譲る。中断したら false を返す。
 * onBlock の i は何番目のレコードからか、m はその回のレコードの数。
 */
export async function chunkedRead(file: Blob, ctx: ReaderContext, start: number, recLen: number, count: number, onBlock: (dv: DataView, i: number, m: number) => void): Promise<boolean> {
  const per = Math.max(1, Math.floor((4 * 1024 * 1024) / recLen));
  for (let i = 0; i < count; i += per) {
    if (!ctx.alive()) return false;
    const m = Math.min(per, count - i);
    onBlock(new DataView(await file.slice(start + i * recLen, start + (i + m) * recLen).arrayBuffer()), i, m);
    ctx.progress((i + m) / count, (i + m).toLocaleString() + ' / ' + count.toLocaleString() + ' 点');
    await ctx.yield();
  }
  return true;
}
