// 【追加 0.1991】知らせの文の「n MB」(1 MB = 1,048,576 バイトとし、整数に丸め、3 桁ごとに区切る)。
// 0.1990 までは同じ式 Math.round(x / 1048576) + ' MB' が 30 か所ほどに写してあり、区切りの有無 (1024 MB・1,024 MB) と
// 数と単位の間の空白 (12MB・12 MB) がそろっていなかった (39 回目のレビュー)。
const MIB = 1048576;

/** バイト数を「1,024 MB」の形にする (整数に丸める) */
export function mbText(bytes: number): string {
  return Math.round(bytes / MIB).toLocaleString('ja-JP') + ' MB';
}
