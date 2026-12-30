import { XL_INDEXED } from './prelude';
import { openKernels, u16String, utf16Bytes } from '../../common/wasm/kernels';
import type { KernelsExports } from '../../common/wasm/kernels';
// -------------------------------------------------------------------------------------------------
// Excel の表示形式 (数値・日付の書式記号)
//
// セルに入っているのは数値そのもの (日付も 1900 年からの通し番号) なので、
// 見た目は表示形式を解釈して作る。日本の成果品で使われる和暦 (ggge)・
// 桁区切り・[赤] の負数・「"¥"#,##0」などの通貨表記を扱う。
// 【変更 0.10718】書式の読み (区分・字の並び・[DBNum]・条件・色) と数・日付・分数・指数の字にする所は Rust
//   (rust/kernels/src/office/common/numfmt.rs)。ここは書式の番号を覚えて値を渡すだけ。0.10717 までの TypeScript は tests/unit/ref/numfmt-ts.ts。
//   書式は部品 (自分だけの openKernels) の中に区分の並びとして覚え、同じ書式の字は番号で呼ぶ (セルごとに書式の字を写さない)
// -------------------------------------------------------------------------------------------------
const BUILTIN: Record<number, string> = {
  0: 'General', 1: '0', 2: '0.00', 3: '#,##0', 4: '#,##0.00',
  5: '"¥"#,##0;"¥"\\-#,##0', 6: '"¥"#,##0;[Red]"¥"\\-#,##0', 7: '"¥"#,##0.00;"¥"\\-#,##0.00', 8: '"¥"#,##0.00;[Red]"¥"\\-#,##0.00',
  9: '0%', 10: '0.00%', 11: '0.00E+00', 12: '# ?/?', 13: '# ??/??', 14: 'yyyy/m/d', 15: 'd-mmm-yy', 16: 'd-mmm',
  17: 'mmm-yy', 18: 'h:mm AM/PM', 19: 'h:mm:ss AM/PM', 20: 'h:mm', 21: 'h:mm:ss', 22: 'yyyy/m/d h:mm',
  27: '[$-411]ge.m.d', 28: '[$-411]ggge"年"m"月"d"日"', 29: '[$-411]ggge"年"m"月"d"日"', 30: 'm/d/yy',
  31: 'yyyy"年"m"月"d"日"', 32: 'h"時"mm"分"', 33: 'h"時"mm"分"ss"秒"', 34: 'yyyy"年"m"月"', 35: 'm"月"d"日"',
  36: '[$-411]ge.m.d', 37: '#,##0;\\-#,##0', 38: '#,##0;[Red]\\-#,##0', 39: '#,##0.00;\\-#,##0.00',   // 【変更 0.953】37〜40 は日本語版の Excel の形 (負は括弧でなく「-」。38 は「桁区切りスタイル」)。0.952 までは英語版の括弧の形だった (0.952 のレビュー F-1)
  40: '#,##0.00;[Red]\\-#,##0.00', 41: '_ * #,##0_ ;_ * \\-#,##0_ ;_ * "-"_ ;_ @_ ',
  42: '_ "¥"* #,##0_ ;_ "¥"* \\-#,##0_ ;_ "¥"* "-"_ ;_ @_ ', 43: '_ * #,##0.00_ ;_ * \\-#,##0.00_ ;_ * "-"??_ ;_ @_ ',
  44: '_ "¥"* #,##0.00_ ;_ "¥"* \\-#,##0.00_ ;_ "¥"* "-"??_ ;_ @_ ', 45: 'mm:ss', 46: '[h]:mm:ss', 47: 'mm:ss.0',
  48: '##0.0E+0', 49: '@', 50: '[$-411]ge.m.d', 51: '[$-411]ggge"年"m"月"d"日"', 52: 'yyyy"年"m"月"',
  53: 'm"月"d"日"', 54: '[$-411]ggge"年"m"月"d"日"', 55: 'yyyy"年"m"月"', 56: 'm"月"d"日"', 57: '[$-411]ge.m.d',
  58: '[$-411]ggge"年"m"月"d"日"'
};
let nk: KernelsExports | null = null;
const ids = new Map<string, number>();
/* 書式を覚えた部品を借りて f を呼ぶ。部品の中で止まったら捨て、次は起こし直す (覚えた書式も読み直す) */
function run<T>(f: (k: KernelsExports) => T): T {
  if (!nk) { nk = openKernels(); ids.clear(); }
  const k = nk;
  try { return f(k); } catch (e) {
    if (e instanceof WebAssembly.RuntimeError || e instanceof RangeError) nk = null;
    throw e;
  }
}
/* 文字列を部品に置いて f(位置, 単位の数) を呼ぶ */
function withText<T>(k: KernelsExports, s: string, f: (p: number, n: number) => T): T {
  const b = utf16Bytes(s);
  const p = k.alloc8(b.length) >>> 0;
  new Uint8Array(k.memory.buffer, p, b.length).set(b);
  try { return f(p, b.length / 2); } finally { k.free8(p, b.length); }
}
function idOf(k: KernelsExports, code: string): number {   // 表示形式の文字を部品で組み立てた番号 (同じ文字は 1 度だけ)
  let id = ids.get(code);
  if (id === undefined) { id = withText(k, code, (p, n) => k.numfmt_compile(p, n)); ids.set(code, id); }
  return id;
}
/* 部品の答え r = (文の長さ << 7) | 色 の文 (部品の置き場 numfmt_buf から) */
function textOf(k: KernelsExports, r: number): string {
  const u = new Uint16Array(k.memory.buffer, k.numfmt_buf() >>> 0, r >>> 7);
  return u.length < 4096 ? String.fromCharCode.apply(null, u as unknown as number[]) : u16String(u);
}
/* 部品の色の番号 (XL_INDEXED の位置 + 1、0 は色なし) */
const colorOf = (r: number) => { const c = r & 127; return c > 0 ? XL_INDEXED[c - 1] ?? null : null; };

