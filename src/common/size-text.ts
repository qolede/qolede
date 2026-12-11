// 【追加 0.1991】知らせの文の「n MB」(1 MB = 1,048,576 バイトとし、整数に丸め、3 桁ごとに区切る)。
// 0.1990 までは同じ式 Math.round(x / 1048576) + ' MB' が 30 か所ほどに写してあり、区切りの有無 (1024 MB・1,024 MB) と
// 数と単位の間の空白 (12MB・12 MB) がそろっていなかった (39 回目のレビュー)。
const MIB = 1048576;

/** バイト数を「1,024 MB」の形にする (整数に丸める) */
export function mbText(bytes: number): string {
  return Math.round(bytes / MIB).toLocaleString('ja-JP') + ' MB';
}

// 【追加 0.2011】ファイルの大きさの文字 2 つを、ここにまとめた (40 回目のレビュー RF1)。0.2010 までは属性の欄の FileInfo.fmt
// (app/shell/file-info) と成果品の合計の sizeText (app/delivery/file-kinds) が別の所にあった。
const GIB = 1024 ** 3;

/** 属性の欄・状態表示の「サイズ」: 1023 B・1.5 KB・15.74 MB・2.50 GB。
 *  【変更 0.2011】1 GB 以上は GB で (0.2010 までは 2 GB でも「2048.00 MB」。39 回目のレビューで見送っていたもの) */
export function bytesText(bytes: number): string {
  if (bytes < 1024) return bytes + ' B';
  if (bytes < MIB) return (bytes / 1024).toFixed(1) + ' KB';
  if (bytes < GIB) return (bytes / MIB).toFixed(2) + ' MB';
  return (bytes / GIB).toFixed(2) + ' GB';
}

/** 成果品の合計の大きさ (目録の印刷・属性): 1,023 バイト・1.5 KB・4.4 GB (小数 1 桁まで、3 桁ごとに区切る) */
export function sizeText(b: number): string {
  for (const [n, v] of [['GB', GIB], ['MB', MIB], ['KB', 1024]] as [string, number][]) if (b >= v) return (b / v).toLocaleString('ja-JP', { maximumFractionDigits: 1 }) + ' ' + n;
  return b.toLocaleString('ja-JP') + ' バイト';
}
