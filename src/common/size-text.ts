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
  // 【変更 0.5541】丸めると次の単位の 1 つ分になる大きさ (1,048,525 バイト以上の KB・1,068,708,659 バイト以上の MB) は次の単位で出す。
  //   0.5531 までは「1024.0 KB」「1024.00 MB」と出た
  const kb = (bytes / 1024).toFixed(1);
  if (bytes < MIB && kb !== '1024.0') return kb + ' KB';
  const mb = (bytes / MIB).toFixed(2);
  if (bytes < GIB && mb !== '1024.00') return mb + ' MB';
  return (bytes / GIB).toFixed(2) + ' GB';
}

/** 成果品の合計の大きさ (目録の印刷・属性): 1,023 バイト・1.5 KB・4.4 GB (小数 1 桁まで、3 桁ごとに区切る) */
export function sizeText(b: number): string {
  // 【変更 0.5541】小数 1 桁に丸めると 1,024 になる大きさは次の単位で (0.5531 までは「1,024 KB」「1,024 MB」と出た)
  const units: [string, number][] = [['KB', 1024], ['MB', MIB], ['GB', GIB]];
  let k = -1;
  for (let i = 0; i < units.length; i++) if (b >= units[i][1]) k = i;
  if (k < 0) return b.toLocaleString('ja-JP') + ' バイト';
  if (k < units.length - 1 && Math.round(b / units[k][1] * 10) / 10 * units[k][1] >= units[k + 1][1]) k++;   // 丸めた値が次の単位の 1 つ分に届く
  return (b / units[k][1]).toLocaleString('ja-JP', { maximumFractionDigits: 1 }) + ' ' + units[k][0];
}
