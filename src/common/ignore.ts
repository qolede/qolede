// 【追加 0.562】空の catch の意図に名前を付ける小さな補助。どちらも例外を投げ直さず、画面を変えない。
//   ignored(理由, e)  失敗してよい掃除や保存。何もしない (なぜ無視してよいかをコードに残す)
//   devLog(場所, e)   失敗が見えないと困る所。開発時に見えるよう console.debug に出すだけ
// ほかの分野を import しない。

export function ignored(_reason: string, _e?: unknown): void {}   // わざと見過ごす失敗の印 (何もしない。理由を書き残すため)

export function devLog(where: string, e: unknown): void {   // 開発のための知らせをコンソールに出す
  console.debug('[Qolédé] ' + where + ':', e);
}
