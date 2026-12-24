// =================================================================================================
// 【追加 0.1951】この PC の時刻で日時を文字にする小道具 (37 回目のレビュー RF1)。
//   0.1950 までは「年-月-日 時:分」を作る同じ式が、目録の印刷・検査の印 (欄・保存)・印刷の欄外・最近開いた成果品に
//   それぞれ書いてあり、印刷の「〇年〇月〇日 〇時〇分」も 2 か所に同じ式があった。
//   ほかの分野を import しない (common の決まり)。世界時で書く所 (VFP の日時・GPS の時刻・DWG のユリウス日) は対象にしない。
// =================================================================================================

const pad2 = (n: number) => String(n).padStart(2, '0');   // 2 桁の数の字

/** 「2026-12-11」 (この PC の日付) */
export function localDate(t: number | Date): string {
  const d = new Date(t);
  return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate());
}
/** 「15:04」。sec が真なら「15:04:05」 (この PC の時刻) */
export function localTime(t: number | Date, sec = false): string {
  const d = new Date(t);
  return pad2(d.getHours()) + ':' + pad2(d.getMinutes()) + (sec ? ':' + pad2(d.getSeconds()) : '');
}
/** 「2026-12-11 15:04」。sec が真なら秒まで */
export function localStamp(t: number | Date, sec = false): string {
  return localDate(t) + ' ' + localTime(t, sec);
}
/** 「2026年12月11日 15時04分」 (印刷の見出しの出力日時。月・日・時は 0 を付けない) */
export function jaStamp(t: number | Date): string {
  const d = new Date(t);
  return d.getFullYear() + '年' + (d.getMonth() + 1) + '月' + d.getDate() + '日 ' + d.getHours() + '時' + pad2(d.getMinutes()) + '分';
}