function codeFor(id: number, custom: Map<number, string> | null | undefined) {   // 表示形式の番号の文字 (ブックの指定 → 組み込みの表 → General)
  const own = custom ? custom.get(id) : undefined;
  if (own !== undefined) return own;
  return BUILTIN[id] !== undefined ? BUILTIN[id] : 'General';
}
function isDateCode(code: string) {   // 日付・時刻の表示形式か
  return run(k => k.numfmt_is_date(idOf(k, code || 'General')) === 1);
}
// General: 列の幅に収まる範囲で、有効桁 15 桁まで
function general(v: number, width?: number) {
  return run(k => textOf(k, k.numfmt_general(v, width || 0)));
}
// 返り値: { text, color } / color は書式の [赤] などの色 (無ければ null)
function format(v: unknown, code: string, opts?: { width?: number; date1904?: boolean }) {
  const o = opts || {};
  if (typeof v === 'boolean') return { text: v ? 'TRUE' : 'FALSE', color: null };
  if (typeof v !== 'string' && (typeof v !== 'number' || !Number.isFinite(v))) return { text: String(v), color: null };
  return run(k => {
    const id = idOf(k, code || 'General');
    if (typeof v === 'string') {
      const r = withText(k, v, (p, n) => k.numfmt_str(id, p, n));
      return r < 0 ? { text: v, color: null } : { text: textOf(k, r), color: colorOf(r) };
    }
    const r = k.numfmt_num(id, v, o.width || 0, o.date1904 ? 1 : 0);
    return { text: textOf(k, r), color: colorOf(r) };
  });
}
export const NumFmt = { format, codeFor, isDateCode, general, BUILTIN };
/* 【追加 0.11991】書式の無い数 v の文字 text が半角 w 字に入らないとき、小数を丸めて入れる。整数の部分が入らなければ変えない。
 *  Excel のブックは 11 字までは丸めない (今までどおり)。三四郎のブックは、狭い列に長い小数を置いたものが多く、となりの列に重なる */
export function fitNumber(v: number, text: string, w: number): string {
  if (text.length <= w || /e/i.test(text)) return text;
  for (let d = Math.min(9, text.length - text.indexOf('.') - 1); text.includes('.') && d >= 0; d--) {
    const s = String(Number(v.toFixed(d)));
    if (s.length <= w) return s;
  }
  return text;
}
