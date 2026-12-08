// 【追加 0.1597】0.986〜0.1596 の src/app/formats/points/point-read.ts の textFields・fieldNum (試験で rust/kernels の text_points と比べる)
import { numberAtBytes } from './num-text-ts';
// 【追加 0.986】文字の点群の 1 行の欄の位置 (前後の空白を除いた始め・終わり)。readText の速い道が使う
const FS = new Int32Array(64), FE = new Int32Array(64);
/** UTF-8 のバイト列 s の [a, b) の 1 行を、文字にして line.trim() を split したときと同じ欄に分けて FS・FE に入れ、欄の数を返す。
 * 数字・符号・小数点・e・空白 (空白・タブ・CR)・区切りの文字 (delim。-1 なら /\s+/) 以外のバイトがあるか、欄が 64 を超えれば 0。
 * 使えるバイトはどれも ASCII なので、文字にしたときと位置も欄の分け方も変わらない */
export function textFields(s: Uint8Array, a: number, b: number, delim: number): number {
  let nf = 0, st = -1, en = -1;   // 今の欄の空白でない最初・最後の次
  if (delim < 0) {    // line.trim() を /\s+/ で分ける (空の行は空の欄 1 つ)
    for (let i = a; i < b; i++) {
      const c = s[i];
      if (c === 32 || c === 9 || c === 13) {
        if (st >= 0) { if (nf < 64) { FS[nf] = st; FE[nf] = i; } nf++; st = -1; }
      } else if ((c >= 48 && c <= 57) || c === 46 || c === 45 || c === 43 || c === 101 || c === 69) {
        if (st < 0) st = i;
      } else return 0;
    }
    if (st >= 0) { if (nf < 64) { FS[nf] = st; FE[nf] = b; } nf++; }
    if (nf === 0) { FS[0] = FE[0] = a; nf = 1; }
  } else {            // line.trim() を区切りの文字で分ける (空の欄も数える。Number と空欄の判定は欄の前後の空白を見ない)
    // 先に行の前後の空白を除く (区切りがタブのとき、行末のタブは trim で消えて欄にならない)
    while (a < b && (s[a] === 32 || s[a] === 9 || s[a] === 13)) a++;
    while (b > a && (s[b - 1] === 32 || s[b - 1] === 9 || s[b - 1] === 13)) b--;
    for (let i = a; i < b; i++) {
      const c = s[i];
      if (c === delim) {
        if (nf < 64) { if (st >= 0) { FS[nf] = st; FE[nf] = en; } else FS[nf] = FE[nf] = i; }
        nf++; st = -1;
      } else if (c === 32 || c === 9 || c === 13) {
        // 空白は欄の中身にしない
      } else if ((c >= 48 && c <= 57) || c === 46 || c === 45 || c === 43 || c === 101 || c === 69) {
        if (st < 0) st = i;
        en = i + 1;
      } else return 0;
    }
    if (nf < 64) { if (st >= 0) { FS[nf] = st; FE[nf] = en; } else FS[nf] = FE[nf] = b; }
    nf++;
  }
  return nf <= 64 ? nf : 0;
}
/** 試験用: textFields の後の i 番目の欄の位置 [始め, 終わり) */
export function textFieldRange(i: number): [number, number] { return [FS[i], FE[i]]; }
/** textFields の後で、q 番目の欄の数。今までの num() と同じく、列が無い (-1) は 0、欄が足りない (Number(undefined)) は NaN、空欄は 0 */
export function fieldNum(s: Uint8Array, q: number, nf: number) {
  return q < 0 ? 0 : q >= nf ? NaN : FS[q] === FE[q] ? 0 : numberAtBytes(s, FS[q], FE[q]);
}
