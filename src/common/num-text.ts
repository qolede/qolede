// 【追加 0.986】文字の中の 10 進の数を、部分文字列を作らずに読む (WASM 化の検討 reports/WASM化の検討_0976.md の勧め 1)。
// 文字の点群 (xyz・csv・txt。バイト列のまま) と ESRI ASCII グリッド (asc) の値で使う。行を split して Number に渡す読み方は、部分文字列と配列を
// 1 つの数ごとに作るので遅かった (45 MB・600 万個の数で 1.4 秒。この読み方で 0.2 秒)。
//
// 値は Number() と 1 ビットも違わない。速い道で読むのは、[+-]? 数字 [. 数字] [e [+-] 数字] だけでできていて、
// 仮数の桁が 15 桁以下 (2^53 未満で正確に持てる)、10 の指数が ±22 以内 (10^22 まで double で正確) のものだけ。このとき
// 仮数 ÷ (または ×) 10 のべきは 1 回の丸めで済み、正しく丸めた値 (= Number の値) になる (Clinger の速い道)。
// それ以外 (桁が多い・指数が大きい・Infinity・0x・空白や記号が混じる) は、今までどおり Number に任せる。

const P10 = [1e0, 1e1, 1e2, 1e3, 1e4, 1e5, 1e6, 1e7, 1e8, 1e9, 1e10, 1e11, 1e12, 1e13, 1e14, 1e15, 1e16, 1e17, 1e18, 1e19, 1e20, 1e21, 1e22];

/** s の [st, en) 全体が速い道で読める 10 進の数なら、その値。読めなければ NaN (呼ぶ側が Number に任せる) */
export function fastDecimal(s: string, st: number, en: number): number {
  let i = st;
  if (i >= en) return NaN;
  let c = s.charCodeAt(i);
  const neg = c === 45;   // -
  if (c === 45 || c === 43) { if (++i >= en) return NaN; c = s.charCodeAt(i); }
  let m = 0, digits = 0, e = 0;
  while (c >= 48 && c <= 57) {
    m = m * 10 + (c - 48); digits++;
    if (++i >= en) break;
    c = s.charCodeAt(i);
  }
  if (i < en && c === 46) {   // .
    i++;
    while (i < en) {
      c = s.charCodeAt(i);
      if (c < 48 || c > 57) break;
      m = m * 10 + (c - 48); digits++; e--; i++;
    }
  }
  if (digits === 0 || digits > 15) return NaN;
  if (i < en) {
    c = s.charCodeAt(i);
    if (c !== 101 && c !== 69) return NaN;   // e E
    if (++i >= en) return NaN;
    c = s.charCodeAt(i);
    let eneg = false;
    if (c === 45 || c === 43) { eneg = c === 45; if (++i >= en) return NaN; }
    let x = 0, xd = 0;
    while (i < en) {
      c = s.charCodeAt(i);
      if (c < 48 || c > 57) return NaN;
      x = x * 10 + (c - 48); i++;
      if (++xd > 4) return NaN;
    }
    if (xd === 0) return NaN;
    e += eneg ? -x : x;
  }
  let v: number;
  if (m === 0) v = 0;
  else if (e === 0) v = m;
  else if (e > 0 && e <= 22) v = m * P10[e];
  else if (e < 0 && e >= -22) v = m / P10[-e];
  else return NaN;
  return neg ? -v : v;
}

/** Number(s.slice(st, en)) と同じ値 */
export function numberAt(s: string, st: number, en: number): number {
  const v = fastDecimal(s, st, en);
  return v === v ? v : Number(s.slice(st, en));
}

/** fastDecimal のバイト列の版 (ASCII の数字の並び)。文字の点群の速い道が、UTF-8 を文字にせずに読むために使う */
export function fastDecimalBytes(b: Uint8Array, st: number, en: number): number {
  let i = st;
  if (i >= en) return NaN;
  let c = b[i];
  const neg = c === 45;
  if (c === 45 || c === 43) { if (++i >= en) return NaN; c = b[i]; }
  let m = 0, digits = 0, e = 0;
  while (c >= 48 && c <= 57) {
    m = m * 10 + (c - 48); digits++;
    if (++i >= en) break;
    c = b[i];
  }
  if (i < en && c === 46) {
    i++;
    while (i < en) {
      c = b[i];
      if (c < 48 || c > 57) break;
      m = m * 10 + (c - 48); digits++; e--; i++;
    }
  }
  if (digits === 0 || digits > 15) return NaN;
  if (i < en) {
    c = b[i];
    if (c !== 101 && c !== 69) return NaN;
    if (++i >= en) return NaN;
    c = b[i];
    let eneg = false;
    if (c === 45 || c === 43) { eneg = c === 45; if (++i >= en) return NaN; }
    let x = 0, xd = 0;
    while (i < en) {
      c = b[i];
      if (c < 48 || c > 57) return NaN;
      x = x * 10 + (c - 48); i++;
      if (++xd > 4) return NaN;
    }
    if (xd === 0) return NaN;
    e += eneg ? -x : x;
  }
  let v: number;
  if (m === 0) v = 0;
  else if (e === 0) v = m;
  else if (e > 0 && e <= 22) v = m * P10[e];
  else if (e < 0 && e >= -22) v = m / P10[-e];
  else return NaN;
  return neg ? -v : v;
}

/** Number(ASCII の b[st, en) を文字にしたもの) と同じ値 */
export function numberAtBytes(b: Uint8Array, st: number, en: number): number {
  const v = fastDecimalBytes(b, st, en);
  return v === v ? v : Number(String.fromCharCode.apply(null, b.subarray(st, en) as unknown as number[]));
}
