// 【試験のため 0.13002】0.11611 の src/common/num-text.ts を移したもの (文字の PLY・PCD・OBJ・PTX の行の読みは rust/kernels の pts_lines.rs に移し、本体では使わなくなった)。凍結した前の読みと試験だけが使う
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

// 【変更 0.1597】バイト列の版 (fastDecimalBytes・numberAtBytes) は、文字の点群の速い道ごと rust/kernels の text_points に移した
// (0.1596 までの TypeScript は tests/unit/ref/num-text-ts.ts)

/** 【追加 0.5431】JavaScript の空白 (String.prototype.trim・正規表現の \s と同じ文字) か */
function isJsSpace(c: number): boolean {
  if (c < 128) return c === 32 || (c >= 9 && c <= 13);
  return c === 0xa0 || c === 0x1680 || (c >= 0x2000 && c <= 0x200a) || c === 0x2028 || c === 0x2029 || c === 0x202f || c === 0x205f || c === 0x3000 || c === 0xfeff;
}
/**
 * 【追加 0.5431】1 行を空白で区切った欄を、部分文字列と配列を作らずに数として読む (速さ 2 回目。文字の PLY・PCD・OBJ の点群で、
 * 行ごとの line.trim().split(/\s+/) と Number が読みの大半だった)。
 * set(line) の後の num(i) は Number(line.trim().split(/\s+/)[i]) と同じ値、count は split の並びの長さと同じ (空の行は [''] なので 1)。
 */
export class WsFields {
  private st = new Int32Array(16);
  private en = new Int32Array(16);
  private n = 0;
  private s = '';
  // 1 行を数の並びとして読み直す (空白で区切る)
  set(line: string): this {
    this.s = line;
    let n = 0, i = 0;
    const len = line.length;
    for (;;) {
      while (i < len && isJsSpace(line.charCodeAt(i))) i++;
      if (i >= len) break;
      const a = i;
      for (; i < len; i++) { const c = line.charCodeAt(i); if ((c <= 32 || c >= 0xa0) && isJsSpace(c)) break; }   // 33〜159 は空白でない
      if (n === this.st.length) { const s2 = new Int32Array(n * 2), e2 = new Int32Array(n * 2); s2.set(this.st); e2.set(this.en); this.st = s2; this.en = e2; }
      this.st[n] = a; this.en[n] = i; n++;
    }
    this.n = n;
    return this;
  }
  /** split の並びの長さ (空の行は 1) */
  get count(): number { return this.n || 1; }
  /** Number(split の i 番目)。無い欄は NaN (Number(undefined))、空の行の 0 番目は 0 (Number('')) */
  num(i: number): number {
    if (i >= this.n || i < 0) return this.n === 0 && i === 0 ? 0 : NaN;
    return numberAt(this.s, this.st[i], this.en[i]);
  }
}
