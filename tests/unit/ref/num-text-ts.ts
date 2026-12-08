// 【追加 0.1597】0.986〜0.1596 の src/common/num-text.ts のバイト列の版 (試験で rust/kernels と比べる)
const P10 = [1e0, 1e1, 1e2, 1e3, 1e4, 1e5, 1e6, 1e7, 1e8, 1e9, 1e10, 1e11, 1e12, 1e13, 1e14, 1e15, 1e16, 1e17, 1e18, 1e19, 1e20, 1e21, 1e22];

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
